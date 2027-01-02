import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ReadAloudSettings } from "@t3tools/contracts/readAloud";
import type {
  ThreadVoiceCompanionAskInput,
  ThreadVoiceCompanionAskResult,
  ThreadVoiceCompanionTurn,
} from "@t3tools/contracts/threadVoiceCompanion";
import * as DateTime from "effect/DateTime";
import { mSource, msg } from "gt-i18n";
import { scopedThreadKey } from "./environment/index.ts";

export const VOICE_COMPANION_READ_ALOUD_PREFIX = "voice-companion:";

export function isVoiceCompanionPlaybackId(id: string | null): boolean {
  return id !== null && id.startsWith(VOICE_COMPANION_READ_ALOUD_PREFIX);
}

export interface PreferredLocalSpeech {
  readonly environmentId: EnvironmentId;
  readonly model: string;
  readonly voice?: string | undefined;
}

/**
 * Uses the configured read-aloud voice. When read aloud is off, prefers an installed local neural
 * voice if provided, falling back to system voices so the companion can always speak back.
 */
export function resolveVoiceCompanionSpeechSettings(
  settings: ReadAloudSettings,
  preferredLocal?: PreferredLocalSpeech | null,
): ReadAloudSettings {
  if (settings.provider !== "off") return settings;
  if (preferredLocal) {
    return {
      ...settings,
      provider: "local",
      environmentId: preferredLocal.environmentId,
      model: preferredLocal.model,
      voice: preferredLocal.voice ?? "",
    };
  }
  return {
    ...settings,
    provider: "system",
    environmentId: null,
    model: "",
    voice: "",
  };
}

/** Normalizes client and server thread status enums before deciding whether to auto-brief. */
export function normalizeVoiceCompanionStatus(status: string | null | undefined): string | null {
  if (status === null || status === undefined) return null;
  const normalized = status.trim().toLowerCase();
  if (!normalized) return null;
  switch (normalized) {
    case "approval":
    case "waiting_for_approval":
    case "needs_approval":
      return "waiting_for_approval";
    case "input":
    case "request":
    case "waiting_for_input":
    case "needs_input":
      return "waiting_for_input";
    case "ready":
    case "done":
    case "completed":
    case "complete":
    case "finished":
    case "idle":
      return "completed";
    case "preparing":
    case "queued":
    case "starting":
    case "running":
    case "working":
    case "in_progress":
    case "streaming":
    case "waiting":
      return "running";
    case "error":
    case "failed":
      return "failed";
    case "canceled":
    case "cancelled":
      return "cancelled";
    default:
      return normalized;
  }
}

export interface VoiceCompanionMessage {
  readonly id: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly spokenText?: string;
  readonly runId?: RunId | null;
  readonly status?: string;
  readonly generatedAt: string;
  readonly cached?: boolean;
  readonly autoBriefing?: boolean;
}

export interface ThreadVoiceCompanionSession {
  readonly threadTitle: string;
  readonly messages: ReadonlyArray<VoiceCompanionMessage>;
  readonly loading: boolean;
  readonly error: string | null;
  readonly lastFailedQuestion: string | null;
  readonly lastBriefedRunId: RunId | null;
  readonly lastBriefedStatus: string | null;
  readonly unreadBriefing: boolean;
}

export interface VoiceCompanionSnapshot {
  readonly open: boolean;
  readonly activeThreadKey: string | null;
  readonly activeThreadRef: ScopedThreadRef | null;
  readonly activeThreadTitle: string;
  readonly autoSpeakReplies: boolean;
  readonly sessions: Readonly<Record<string, ThreadVoiceCompanionSession>>;
  readonly speakingLabel: string | null;
  readonly speakingThreadRef: ScopedThreadRef | null;
  readonly queuedAutoBriefings: number;
}

export interface AutoSpeakCompletionEvent {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly runId: RunId | null;
  readonly status: string;
  readonly kind: "completion" | "input";
  readonly isActiveThread: boolean;
}

export interface VoiceCompanionRequestBriefingOptions {
  readonly speak?: boolean | undefined;
  readonly autoBriefing?: boolean | undefined;
  readonly prefixKind?: "completion" | "input" | undefined;
  readonly forceRefresh?: boolean | undefined;
}

