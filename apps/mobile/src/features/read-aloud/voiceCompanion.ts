import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { createVoiceCompanionController } from "@t3tools/client-runtime/voice-companion";
import { DEFAULT_READ_ALOUD_SETTINGS } from "@t3tools/contracts/readAloud";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { readAloudController } from "./playback";

export const mobileVoiceCompanionController = createVoiceCompanionController({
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
  getReadAloudSettings: () => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    return AsyncResult.isSuccess(preferences)
      ? (preferences.value.readAloud ?? DEFAULT_READ_ALOUD_SETTINGS)
      : DEFAULT_READ_ALOUD_SETTINGS;
  },
  isPlaybackActive: (playbackId) => {
    const snapshot = readAloudController.getSnapshot();
    return (
      snapshot.id === playbackId &&
      (snapshot.status === "loading" ||
        snapshot.status === "playing" ||
        snapshot.status === "paused")
    );
  },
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
  const snapshot = readAloudController.getSnapshot();
  const activeId =
    snapshot.status === "loading" || snapshot.status === "playing" || snapshot.status === "paused"
      ? snapshot.id
      : null;
  mobileVoiceCompanionController.syncPlaybackState(activeId);
});
