import { EnvironmentId, IsoDateTime, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { DEFAULT_READ_ALOUD_SETTINGS, type ReadAloudSettings } from "@t3tools/contracts/readAloud";
import type {
  ThreadVoiceCompanionAskInput,
  ThreadVoiceCompanionAskResult,
} from "@t3tools/contracts/threadVoiceCompanion";
import { expect, it, vi } from "vite-plus/test";

import {
  createVoiceCompanionController,
  normalizeVoiceCompanionStatus,
  resolveVoiceCompanionSpeechSettings,
} from "./voiceCompanion.ts";

function deferred<A>() {
  let resolve: (value: A) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<A>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_A = { environmentId: ENV_ID, threadId: ThreadId.make("thread-a") };
const THREAD_B = { environmentId: ENV_ID, threadId: ThreadId.make("thread-b") };
const RUN_1 = RunId.make("run-1");
const GENERATED_AT = IsoDateTime.make("2027-01-01T00:00:00.000Z");

function makeResult(
  overrides: Partial<ThreadVoiceCompanionAskResult> = {},
): ThreadVoiceCompanionAskResult {
  return {
    threadId: THREAD_A.threadId,
    threadTitle: "Thread A",
    runId: RUN_1,
    status: "completed",
    answer: "All changes landed cleanly.",
    spokenText: "All changes landed cleanly.",
    generatedAt: GENERATED_AT,
    cached: false,
    ...overrides,
  };
}

it("prefers installed local neural speech over system voices when provider is off and respects provider=off in auto-speak", async () => {
  expect(
    resolveVoiceCompanionSpeechSettings(DEFAULT_READ_ALOUD_SETTINGS, {
      environmentId: ENV_ID,
      model: "kokoro-82m",
      voice: "af_heart",
    }),
  ).toMatchObject({
    provider: "local",
    environmentId: ENV_ID,
    model: "kokoro-82m",
    voice: "af_heart",
  });

  expect(resolveVoiceCompanionSpeechSettings(DEFAULT_READ_ALOUD_SETTINGS)).toMatchObject({
    provider: "system",
    environmentId: null,
    model: "",
    voice: "",
  });

  const ask = vi.fn(async () => makeResult());
  const speak = vi.fn(async (_id: string, _text: string, _settings: ReadAloudSettings) => {});
  const controller = createVoiceCompanionController({
    ask,
    speak,
    stopSpeech: vi.fn(),
    getReadAloudSettings: () => ({
      ...DEFAULT_READ_ALOUD_SETTINGS,
      provider: "off",
      autoSpeakOnComplete: "briefing",
    }),
    getPreferredLocalSpeech: () => ({
      environmentId: ENV_ID,
      model: "kokoro-82m",
    }),
  });

  // Auto-speak must not enqueue while read-aloud provider is off.
  controller.enqueueAutoSpeak({
    environmentId: ENV_ID,
    threadId: THREAD_A.threadId,
    threadTitle: "Thread A",
    runId: RUN_1,
    status: "completed",
    kind: "completion",
    isActiveThread: false,
  });
  expect(controller.getSnapshot().queuedAutoBriefings).toBe(0);
  expect(ask).not.toHaveBeenCalled();

  // Interactive Voice Companion still speaks using the preferred local neural model.
  await controller.requestBriefing(THREAD_A, "Thread A");
  expect(speak).toHaveBeenCalledTimes(1);
  expect(speak.mock.calls[0]?.[2]).toMatchObject({
    provider: "local",
    environmentId: ENV_ID,
    model: "kokoro-82m",
    voice: "",
  });
});

it("supports forceRefresh, suppresses duplicate cached briefings, retries failed questions cleanly, and clamps RPC inputs", async () => {
  const inputs: ThreadVoiceCompanionAskInput[] = [];
  let failNextAsk = false;
  const ask = vi.fn(async (_ref, input: ThreadVoiceCompanionAskInput) => {
    inputs.push(input);
    if (failNextAsk) {
      failNextAsk = false;
      throw new Error("temporary failure");
    }
    return makeResult({
      answer: input.question ? `Answer to ${input.question.slice(0, 12)}` : "Briefing text",
      spokenText: input.question ? "Answer spoken" : "Briefing spoken",
      cached: !input.question && !input.forceRefresh,
    });
  });
  const speak = vi.fn(async () => {});
  const controller = createVoiceCompanionController({
    ask,
    speak,
    stopSpeech: vi.fn(),
    getReadAloudSettings: () => ({ ...DEFAULT_READ_ALOUD_SETTINGS, provider: "system" }),
  });

  await controller.requestBriefing(THREAD_A, "Thread A");
  expect(controller.getSession(THREAD_A).messages).toHaveLength(1);

  // Exact duplicate cached briefing does not append another bubble, but still speaks.
  await controller.requestBriefing(THREAD_A, "Thread A");
  expect(controller.getSession(THREAD_A).messages).toHaveLength(1);
  expect(speak).toHaveBeenCalledTimes(2);

  // Explicit forceRefresh passes forceRefresh: true to RPC.
  await controller.requestBriefing(THREAD_A, "Thread A", { forceRefresh: true });
  expect(inputs.at(-1)?.forceRefresh).toBe(true);
  expect(controller.getSession(THREAD_A).messages).toHaveLength(2);

  // Oversized question gets clamped to 4_000 chars; failure stores lastFailedQuestion for retry.
  failNextAsk = true;
  const hugeQuestion = "q".repeat(4_500);
  await controller.askQuestion(THREAD_A, "Thread A", hugeQuestion);
  const failedSession = controller.getSession(THREAD_A);
  expect(inputs.at(-1)?.question?.length).toBe(4_000);
  expect(failedSession.lastFailedQuestion?.length).toBe(4_000);
  expect(failedSession.messages.filter((m) => m.role === "user")).toHaveLength(1);

  // Retrying re-asks the failed question without duplicating the user bubble or history turn.
  await controller.retry(THREAD_A, "Thread A");
  const retriedSession = controller.getSession(THREAD_A);
  expect(retriedSession.lastFailedQuestion).toBeNull();
  expect(retriedSession.error).toBeNull();
  expect(retriedSession.messages.filter((m) => m.role === "user")).toHaveLength(1);
  expect(inputs.at(-1)?.question?.length).toBe(4_000);
  expect(inputs.at(-1)?.history?.every((turn) => turn.role === "assistant")).toBe(true);

  // Oversized assistant history entries are clamped to 8_000 chars on follow-up questions.
  const hugeAnswer = "a".repeat(9_000);
  const hugeController = createVoiceCompanionController({
    ask: vi.fn(async (_ref, input: ThreadVoiceCompanionAskInput) => {
      inputs.push(input);
      return makeResult({ answer: hugeAnswer, spokenText: "Huge answer." });
    }),
    speak: vi.fn(async () => {}),
    stopSpeech: vi.fn(),
    getReadAloudSettings: () => ({ ...DEFAULT_READ_ALOUD_SETTINGS, provider: "system" }),
  });
  await hugeController.requestBriefing(THREAD_A, "Thread A", { speak: false });
  await hugeController.askQuestion(THREAD_A, "Thread A", "Follow-up?");
  expect(inputs.at(-1)?.history?.[0]?.text.length).toBe(8_000);
});

it("wakes drainAutoQueue on clearAutoSpeakQueue/stopSpeaking and defers auto-briefing speech while voice input is active", async () => {
  vi.useFakeTimers();
  try {
    let voiceInputActive = true;
    const askStarted = deferred<void>();
    const pendingAsk = deferred<ThreadVoiceCompanionAskResult>();
    const ask = vi.fn(async () => {
      askStarted.resolve();
      return pendingAsk.promise;
    });
    const speak = vi.fn(async () => {});
    const stopSpeech = vi.fn();
    const settings: ReadAloudSettings = {
      ...DEFAULT_READ_ALOUD_SETTINGS,
      provider: "system",
      autoSpeakOnComplete: "briefing",
    };
    const controller = createVoiceCompanionController({
      ask,
      speak,
      stopSpeech,
      getReadAloudSettings: () => settings,
      isVoiceInputActive: () => voiceInputActive,
    });

    // Enqueue while mic is active, then clearAutoSpeakQueue: drainAutoQueue must wake and reset.
    controller.enqueueAutoSpeak({
      environmentId: ENV_ID,
      threadId: THREAD_A.threadId,
      threadTitle: "Thread A",
      runId: RUN_1,
      status: "completed",
      kind: "completion",
      isActiveThread: false,
    });
    expect(controller.getSnapshot().queuedAutoBriefings).toBe(1);
    controller.clearAutoSpeakQueue();
    expect(controller.getSnapshot().queuedAutoBriefings).toBe(0);
    await vi.advanceTimersByTimeAsync(0);

    // Re-enqueueing after clear must drain immediately (no deadlock).
    voiceInputActive = false;
    controller.enqueueAutoSpeak({
      environmentId: ENV_ID,
      threadId: THREAD_A.threadId,
      threadTitle: "Thread A",
      runId: RUN_1,
      status: "completed",
      kind: "completion",
      isActiveThread: false,
    });
    await askStarted.promise;
    expect(ask).toHaveBeenCalledTimes(1);

    // User starts dictating while LLM generation is in flight: auto-briefing waits to speak.
    voiceInputActive = true;
    pendingAsk.resolve(makeResult());
    await vi.advanceTimersByTimeAsync(600);
    expect(speak).not.toHaveBeenCalled();

    voiceInputActive = false;
    await vi.advanceTimersByTimeAsync(600);
    expect(speak).toHaveBeenCalledTimes(1);

    // stopSpeaking cancels queued items so the next queued thread does not start speaking.
    const firstSpeakStarted = deferred<void>();
    const firstSpeakDone = deferred<void>();
    const ask2 = vi.fn(async () => makeResult({ threadId: THREAD_B.threadId, threadTitle: "B" }));
    const speakMock = vi.fn(async () => {
      firstSpeakStarted.resolve();
      await firstSpeakDone.promise;
    });
    const controller2 = createVoiceCompanionController({
      ask: ask2,
      speak: speakMock,
      stopSpeech: () => firstSpeakDone.resolve(),
      getReadAloudSettings: () => settings,
    });
    controller2.enqueueAutoSpeak({
      environmentId: ENV_ID,
      threadId: THREAD_A.threadId,
      threadTitle: "Thread A",
      runId: RUN_1,
      status: "completed",
      kind: "completion",
      isActiveThread: false,
    });
    controller2.enqueueAutoSpeak({
      environmentId: ENV_ID,
      threadId: THREAD_B.threadId,
      threadTitle: "Thread B",
      runId: RUN_1,
      status: "completed",
      kind: "completion",
      isActiveThread: false,
    });
    await firstSpeakStarted.promise;
    controller2.stopSpeaking();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller2.getSnapshot().queuedAutoBriefings).toBe(0);
    expect(ask2).toHaveBeenCalledTimes(1);
    expect(speakMock).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
  }
});

it("normalizes open() statuses, respects live autoSpeakReplies/thread switch, and shields in-flight askQuestion from autoBriefing", async () => {
  expect(normalizeVoiceCompanionStatus("approval")).toBe("waiting_for_approval");
  expect(normalizeVoiceCompanionStatus("request")).toBe("waiting_for_input");
  expect(normalizeVoiceCompanionStatus("ready")).toBe("completed");

  const firstBriefing = deferred<ThreadVoiceCompanionAskResult>();
  const interactiveAsk = deferred<ThreadVoiceCompanionAskResult>();
  let callCount = 0;
  const ask = vi.fn(async (_ref, input: ThreadVoiceCompanionAskInput) => {
    callCount++;
    if (input.question) return interactiveAsk.promise;
    if (callCount === 1) return firstBriefing.promise;
    return makeResult({
      status: "waiting_for_approval",
      answer: `Briefing ${callCount}`,
      spokenText: `Briefing ${callCount}`,
    });
  });
  const speak = vi.fn(async () => {});
  const controller = createVoiceCompanionController({
    ask,
    speak,
    stopSpeech: vi.fn(),
    getReadAloudSettings: () => ({ ...DEFAULT_READ_ALOUD_SETTINGS, provider: "system" }),
  });

  // First open triggers briefing; toggling autoSpeakReplies off mid-flight keeps it silent.
  controller.open(THREAD_A, "Thread A", { latestRunId: RUN_1, latestStatus: "approval" });
  controller.setAutoSpeakReplies(false);
  firstBriefing.resolve(
    makeResult({ status: "waiting_for_approval", answer: "Briefing 1", spokenText: "Briefing 1" }),
  );
  await vi.waitFor(() => expect(controller.getSession(THREAD_A).messages).toHaveLength(1));
  expect(speak).not.toHaveBeenCalled();

  // Re-opening with equivalent status ("approval" vs "waiting_for_approval") or "running" does not re-brief.
  controller.close();
  controller.open(THREAD_A, "Thread A", { latestRunId: RUN_1, latestStatus: "approval" });
  controller.close();
  controller.open(THREAD_A, "Thread A", { latestRunId: RUN_1, latestStatus: "running" });
  expect(ask).toHaveBeenCalledTimes(1);

  // Incoming auto-briefing must not clobber an in-flight interactive askQuestion.
  controller.setAutoSpeakReplies(true);
  const questionRun = controller.askQuestion(THREAD_A, "Thread A", "What failed?");
  await controller.requestBriefing(THREAD_A, "Thread A", { autoBriefing: true, speak: true });
  expect(ask).toHaveBeenCalledTimes(2);

  // Switching to Thread B while Thread A's question is in flight suppresses Thread A's spoken reply.
  controller.open(THREAD_B, "Thread B", { autoBrief: false });
  interactiveAsk.resolve(makeResult({ answer: "Lint failed.", spokenText: "Lint failed." }));
  await questionRun;
  expect(controller.getSession(THREAD_A).messages.at(-1)?.text).toBe("Lint failed.");
  expect(speak).not.toHaveBeenCalled();
});

it("keeps speakingLabel across setSpeed restarts and stops audio when clearSession clears the speaking thread", async () => {
  const speakStarted = deferred<void>();
  const firstSpeak = deferred<void>();
  let playbackId = "";
  let playbackActive = false;
  const stopSpeech = vi.fn(() => {
    playbackActive = false;
  });
  const controller = createVoiceCompanionController({
    ask: vi.fn(async () => makeResult()),
    speak: vi.fn(async (id: string) => {
      playbackId = id;
      playbackActive = true;
      speakStarted.resolve();
      await firstSpeak.promise;
    }),
    stopSpeech,
    getReadAloudSettings: () => ({ ...DEFAULT_READ_ALOUD_SETTINGS, provider: "system" }),
    isPlaybackActive: (id) => playbackActive && id === playbackId,
  });

  const briefing = controller.requestBriefing(THREAD_A, "Thread A");
  await speakStarted.promise;
  expect(controller.getSnapshot().speakingLabel).toBe("Thread A");

  // setSpeed restarts readAloudController under the same playbackId: first promise resolves while playback stays active.
  controller.syncPlaybackState(null);
  controller.syncPlaybackState(playbackId);
  firstSpeak.resolve();
  await briefing;
  expect(controller.getSnapshot().speakingLabel).toBe("Thread A");
  expect(controller.getSnapshot().speakingThreadRef).toEqual(THREAD_A);

  // Clearing the speaking thread stops audio and clears speaking metadata.
  controller.clearSession(THREAD_A);
  expect(stopSpeech).toHaveBeenCalledTimes(1);
  expect(controller.getSnapshot().speakingLabel).toBeNull();
  expect(controller.getSnapshot().speakingThreadRef).toBeNull();
});