export interface VoiceCompanionControllerDeps {
  readonly ask: (
    ref: ScopedThreadRef,
    input: ThreadVoiceCompanionAskInput,
  ) => Promise<ThreadVoiceCompanionAskResult>;
  readonly speak: (playbackId: string, text: string, settings: ReadAloudSettings) => Promise<void>;
  readonly stopSpeech: () => void;
  readonly getReadAloudSettings: () => ReadAloudSettings;
  readonly getPreferredLocalSpeech?: () => PreferredLocalSpeech | null;
  readonly isPlaybackActive?: (playbackId: string) => boolean;
  readonly isVoiceInputActive?: () => boolean;
  readonly readLatestAssistantReply?: (ref: ScopedThreadRef) => string | null;
}

const EMPTY_SESSION: ThreadVoiceCompanionSession = {
  threadTitle: "",
  messages: [],
  loading: false,
  error: null,
  lastFailedQuestion: null,
  lastBriefedRunId: null,
  lastBriefedStatus: null,
  unreadBriefing: false,
};

const MAX_QUESTION_CHARS = 4_000;
const MAX_HISTORY_TURN_CHARS = 8_000;
const MAX_HISTORY_SENT = 12;
const MAX_MESSAGES_PER_SESSION = 40;
const VOICE_INPUT_DEFER_MS = 600;
const MAX_VOICE_INPUT_WAIT_STEPS = 100;

function clampText(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) return trimmed;
  let end = maxChars;
  if (end > 0 && /[\uD800-\uDBFF]/.test(trimmed.charAt(end - 1))) end--;
  return trimmed.slice(0, end).trimEnd();
}

function formatErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) return error.message.trim();
  if (typeof error === "string" && error.trim().length > 0) return error.trim();
  return mSource(msg("Could not reach the voice companion."));
}

function buildSpokenPrefix(title: string, kind: "completion" | "input"): string {
  const cleaned = title.trim();
  if (!cleaned) return "";
  return kind === "input"
    ? mSource(msg`Attention needed in ${{ title: cleaned }}. `)
    : mSource(msg`Update from ${{ title: cleaned }}. `);
}

interface ActivePlaybackMetadata {
  readonly token: number;
  readonly id: string;
  readonly label: string;
  readonly ref: ScopedThreadRef;
}

