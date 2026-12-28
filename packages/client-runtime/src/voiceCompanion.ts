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

/** Uses the configured read-aloud voice, falling back to system voices so the companion can always speak back. */
export function resolveVoiceCompanionSpeechSettings(
  settings: ReadAloudSettings,
): ReadAloudSettings {
  if (settings.provider !== "off") return settings;
  return {
    ...settings,
    provider: "system",
    environmentId: null,
    model: "",
    voice: "",
  };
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

export interface VoiceCompanionControllerDeps {
  readonly ask: (
    ref: ScopedThreadRef,
    input: ThreadVoiceCompanionAskInput,
  ) => Promise<ThreadVoiceCompanionAskResult>;
  readonly speak: (playbackId: string, text: string, settings: ReadAloudSettings) => Promise<void>;
  readonly stopSpeech: () => void;
  readonly getReadAloudSettings: () => ReadAloudSettings;
  readonly isVoiceInputActive?: () => boolean;
  readonly readLatestAssistantReply?: (ref: ScopedThreadRef) => string | null;
}

const EMPTY_SESSION: ThreadVoiceCompanionSession = {
  threadTitle: "",
  messages: [],
  loading: false,
  error: null,
  lastBriefedRunId: null,
  lastBriefedStatus: null,
  unreadBriefing: false,
};

const MAX_HISTORY_SENT = 12;
const MAX_MESSAGES_PER_SESSION = 40;
const VOICE_INPUT_DEFER_MS = 600;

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
  const autoQueue: AutoSpeakCompletionEvent[] = [];
  let drainingQueue = false;
  let queuePauseTimer: ReturnType<typeof setTimeout> | null = null;
  let activeSpeechToken = 0;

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
    const speechSettings = resolveVoiceCompanionSpeechSettings(
      input.settings ?? deps.getReadAloudSettings(),
    );
    setState({
      ...state,
      speakingLabel: input.label,
      speakingThreadRef: input.ref,
    });
    try {
      await deps.speak(playbackId, text, speechSettings);
    } finally {
      if (activeSpeechToken === token) {
        setState({
          ...state,
          speakingLabel: null,
          speakingThreadRef: null,
        });
      }
    }
  };

  const stopSpeaking = () => {
    activeSpeechToken++;
    deps.stopSpeech();
    if (state.speakingLabel !== null || state.speakingThreadRef !== null) {
      setState({
        ...state,
        speakingLabel: null,
        speakingThreadRef: null,
      });
    }
  };

  const requestBriefing = async (
    ref: ScopedThreadRef,
    title: string,
    options?: {
      readonly speak?: boolean;
      readonly autoBriefing?: boolean;
      readonly prefixKind?: "completion" | "input";
    },
  ) => {
    const key = scopedThreadKey(ref);
    const generation = bumpGeneration(key);
    updateSession(key, (session) => ({
      ...session,
      threadTitle: title || session.threadTitle,
      loading: true,
      error: null,
    }));
    try {
      const result = await deps.ask(ref, {
        threadId: ref.threadId,
        ...(options?.autoBriefing ? { autoBriefing: true } : {}),
      });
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
      updateSession(key, (session) => ({
        ...session,
        threadTitle: result.threadTitle || title || session.threadTitle,
        messages: [...session.messages, message].slice(-MAX_MESSAGES_PER_SESSION),
        loading: false,
        error: null,
        lastBriefedRunId: result.runId,
        lastBriefedStatus: result.status,
        unreadBriefing: !isViewingThisThread && options?.autoBriefing === true,
      }));
      const shouldSpeak = options?.speak ?? state.autoSpeakReplies;
      if (shouldSpeak) {
        const prefix =
          options?.prefixKind !== undefined
            ? buildSpokenPrefix(result.threadTitle || title, options.prefixKind)
            : "";
        await speakText({
          ref,
          label: result.threadTitle || title || mSource(msg("Voice Companion")),
          text: `${prefix}${result.spokenText}`,
        });
      }
    } catch (error) {
      if (requestGenerations.get(key) !== generation) return;
      updateSession(key, (session) => ({
        ...session,
        loading: false,
        error: formatErrorMessage(error),
      }));
    }
  };

  const askQuestion = async (ref: ScopedThreadRef, title: string, rawQuestion: string) => {
    const question = rawQuestion.trim();
    if (!question) {
      await requestBriefing(ref, title, { speak: state.autoSpeakReplies });
      return;
    }
    const key = scopedThreadKey(ref);
    const existing = getSession(key);
    const history: ThreadVoiceCompanionTurn[] = existing.messages
      .slice(-MAX_HISTORY_SENT)
      .map((entry) => ({
        role: entry.role,
        text: entry.text,
      }));
    const userMessage: VoiceCompanionMessage = {
      id: `vc-${++messageSeq}`,
      role: "user",
      text: question,
      generatedAt: DateTime.formatIso(DateTime.nowUnsafe()),
    };
    const generation = bumpGeneration(key);
    updateSession(key, (session) => ({
      ...session,
      threadTitle: title || session.threadTitle,
      messages: [...session.messages, userMessage].slice(-MAX_MESSAGES_PER_SESSION),
      loading: true,
      error: null,
      unreadBriefing: false,
    }));
    try {
      const result = await deps.ask(ref, {
        threadId: ref.threadId,
        question,
        ...(history.length > 0 ? { history } : {}),
      });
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
        lastBriefedRunId: result.runId,
        lastBriefedStatus: result.status,
      }));
      if (state.autoSpeakReplies) {
        await speakText({
          ref,
          label: result.threadTitle || title || mSource(msg("Voice Companion")),
          text: result.spokenText,
        });
      }
    } catch (error) {
      if (requestGenerations.get(key) !== generation) return;
      updateSession(key, (session) => ({
        ...session,
        loading: false,
        error: formatErrorMessage(error),
      }));
    }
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
    const hasStatusChange =
      options?.latestStatus !== undefined &&
      options.latestStatus !== null &&
      current.lastBriefedStatus !== null &&
      options.latestStatus !== current.lastBriefedStatus;
    if (isFirstOpen || hasNewerRun || hasStatusChange) {
      void requestBriefing(ref, title, { speak: state.autoSpeakReplies });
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
          await new Promise<void>((resolve) => {
            // oxlint-disable-next-line effecttsgo/global-timers -- UI client controller outside Effect runtime.
            queuePauseTimer = setTimeout(resolve, VOICE_INPUT_DEFER_MS);
          });
          queuePauseTimer = null;
          continue;
        }
        const event = autoQueue.shift();
        setState({ ...state, queuedAutoBriefings: autoQueue.length });
        if (!event) continue;
        const settings = deps.getReadAloudSettings();
        if (settings.autoSpeakOnComplete === "off") continue;
        const ref: ScopedThreadRef = {
          environmentId: event.environmentId,
          threadId: event.threadId,
        };
        if (settings.autoSpeakOnComplete === "full" && event.kind === "completion") {
          const fullReply = deps.readLatestAssistantReply?.(ref)?.trim();
          if (fullReply) {
            const prefix = event.isActiveThread
              ? ""
              : buildSpokenPrefix(event.threadTitle, event.kind);
            await speakText({
              ref,
              label: event.threadTitle || mSource(msg("Read aloud")),
              text: `${prefix}${fullReply}`,
              settings,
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
    if (settings.autoSpeakOnComplete === "off") return;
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
    const nextSessions = { ...state.sessions };
    delete nextSessions[key];
    setState({
      ...state,
      sessions: nextSessions,
    });
  };

  const setAutoSpeakReplies = (enabled: boolean) => {
    if (state.autoSpeakReplies === enabled) return;
    if (!enabled) stopSpeaking();
    setState({ ...state, autoSpeakReplies: enabled });
  };

  const clearAutoSpeakQueue = () => {
    autoQueue.length = 0;
    if (queuePauseTimer !== null) {
      clearTimeout(queuePauseTimer);
      queuePauseTimer = null;
    }
    stopSpeaking();
    setState({ ...state, queuedAutoBriefings: 0 });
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
    replayMessage,
    clearSession,
    setAutoSpeakReplies,
    stopSpeaking,
    enqueueAutoSpeak,
    clearAutoSpeakQueue,
  };
}

export type VoiceCompanionController = ReturnType<typeof createVoiceCompanionController>;
