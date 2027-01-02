import { getMessages } from "gt-react";
import { prepareReadAloudMath } from "./readAloudMath";
import {
  appleSystemSpeechRate,
  createEnvironmentReadAloud,
  createReadAloudController,
  createSystemSpeech,
  DEFAULT_SYSTEM_SPEECH_MAX_PIECE_LENGTH,
  isAppleWebKit,
  type SpeechPlayback,
} from "@t3tools/client-runtime/read-aloud";
import { READ_ALOUD_LEVEL_INTERVAL_MS, smoothReadAloudLevel } from "@t3tools/shared/read-aloud";
import { readPreparedConnection } from "../state/session";
import { canCapturePlayback, playbackLevels } from "./playbackLevels";
import { runEnvironmentSpeech } from "./runEnvironmentSpeech";

const SYSTEM_SPEECH_START_TIMEOUT_MS = 8_000;
const SYSTEM_SPEECH_PROGRESS_TIMEOUT_MS = 30_000;

// Chromium starts loading the voices when they are first asked for, and returns none until then.
// A computer without voices never reports any, so the wait is bounded.
async function loadSystemVoices(signal: AbortSignal) {
  if (speechSynthesis.getVoices().length > 0 || signal.aborted) return;
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      speechSynthesis.removeEventListener("voiceschanged", check);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const check = () => {
      if (speechSynthesis.getVoices().length > 0) finish();
    };
    const timer = setTimeout(finish, 2_000);
    speechSynthesis.addEventListener("voiceschanged", check);
    signal.addEventListener("abort", finish, { once: true });
  });
}

function normalizeLangTag(lang: string): string {
  return lang.trim().toLowerCase().replace(/_/g, "-");
}

function primaryLang(lang: string): string {
  return normalizeLangTag(lang).split("-")[0] ?? "";
}

function scoreSystemVoice(
  voice: SpeechSynthesisVoice,
  targetTag: string,
  exactTargetTag: string,
): number {
  const haystack = `${voice.name} ${voice.voiceURI}`.toLowerCase();
  let score = 0;
  if (/(?:^|[^a-z])(?:premium|neural|natural)(?:[^a-z]|$)/.test(haystack)) score += 60;
  else if (/(?:^|[^a-z])(?:enhanced|siri)(?:[^a-z]|$)/.test(haystack)) score += 50;
  else if (/(?:^|[^a-z])(?:google|online)(?:[^a-z]|$)/.test(haystack)) score += 45;
  if (/(?:^|[^a-z])compact(?:[^a-z]|$)/.test(haystack)) score -= 15;
  if (/(?:^|[^a-z])(?:eloquence|espeak)(?:[^a-z]|$)/.test(haystack)) score -= 10;

  const voiceLang = normalizeLangTag(voice.lang);
  if (voiceLang === exactTargetTag || voiceLang === targetTag) score += 20;
  if (voice.localService) score += 10;
  if (voice.default) score += 8;
  return score;
}