export function createVoiceCompanionController(deps: VoiceCompanionControllerDeps) {
  const listeners = new Set<() => void>();
  let messageSeq = 0;
  let state: VoiceCompanionSnapshot = {
    open: false,
    activeThreadKey: null,
    activeThreadRef: null,
    activeThreadTitle: "",
    autoSpeakReplies: true,
    sessions: {},
    speakingLabel: null,
    speakingThreadRef: null,
    queuedAutoBriefings: 0,
  };

  // Generation counter per thread key so a cleared or superseded request ignores late responses.
  const requestGenerations = new Map<string, number>();
  // Tracks active interactive `askQuestion` requests so incoming auto-briefings never clobber them.
  const interactiveInFlight = new Map<string, number>();
  const autoQueue: AutoSpeakCompletionEvent[] = [];
  let drainingQueue = false;
  let autoQueueGeneration = 0;
  let queuePauseTimer: ReturnType<typeof setTimeout> | null = null;
  let queuePauseResolve: (() => void) | null = null;
  const activeWaiters = new Set<() => void>();
  let activeSpeechToken = 0;
  let activePlayback: ActivePlaybackMetadata | null = null;

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const setState = (next: VoiceCompanionSnapshot) => {
    state = next;
    emit();
  };

  const getSession = (key: string): ThreadVoiceCompanionSession =>
    state.sessions[key] ?? EMPTY_SESSION;

  const updateSession = (
    key: string,
    updater: (current: ThreadVoiceCompanionSession) => ThreadVoiceCompanionSession,
  ) => {
    const current = getSession(key);
    const updated = updater(current);
    setState({
      ...state,
      sessions: {
        ...state.sessions,
        [key]: updated,
      },
    });
  };

  const bumpGeneration = (key: string) => {
    const next = (requestGenerations.get(key) ?? 0) + 1;
    requestGenerations.set(key, next);
    return next;
  };

  const waitForQueuePause = () =>
    new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (queuePauseTimer !== null) {
          clearTimeout(queuePauseTimer);
          queuePauseTimer = null;
        }
        if (queuePauseResolve === finish) {
          queuePauseResolve = null;
        }
        resolve();
      };
      queuePauseResolve = finish;
      // oxlint-disable-next-line effecttsgo/global-timers -- UI client controller outside Effect runtime.
      queuePauseTimer = setTimeout(finish, VOICE_INPUT_DEFER_MS);
    });

  const waitDeferStep = () =>
    new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        activeWaiters.delete(finish);
        resolve();
      };
      activeWaiters.add(finish);
      // oxlint-disable-next-line effecttsgo/global-timers -- UI client controller outside Effect runtime.
      timer = setTimeout(finish, VOICE_INPUT_DEFER_MS);
    });

  const wakeQueueWaiters = () => {
    if (queuePauseTimer !== null) {
      clearTimeout(queuePauseTimer);
      queuePauseTimer = null;
    }
    const resolvePause = queuePauseResolve;
    queuePauseResolve = null;
    resolvePause?.();
    if (activeWaiters.size > 0) {
      for (const wake of activeWaiters) wake();
    }
  };

  const clearPendingAutoQueue = () => {
    autoQueue.length = 0;
    autoQueueGeneration++;
    wakeQueueWaiters();
  };

  const waitWhileVoiceInputActive = async (shouldContinue: () => boolean): Promise<boolean> => {
    let steps = 0;
    while (deps.isVoiceInputActive?.()) {
      if (!shouldContinue() || steps >= MAX_VOICE_INPUT_WAIT_STEPS) return false;
      steps++;
      await waitDeferStep();
    }
    return shouldContinue();
  };

  const isActiveSheetBusyOnOtherThread = (key: string): boolean => {
    if (!state.open || state.activeThreadKey === null || state.activeThreadKey === key) {
      return false;
    }
    const activeKey = state.activeThreadKey;
    if (interactiveInFlight.has(activeKey)) return true;
    if (
      state.speakingThreadRef !== null &&
      scopedThreadKey(state.speakingThreadRef) === activeKey
    ) {
      return true;
    }
    return false;
  };

  const speakText = async (input: {
    readonly ref: ScopedThreadRef;
    readonly label: string;
    readonly text: string;
    readonly settings?: ReadAloudSettings;
  }) => {
    const text = input.text.trim();
    if (!text) return;
    const token = ++activeSpeechToken;
    const playbackId = `${VOICE_COMPANION_READ_ALOUD_PREFIX}${token}`;
    activePlayback = {
      token,
      id: playbackId,
      label: input.label,
      ref: input.ref,
    };
    const rawSettings = input.settings ?? deps.getReadAloudSettings();
    const speechSettings = resolveVoiceCompanionSpeechSettings(
      rawSettings,
      rawSettings.provider === "off" ? deps.getPreferredLocalSpeech?.() : undefined,
    );
    setState({
      ...state,
      speakingLabel: input.label,
      speakingThreadRef: input.ref,
    });
    try {
      await deps.speak(playbackId, text, speechSettings);
    } finally {
      if (activeSpeechToken === token && !deps.isPlaybackActive?.(playbackId)) {
        if (activePlayback?.id === playbackId) activePlayback = null;
        if (state.speakingLabel !== null || state.speakingThreadRef !== null) {
          setState({
            ...state,
            speakingLabel: null,
            speakingThreadRef: null,
          });
        }
      }
    }
  };

  const syncPlaybackState = (activeId: string | null) => {
    if (activeId !== null) {
      if (
        activePlayback !== null &&
        activePlayback.token === activeSpeechToken &&
        activePlayback.id === activeId
      ) {
        if (
          state.speakingLabel !== activePlayback.label ||
          state.speakingThreadRef !== activePlayback.ref
        ) {
          setState({
            ...state,
            speakingLabel: activePlayback.label,
            speakingThreadRef: activePlayback.ref,
          });
        }
        return;
      }
      activePlayback = null;
      if (state.speakingLabel !== null || state.speakingThreadRef !== null) {
        setState({
          ...state,
          speakingLabel: null,
          speakingThreadRef: null,
        });
      }
      return;
    }

    // Keep `activePlayback` bound to `activeSpeechToken` so a synchronous `setSpeed` restart
    // publishing `idle` -> `loading` for the same `playbackId` restores the label seamlessly.
    if (state.speakingLabel !== null || state.speakingThreadRef !== null) {
      setState({
        ...state,
        speakingLabel: null,
        speakingThreadRef: null,
      });
    }
  };

  const onPlaybackEnded = (playbackId?: string) => {
    if (playbackId !== undefined && activePlayback !== null && activePlayback.id !== playbackId) {
      return;
    }
    if (activePlayback !== null && deps.isPlaybackActive?.(activePlayback.id)) {
      return;
    }
    activePlayback = null;
    if (state.speakingLabel !== null || state.speakingThreadRef !== null) {
      setState({
        ...state,
        speakingLabel: null,
        speakingThreadRef: null,
      });
    }
  };

  const stopSpeaking = () => {
    activeSpeechToken++;
    activePlayback = null;
    clearPendingAutoQueue();
    if (
      state.speakingLabel !== null ||
      state.speakingThreadRef !== null ||
      state.queuedAutoBriefings !== 0
    ) {
      setState({
        ...state,
        speakingLabel: null,
        speakingThreadRef: null,
        queuedAutoBriefings: 0,
      });
    }
    deps.stopSpeech();
  };

  const requestBriefing = async (
    ref: ScopedThreadRef,
    title: string,
    options?: VoiceCompanionRequestBriefingOptions,
  ) => {
    const key = scopedThreadKey(ref);
    if (options?.autoBriefing === true && interactiveInFlight.has(key)) {
      return;
    }
    const autoGen = autoQueueGeneration;
    const generation = bumpGeneration(key);
    updateSession(key, (session) => ({
      ...session,
      threadTitle: title || session.threadTitle,
      loading: true,
      error: null,
      lastFailedQuestion: null,
    }));
    let result: ThreadVoiceCompanionAskResult;
    try {
      result = await deps.ask(ref, {
        threadId: ref.threadId,
        ...(options?.autoBriefing ? { autoBriefing: true } : {}),
        ...(options?.forceRefresh ? { forceRefresh: true } : {}),
      });
    } catch (error) {
      if (requestGenerations.get(key) !== generation) return;
      updateSession(key, (session) => ({
        ...session,
        loading: false,
        error: formatErrorMessage(error),
      }));
      return;
    }
    if (requestGenerations.get(key) !== generation) return;
    const message: VoiceCompanionMessage = {
      id: `vc-${++messageSeq}`,
      role: "assistant",
      text: result.answer,
      spokenText: result.spokenText,
      runId: result.runId,
      status: result.status,
      generatedAt: result.generatedAt,
      cached: result.cached,
      ...(options?.autoBriefing ? { autoBriefing: true } : {}),
    };
    const isViewingThisThread = state.open && state.activeThreadKey === key;
    updateSession(key, (session) => {
      const lastMessage = session.messages.at(-1);
      const isDuplicateCached =
        result.cached &&
        options?.forceRefresh !== true &&
        lastMessage?.role === "assistant" &&
        lastMessage.text === result.answer;
      const messages = isDuplicateCached
        ? session.messages
        : [...session.messages, message].slice(-MAX_MESSAGES_PER_SESSION);
      return {
        ...session,
        threadTitle: result.threadTitle || title || session.threadTitle,
        messages,
        loading: false,
        error: null,
        lastFailedQuestion: null,
        lastBriefedRunId: result.runId,
        lastBriefedStatus: result.status,
        unreadBriefing: isViewingThisThread
          ? false
          : options?.autoBriefing === true && !isDuplicateCached
            ? true
            : session.unreadBriefing,
      };
    });

    const switchedThread = state.activeThreadKey !== null && state.activeThreadKey !== key;
    const shouldSpeak =
      options?.autoBriefing === true
        ? (options.speak ?? true)
        : options?.speak !== undefined
          ? options.speak && !(state.open && switchedThread)
          : state.autoSpeakReplies && !switchedThread;

    if (!shouldSpeak) return;

    if (options?.autoBriefing === true) {
      if (autoQueueGeneration !== autoGen || isActiveSheetBusyOnOtherThread(key)) return;
      const ready = await waitWhileVoiceInputActive(
        () =>
          requestGenerations.get(key) === generation &&
          autoQueueGeneration === autoGen &&
          !isActiveSheetBusyOnOtherThread(key),
      );
      if (!ready) return;
    }

    const prefix =
      options?.prefixKind !== undefined
        ? buildSpokenPrefix(result.threadTitle || title, options.prefixKind)
        : "";
    try {
      await speakText({
        ref,
        label: result.threadTitle || title || mSource(msg("Voice Companion")),
        text: `${prefix}${result.spokenText}`,
      });
    } catch (error) {
      if (requestGenerations.get(key) !== generation) return;
      updateSession(key, (session) => ({
        ...session,
        error: formatErrorMessage(error),
      }));
    }
  };

  const askQuestionInternal = async (
    ref: ScopedThreadRef,
    title: string,
    rawQuestion: string,
    options?: {
      readonly reuseTrailingUserMessage?: boolean | undefined;
      readonly speak?: boolean | undefined;
    },
  ) => {
    const question = clampText(rawQuestion, MAX_QUESTION_CHARS);
    if (!question) {
      await requestBriefing(
        ref,
        title,
        options?.speak !== undefined ? { speak: options.speak } : undefined,
      );
      return;
    }
    const key = scopedThreadKey(ref);
    const existing = getSession(key);
    const lastMessage = existing.messages.at(-1);
    const reuseTrailingUserMessage =
      options?.reuseTrailingUserMessage === true &&
      lastMessage?.role === "user" &&
      lastMessage.text === question;
    const priorMessages = reuseTrailingUserMessage
      ? existing.messages.slice(0, -1)
      : existing.messages;
    const history: ThreadVoiceCompanionTurn[] = priorMessages
      .map((entry) => ({
        role: entry.role,
        text: clampText(entry.text, MAX_HISTORY_TURN_CHARS),
      }))
      .filter((entry) => entry.text.length > 0)
      .slice(-MAX_HISTORY_SENT);
    const generation = bumpGeneration(key);
    interactiveInFlight.set(key, generation);
    try {
      if (reuseTrailingUserMessage) {
        updateSession(key, (session) => ({
          ...session,
          threadTitle: title || session.threadTitle,
          loading: true,
          error: null,
          lastFailedQuestion: null,
          unreadBriefing: false,
        }));
      } else {
        const userMessage: VoiceCompanionMessage = {
          id: `vc-${++messageSeq}`,
          role: "user",
          text: question,
          generatedAt: DateTime.formatIso(DateTime.nowUnsafe()),
        };
        updateSession(key, (session) => ({
          ...session,
          threadTitle: title || session.threadTitle,
          messages: [...session.messages, userMessage].slice(-MAX_MESSAGES_PER_SESSION),
          loading: true,
          error: null,
          lastFailedQuestion: null,
          unreadBriefing: false,
        }));
      }

      let result: ThreadVoiceCompanionAskResult;
      try {
        result = await deps.ask(ref, {
          threadId: ref.threadId,
          question,
          ...(history.length > 0 ? { history } : {}),
        });
      } catch (error) {
        if (requestGenerations.get(key) !== generation) return;
        updateSession(key, (session) => ({
          ...session,
          loading: false,
          error: formatErrorMessage(error),
          lastFailedQuestion: question,
        }));
        return;
      }

      if (requestGenerations.get(key) !== generation) return;
      const assistantMessage: VoiceCompanionMessage = {
        id: `vc-${++messageSeq}`,
        role: "assistant",
        text: result.answer,
        spokenText: result.spokenText,
        runId: result.runId,
        status: result.status,
        generatedAt: result.generatedAt,
        cached: result.cached,
      };
      updateSession(key, (session) => ({
        ...session,
        threadTitle: result.threadTitle || title || session.threadTitle,
        messages: [...session.messages, assistantMessage].slice(-MAX_MESSAGES_PER_SESSION),
        loading: false,
        error: null,
        lastFailedQuestion: null,
        lastBriefedRunId: result.runId,
        lastBriefedStatus: result.status,
      }));

      const switchedThread = state.activeThreadKey !== null && state.activeThreadKey !== key;
      const shouldSpeak =
        options?.speak !== undefined
          ? options.speak && !(state.open && switchedThread)
          : state.autoSpeakReplies && !switchedThread;
      if (shouldSpeak) {
        try {
          await speakText({
            ref,
            label: result.threadTitle || title || mSource(msg("Voice Companion")),
            text: result.spokenText,
          });
        } catch (error) {
          if (requestGenerations.get(key) !== generation) return;
          updateSession(key, (session) => ({
            ...session,
            error: formatErrorMessage(error),
          }));
        }
      }
    } finally {
      if (interactiveInFlight.get(key) === generation) {
        interactiveInFlight.delete(key);
      }
    }
  };

  const askQuestion = async (ref: ScopedThreadRef, title: string, rawQuestion: string) => {
    await askQuestionInternal(ref, title, rawQuestion);
  };

  const retry = async (
    ref: ScopedThreadRef,
    title: string,
    options?: { readonly speak?: boolean | undefined },
  ) => {
    const key = scopedThreadKey(ref);
    const session = getSession(key);
    if (session.lastFailedQuestion !== null && session.lastFailedQuestion.trim().length > 0) {
      await askQuestionInternal(ref, title, session.lastFailedQuestion, {
        reuseTrailingUserMessage: true,
        ...(options?.speak !== undefined ? { speak: options.speak } : {}),
      });
      return;
    }
    await requestBriefing(ref, title, {
      forceRefresh: true,
      ...(options?.speak !== undefined ? { speak: options.speak } : {}),
    });
  };

  const open = (
    ref: ScopedThreadRef,
    title: string,
    options?: {
      readonly autoBrief?: boolean;
      readonly latestRunId?: RunId | null;
      readonly latestStatus?: string | null;
    },
  ) => {
    const key = scopedThreadKey(ref);
    const current = getSession(key);
    setState({
      ...state,
      open: true,
      activeThreadKey: key,
      activeThreadRef: ref,
      activeThreadTitle: title || current.threadTitle,
      sessions: {
        ...state.sessions,
        [key]: {
          ...current,
          threadTitle: title || current.threadTitle,
          unreadBriefing: false,
        },
      },
    });
    const shouldAutoBrief = options?.autoBrief !== false;
    if (!shouldAutoBrief || current.loading) return;
    const isFirstOpen = current.messages.length === 0;
    const hasNewerRun =
      options?.latestRunId !== undefined &&
      options.latestRunId !== null &&
      options.latestRunId !== current.lastBriefedRunId;
    const normalizedStatus = normalizeVoiceCompanionStatus(options?.latestStatus);
    const normalizedLastStatus = normalizeVoiceCompanionStatus(current.lastBriefedStatus);
    const hasStatusChange =
      normalizedStatus !== null &&
      normalizedLastStatus !== null &&
      normalizedStatus !== normalizedLastStatus &&
      normalizedStatus !== "running";
    if (isFirstOpen || hasNewerRun || hasStatusChange) {
      void requestBriefing(ref, title);
    }
  };

  const close = () => {
    if (!state.open) return;
    setState({ ...state, open: false });
  };

  const toggle = (
    ref: ScopedThreadRef,
    title: string,
    options?: {
      readonly autoBrief?: boolean;
      readonly latestRunId?: RunId | null;
      readonly latestStatus?: string | null;
    },
  ) => {
    const key = scopedThreadKey(ref);
    if (state.open && state.activeThreadKey === key) {
      close();
      return;
    }
    open(ref, title, options);
  };

  const drainAutoQueue = async () => {
    if (drainingQueue) return;
    drainingQueue = true;
    try {
      while (autoQueue.length > 0) {
        if (deps.isVoiceInputActive?.()) {
          // Defer automatic playback while the user is actively speaking into the mic.
          await waitForQueuePause();
          continue;
        }
        const event = autoQueue.shift();
        setState({ ...state, queuedAutoBriefings: autoQueue.length });
        if (!event) continue;
        const queueGen = autoQueueGeneration;
        const settings = deps.getReadAloudSettings();
        if (settings.autoSpeakOnComplete === "off" || settings.provider === "off") continue;
        const ref: ScopedThreadRef = {
          environmentId: event.environmentId,
          threadId: event.threadId,
        };
        const eventKey = scopedThreadKey(ref);
        if (settings.autoSpeakOnComplete === "full" && event.kind === "completion") {
          const fullReply = deps.readLatestAssistantReply?.(ref)?.trim();
          if (fullReply) {
            const ready = await waitWhileVoiceInputActive(
              () => autoQueueGeneration === queueGen && !isActiveSheetBusyOnOtherThread(eventKey),
            );
            if (!ready) continue;
            const liveSettings = deps.getReadAloudSettings();
            if (liveSettings.autoSpeakOnComplete === "off" || liveSettings.provider === "off") {
              continue;
            }
            const prefix = event.isActiveThread
              ? ""
              : buildSpokenPrefix(event.threadTitle, event.kind);
            await speakText({
              ref,
              label: event.threadTitle || mSource(msg("Read aloud")),
              text: `${prefix}${fullReply}`,
              settings: liveSettings,
            });
            continue;
          }
        }
        await requestBriefing(ref, event.threadTitle, {
          speak: true,
          autoBriefing: true,
          ...(event.isActiveThread ? {} : { prefixKind: event.kind }),
        });
      }
    } finally {
      drainingQueue = false;
      if (state.queuedAutoBriefings !== autoQueue.length) {
        setState({ ...state, queuedAutoBriefings: autoQueue.length });
      }
    }
  };

  const enqueueAutoSpeak = (event: AutoSpeakCompletionEvent) => {
    const settings = deps.getReadAloudSettings();
    if (settings.autoSpeakOnComplete === "off" || settings.provider === "off") return;
    if (event.kind === "input" && !settings.autoSpeakAlerts) return;
    if (settings.autoSpeakScope === "background" && event.isActiveThread) return;
    if (settings.autoSpeakScope === "active" && !event.isActiveThread) return;

    const targetKey = scopedThreadKey({
      environmentId: event.environmentId,
      threadId: event.threadId,
    });
    const existingIndex = autoQueue.findIndex(
      (entry) =>
        scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.threadId }) ===
        targetKey,
    );
    if (existingIndex !== -1) {
      autoQueue[existingIndex] = event;
    } else {
      autoQueue.push(event);
    }
    setState({ ...state, queuedAutoBriefings: autoQueue.length });
    void drainAutoQueue();
  };

  const replayMessage = async (ref: ScopedThreadRef, title: string, messageId: string) => {
    const key = scopedThreadKey(ref);
    const message = getSession(key).messages.find((entry) => entry.id === messageId);
    if (!message) return;
    await speakText({
      ref,
      label: title || getSession(key).threadTitle || mSource(msg("Voice Companion")),
      text: message.spokenText ?? message.text,
    });
  };

  const clearSession = (ref: ScopedThreadRef) => {
    const key = scopedThreadKey(ref);
    bumpGeneration(key);
    interactiveInFlight.delete(key);
    const queuedIndex = autoQueue.findIndex(
      (entry) =>
        scopedThreadKey({ environmentId: entry.environmentId, threadId: entry.threadId }) === key,
    );
    if (queuedIndex !== -1) {
      autoQueue.splice(queuedIndex, 1);
    }
    if (state.speakingThreadRef !== null && scopedThreadKey(state.speakingThreadRef) === key) {
      stopSpeaking();
    }
    const nextSessions = { ...state.sessions };
    delete nextSessions[key];
    setState({
      ...state,
      sessions: nextSessions,
      queuedAutoBriefings: autoQueue.length,
    });
  };

  const setAutoSpeakReplies = (enabled: boolean) => {
    if (state.autoSpeakReplies === enabled) return;
    if (!enabled) stopSpeaking();
    setState({ ...state, autoSpeakReplies: enabled });
  };

  const clearAutoSpeakQueue = () => {
    stopSpeaking();
  };

  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSession: (ref: ScopedThreadRef) => getSession(scopedThreadKey(ref)),
    open,
    close,
    toggle,
    requestBriefing,
    askQuestion,
    retry,
    replayMessage,
    clearSession,
    setAutoSpeakReplies,
    stopSpeaking,
    syncPlaybackState,
    onPlaybackEnded,
    enqueueAutoSpeak,
    clearAutoSpeakQueue,
  };
}

export type VoiceCompanionController = ReturnType<typeof createVoiceCompanionController>;
