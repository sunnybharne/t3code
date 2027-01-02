import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  createVoiceCompanionController,
  type PreferredLocalSpeech,
} from "@t3tools/client-runtime/voice-companion";
import * as Option from "effect/Option";

import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { readAloudController } from "./readAloud";
import { hasActiveVoiceInputMatching } from "./voiceInputSession";

export type { PreferredLocalSpeech };

let preferredLocalSpeech: PreferredLocalSpeech | null = null;
const preferredLocalSpeechListeners = new Set<() => void>();

function samePreferredLocalSpeech(
  a: PreferredLocalSpeech | null,
  b: PreferredLocalSpeech | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  return a.environmentId === b.environmentId && a.model === b.model && a.voice === b.voice;
}

export function getPreferredLocalSpeech(): PreferredLocalSpeech | null {
  return preferredLocalSpeech;
}

export function setPreferredLocalSpeech(next: PreferredLocalSpeech | null): void {
  if (samePreferredLocalSpeech(preferredLocalSpeech, next)) return;
  preferredLocalSpeech = next;
  for (const listener of preferredLocalSpeechListeners) listener();
}

export function subscribePreferredLocalSpeech(listener: () => void): () => void {
  preferredLocalSpeechListeners.add(listener);
  return () => {
    preferredLocalSpeechListeners.delete(listener);
  };
}

function isReadAloudPlaybackActive(
  snap: ReturnType<typeof readAloudController.getSnapshot>,
): boolean {
  return snap.status === "loading" || snap.status === "playing" || snap.status === "paused";
}

export const voiceCompanionController = createVoiceCompanionController({
  ask: async (ref, input) => {
    const result = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.askVoiceCompanion,
      { environmentId: ref.environmentId, input },
      { reportFailure: false },
    );
    if (result._tag === "Success") return result.value;
    throw new Error(errorDisplayMessage(squashAtomCommandFailure(result)) ?? undefined);
  },
  speak: async (playbackId, text, settings) => {
    await readAloudController.start(playbackId, text, settings);
  },
  stopSpeech: () => {
    readAloudController.stop();
  },
  getReadAloudSettings: () => getClientSettings().readAloud,
  getPreferredLocalSpeech,
  isPlaybackActive: (playbackId) => {
    const snap = readAloudController.getSnapshot();
    return snap.id === playbackId && isReadAloudPlaybackActive(snap);
  },
  isVoiceInputActive: () => hasActiveVoiceInputMatching(() => true),
  readLatestAssistantReply: (ref) => {
    const detail = appAtomRegistry.get(environmentThreadDetails.stateAtom(ref));
    const thread = Option.getOrNull(detail.data);
    if (!thread) return null;
    for (let index = thread.messages.length - 1; index >= 0; index--) {
      const message = thread.messages[index];
      if (message?.role === "assistant" && !message.streaming && message.text.trim().length > 0) {
        return message.text;
      }
    }
    return null;
  },
});

readAloudController.subscribe(() => {
  const snap = readAloudController.getSnapshot();
  voiceCompanionController.syncPlaybackState(isReadAloudPlaybackActive(snap) ? snap.id : null);
});