function pickSystemVoice(
  voices: ReadonlyArray<SpeechSynthesisVoice>,
  requestedVoice: string,
  language: string,
): SpeechSynthesisVoice | null {
  if (requestedVoice) {
    const exact = voices.find((entry) => entry.voiceURI === requestedVoice);
    if (exact) return exact;
  }
  if (voices.length === 0) return null;

  const explicitLanguage = language !== "auto" && language.trim().length > 0;
  const rawTarget = explicitLanguage ? language : navigator.language || "en";
  const targetTag = normalizeLangTag(rawTarget) || "en";
  const targetPrimary = primaryLang(targetTag) || "en";
  const preferredLocale = normalizeLangTag(navigator.language || "en-US");
  const exactTargetTag = targetTag.includes("-")
    ? targetTag
    : preferredLocale.startsWith(`${targetPrimary}-`)
      ? preferredLocale
      : targetTag;

  let candidates: ReadonlyArray<SpeechSynthesisVoice> = voices.filter(
    (entry) => primaryLang(entry.lang) === targetPrimary,
  );
  let effectiveTargetTag = targetTag;
  let effectiveExactTargetTag = exactTargetTag;
  if (candidates.length === 0) {
    if (explicitLanguage) return null;
    candidates = voices.filter((entry) => primaryLang(entry.lang) === "en");
    if (candidates.length > 0) {
      effectiveTargetTag = "en";
      effectiveExactTargetTag = "en-us";
    } else {
      candidates = voices;
    }
  }

  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -Infinity;
  for (const candidate of candidates) {
    const score = scoreSystemVoice(candidate, effectiveTargetTag, effectiveExactTargetTag);
    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function systemSpeechError(code: string | undefined): Error {
  switch (code) {
    case "not-allowed":
      return new Error(
        "System voice playback was blocked by browser autoplay policy. Click once in the window and try again.",
      );
    case "synthesis-unavailable":
      return new Error("System speech synthesis is unavailable on this device.");
    case "voice-unavailable":
      return new Error("The selected system voice is unavailable.");
    case "language-unavailable":
      return new Error("No system voice is available for the selected language.");
    case "audio-busy":
      return new Error("The system audio output is busy and could not play speech.");
    case "audio-hardware":
      return new Error("No audio output device is available for system speech.");
    case "network":
      return new Error("A network error prevented the selected system voice from speaking.");
    case "text-too-long":
      return new Error("The text was too long for the system voice to speak.");
    case "canceled":
    case "interrupted":
      return new Error("System speech playback was interrupted.");
    default:
      return new Error(
        code
          ? `The system voice could not read this response (${code}).`
          : "The system voice could not read this response.",
      );
  }
}

function createSystemSpeechMeter() {
  const listeners = new Set<(level: number) => void>();
  let speaking = false;
  let sawBoundary = false;
  let level = 0;
  let target = 0;
  let phase = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const emit = (next: number) => {
    level = next;
    for (const listener of listeners) listener(next);
  };

  const stopTimer = () => {
    if (timer === null) return;
    clearInterval(timer);
    timer = null;
  };

  const tick = () => {
    if (!speaking || listeners.size === 0) {
      stopTimer();
      if (level !== 0) emit(0);
      return;
    }
    if (sawBoundary) {
      target = target > 0.01 ? target * 0.78 : 0;
    } else {
      phase += 0.42;
      const cadence =
        0.22 + 0.44 * (0.5 + 0.5 * Math.sin(phase)) * (0.6 + 0.4 * Math.sin(phase * 1.7 + 0.8));
      target = Math.max(cadence, target * 0.84);
    }
    const next = smoothReadAloudLevel(level, target);
    const rounded = next < 0.005 && target === 0 ? 0 : next;
    if (rounded !== level) emit(rounded);
  };

  const ensureTimer = () => {
    if (timer !== null || !speaking || listeners.size === 0) return;
    timer = setInterval(tick, READ_ALOUD_LEVEL_INTERVAL_MS);
  };

  return {
    startPiece: () => {
      speaking = true;
      sawBoundary = false;
      target = Math.max(target, 0.7);
      if (listeners.size > 0) {
        emit(Math.max(level, 0.45));
        ensureTimer();
      }
    },
    wordBoundary: (charIndex: number) => {
      speaking = true;
      sawBoundary = true;
      const peak = 0.58 + ((charIndex * 17) % 34) / 100;
      target = Math.max(target, peak);
      if (listeners.size > 0) {
        emit(Math.max(level, peak * 0.75));
        ensureTimer();
      }
    },
    boundary: () => {
      speaking = true;
      target = Math.max(target, 0.62);
      if (listeners.size > 0) {
        emit(Math.max(level, 0.4));
        ensureTimer();
      }
    },
    stop: () => {
      speaking = false;
      sawBoundary = false;
      target = 0;
      stopTimer();
      if (level !== 0) emit(0);
    },
    subscribe: (listener: (level: number) => void) => {
      listeners.add(listener);
      if (speaking) {
        if (level > 0) listener(level);
        ensureTimer();
      } else {
        listener(0);
      }
      return () => {
        listeners.delete(listener);
        listener(0);
        if (listeners.size === 0) stopTimer();
      };
    },
  };
}

async function systemPlayback(
  text: string,
  voice: string,
  speed: number,
  language: string,
  signal: AbortSignal,
): Promise<SpeechPlayback> {
  if (!("speechSynthesis" in window))
    throw new Error("System voices are not available in this browser.");
  await loadSystemVoices(signal);
  signal.throwIfAborted();
  const systemVoice = pickSystemVoice(speechSynthesis.getVoices(), voice, language);
  const meter = createSystemSpeechMeter();
  // Chrome drops the events of an utterance nothing refers to.
  const utterances: SpeechSynthesisUtterance[] = [];
  let started = false;
  let paused = false;
  let stopped = false;
  let activePieceToken = 0;
  let startTimer: ReturnType<typeof setTimeout> | null = null;
  let progressTimer: ReturnType<typeof setTimeout> | null = null;

  const clearWatchdogs = () => {
    if (startTimer !== null) {
      clearTimeout(startTimer);
      startTimer = null;
    }
    if (progressTimer !== null) {
      clearTimeout(progressTimer);
      progressTimer = null;
    }
  };

  const speech = createSystemSpeech({
    text,
    voice: JSON.stringify([systemVoice?.voiceURI ?? voice, language]),
    chunkBySentence: true,
    maxPieceLength: DEFAULT_SYSTEM_SPEECH_MAX_PIECE_LENGTH,
    speakPiece: (piece, { onWord, onDone, onError }) => {
      if (stopped || paused || signal.aborted) return;
      clearWatchdogs();
      const pieceToken = ++activePieceToken;
      let settled = false;
      const isStale = () =>
        settled || stopped || paused || signal.aborted || pieceToken !== activePieceToken;
      const clearPiece = () => {
        settled = true;
        if (pieceToken === activePieceToken) clearWatchdogs();
      };
      const failPiece = (error: Error) => {
        if (isStale()) return;
        clearPiece();
        meter.stop();
        speechSynthesis.cancel();
        utterances.length = 0;
        onError(error);
        speech.interrupt();
      };
      const armProgressWatchdog = () => {
        if (progressTimer !== null) clearTimeout(progressTimer);
        progressTimer = setTimeout(() => {
          failPiece(new Error("The system voice stalled while reading this response."));
        }, SYSTEM_SPEECH_PROGRESS_TIMEOUT_MS);
      };

      const utterance = new SpeechSynthesisUtterance(piece);
      utterance.rate = isAppleWebKit(navigator.userAgent) ? appleSystemSpeechRate(speed) : speed;
      if (language !== "auto") utterance.lang = language;
      else if (systemVoice?.lang) utterance.lang = systemVoice.lang;
      utterance.voice = systemVoice;
      utterance.onstart = () => {
        if (isStale()) return;
        if (startTimer !== null) {
          clearTimeout(startTimer);
          startTimer = null;
        }
        armProgressWatchdog();
        meter.startPiece();
      };
      utterance.onend = () => {
        if (isStale()) return;
        clearPiece();
        utterances.length = 0;
        meter.stop();
        onDone();
      };
      utterance.onerror = (event) => {
        if (isStale()) return;
        failPiece(systemSpeechError(event.error));
      };
      // Some voices, such as Chrome's network voices, send no boundaries; those read unhighlighted.
      utterance.onboundary = (event) => {
        if (isStale()) return;
        if (startTimer !== null) {
          clearTimeout(startTimer);
          startTimer = null;
        }
        armProgressWatchdog();
        if (event.name === "word") {
          onWord(event.charIndex);
          meter.wordBoundary(event.charIndex);
        } else {
          meter.boundary();
        }
      };

      utterances.length = 0;
      utterances.push(utterance);
      startTimer = setTimeout(() => {
        failPiece(new Error("The system voice did not start speaking in time."));
      }, SYSTEM_SPEECH_START_TIMEOUT_MS);
      try {
        speechSynthesis.speak(utterance);
      } catch (error) {
        failPiece(
          error instanceof Error ? error : new Error("The system voice could not start speaking."),
        );
      }
    },
  });

  return {
    play: async () => {
      if (stopped || signal.aborted) return;
      if (started && !paused) return;
      const resuming = started;
      started = true;
      paused = false;
      speechSynthesis.cancel();
      speechSynthesis.resume();
      speech.speak(resuming ? speech.position() : undefined);
    },
    pause: () => {
      if (stopped || paused) return;
      paused = true;
      activePieceToken++;
      clearWatchdogs();
      meter.stop();
      // Chromium/Electron on macOS frequently wedges speechSynthesis on native pause(); cancel and resume from offset instead.
      speech.interrupt();
      speechSynthesis.cancel();
      utterances.length = 0;
    },
    stop: () => {
      if (stopped) return;
      stopped = true;
      paused = false;
      activePieceToken++;
      clearWatchdogs();
      meter.stop();
      speech.interrupt();
      speechSynthesis.cancel();
      utterances.length = 0;
      speech.finish();
    },
    finished: speech.finished,
    position: speech.position,
    words: speech.words,
    levels: meter.subscribe,
  };
}

// Each one moves the media clock or starts or stops it.
const CLOCK_EVENTS = ["play", "playing", "pause", "seeked", "ratechange", "waiting"] as const;

const environmentReadAloud = createEnvironmentReadAloud({
  connection: readPreparedConnection,
  run: (effect, signal) => runEnvironmentSpeech(effect, signal && { signal }),
});

export const warmReadAloud = environmentReadAloud.warm;

// WebKit grants playback to the element touched by the gesture. Start it with one silent
// WAV sample while the click is still active, then reuse it for each generated chunk.
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiUAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQEAAACA";
let speechAudio: HTMLAudioElement | undefined;

function primeAudio() {
  const audio = (speechAudio ??= new Audio());
  if (audio.onended || canCapturePlayback(audio)) return;
  audio.src = SILENT_WAV;
  void audio.play().catch(() => {});
}

export const readAloudController = createReadAloudController(
  async (text, settings, signal, from) => {
    if (settings.provider === "system")
      return systemPlayback(text, settings.voice, settings.speed, settings.language, signal);
    const speech = await environmentReadAloud.start(text, settings, signal, from);
    signal.throwIfAborted();
    const audio = (speechAudio ??= new Audio());
    // CORS mode, like the environment's API requests, so the waveform can read what plays.
    audio.crossOrigin = "anonymous";
    audio.src = speech.url;
    audio.defaultPlaybackRate = audio.playbackRate = speech.rate(settings.speed);
    // Where in the speech the element's audio starts, once a seek opened it again.
    let opensAt = 0;
    let done: () => void = () => {};
    const finished = new Promise<void>((resolve, reject) => {
      done = resolve;
      audio.onended = done;
      audio.onerror = () => reject(new Error("Could not play the generated speech."));
    });
    let timed: ReturnType<typeof speech.timedWords> | null = null;
    // Safari cannot capture the audio element's output, so the meter follows the loudness the
    // environment measured instead.
    const measured = !canCapturePlayback(audio);
    const timedWords = () => {
      if (timed) return timed;
      const created = speech.timedWords(
        () => ({
          seconds: opensAt + audio.currentTime,
          rate: audio.playbackRate,
          playing: !audio.paused,
        }),
        measured,
      );
      for (const type of CLOCK_EVENTS) audio.addEventListener(type, created.refresh);
      return (timed = created);
    };
    return {
      play: () => audio.play(),
      pause: () => audio.pause(),
      stop: () => {
        if (timed) for (const type of CLOCK_EVENTS) audio.removeEventListener(type, timed.refresh);
        timed?.stop();
        done();
        if (audio.onended !== done) return;
        audio.onended = null;
        audio.onerror = null;
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      },
      finished,
      words: (listener) => timedWords().subscribe(listener),
      seek: (at) => {
        const seconds = timed?.secondsAt(at);
        if (seconds === undefined) return false;
        if (seekable(audio, seconds - opensAt)) audio.currentTime = seconds - opensAt;
        else {
          // A live stream ignores seeks beyond what the browser can seek; the environment opens
          // the audio there instead.
          const playing = !audio.paused;
          opensAt = seconds;
          audio.src = speech.urlAt(seconds);
          if (playing) void audio.play().catch(() => {});
        }
        timed?.refresh();
        return true;
      },
      setSpeed: (speed) => {
        audio.defaultPlaybackRate = audio.playbackRate = speech.rate(speed);
        timed?.refresh();
      },
      levels: (listener) =>
        measured ? timedWords().followLevels(listener) : playbackLevels(audio, listener),
    };
  },
  getMessages,
  prepareReadAloudMath,
  { primeAudio },
);

function seekable(audio: HTMLAudioElement, seconds: number) {
  for (let index = 0; index < audio.seekable.length; index++)
    if (audio.seekable.start(index) <= seconds && seconds <= audio.seekable.end(index)) return true;
  return false;
}
