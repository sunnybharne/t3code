import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { createVoiceCompanionController } from "@t3tools/client-runtime/voice-companion";
import * as Option from "effect/Option";

import { getClientSettings } from "../hooks/useSettings";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentThreadDetails, threadEnvironment } from "../state/threads";
import { readAloudController } from "./readAloud";
import { hasActiveVoiceInputMatching } from "./voiceInputSession";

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
