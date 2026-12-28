import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { createVoiceCompanionController } from "@t3tools/client-runtime/voice-companion";
import { DEFAULT_READ_ALOUD_SETTINGS } from "@t3tools/contracts/readAloud";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadEnvironment } from "../../state/threads";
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
});
