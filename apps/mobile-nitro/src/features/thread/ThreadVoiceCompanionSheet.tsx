import { useAtomValue } from "@effect/atom-react";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  createVoiceCompanionController,
  type VoiceCompanionMessage,
} from "@t3tools/client-runtime/voice-companion";
import { DEFAULT_READ_ALOUD_SETTINGS } from "@t3tools/contracts/readAloud";
import { msg } from "gt-i18n";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useRoute } from "nitro-ui-navigation";
import { Text, TextInput, View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells, threadEnvironment } from "../../state/threads.ts";
import { Button } from "../../ui/Button.tsx";
import { ScrollPage } from "../../ui/ScrollPage.tsx";
import { useTheme } from "../../ui/theme.ts";
import { impactHaptic } from "../../ui/uikit.ts";

const EMPTY_MESSAGES: ReadonlyArray<VoiceCompanionMessage> = [];

const nitroVoiceCompanionController = createVoiceCompanionController({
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
  // Nitro read-aloud TTS playback is not yet wired; keep spoken replies non-blocking.
  speak: async () => undefined,
  stopSpeech: () => undefined,
  getReadAloudSettings: () => DEFAULT_READ_ALOUD_SETTINGS,
});

export function ThreadVoiceCompanionSheet() {
  const theme = useTheme();
  const m = useMessages();
  const params = useRoute().params as DetailRoutes["ThreadVoiceCompanion"];
  const { environmentId, threadId } = params;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const threadKey = scopedThreadKey(threadRef);
  const shell = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const fallbackTitle = params.threadTitle ?? m(msg("Current chat"));
  const threadTitle = shell?.title ?? fallbackTitle;

  const snapshot = useSyncExternalStore(
    nitroVoiceCompanionController.subscribe,
    nitroVoiceCompanionController.getSnapshot,
  );
  const [draft, setDraft] = useState("");
  const [inputNonce, setInputNonce] = useState(0);

  useEffect(() => {
    const ref = scopeThreadRef(environmentId, threadId);
    const currentShell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
    nitroVoiceCompanionController.open(ref, currentShell?.title ?? fallbackTitle, {
      autoBrief: true,
      latestRunId: currentShell?.latestRun?.runId ?? null,
      latestStatus: currentShell?.latestRun?.status ?? null,
    });
    return () => {
      nitroVoiceCompanionController.close();
    };
  }, [environmentId, threadId, fallbackTitle]);

  const session = snapshot.sessions[threadKey];
  const messages = session?.messages ?? EMPTY_MESSAGES;
  const loading = session?.loading === true;
  const error = session?.error ?? null;

  const submit = (rawText?: string) => {
    if (loading) return;
    impactHaptic();
    const question = (rawText ?? draft).trim();
    if (!question) {
      void nitroVoiceCompanionController.requestBriefing(threadRef, threadTitle, { speak: false });
      return;
    }
    setDraft("");
    setInputNonce((value) => value + 1);
    void nitroVoiceCompanionController.askQuestion(threadRef, threadTitle, question);
  };

  const quickPrompts = [
    m(msg("What was done and what was not done?")),
    m(msg("Which files changed?")),
    m(msg("Any errors or blockers?")),
  ];

  return (
    <ScrollPage
      gap={14}
      paddingTop={16}
      paddingBottom={28}
      paddingHorizontal={20}
      background={theme.sheet}
    >
      <Text fontSize={13} color={theme.muted} numberOfLines={1}>
        {threadTitle}
      </Text>

      <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          label={m(msg("Fresh update"))}
          compact
          disabled={loading}
          onPress={() => {
            impactHaptic();
            void nitroVoiceCompanionController.requestBriefing(threadRef, threadTitle, {
              speak: false,
            });
          }}
        />
        {messages.length > 0 ? (
          <Button
            label={m(msg("Clear"))}
            compact
            disabled={loading}
            onPress={() => {
              impactHaptic();
              nitroVoiceCompanionController.clearSession(threadRef);
            }}
          />
        ) : null}
      </View>

      {messages.length === 0 && loading ? (
        <View
          layout={{ paddingHorizontal: 14, paddingVertical: 12 }}
          style={{ background: theme.card, cornerRadius: 14 }}
        >
          <Text fontSize={14} color={theme.muted}>
            {m(msg("Checking this chat for the latest update…"))}
          </Text>
        </View>
      ) : null}

      {messages.map((message) => {
        const isAssistant = message.role === "assistant";
        return (
          <View
            key={message.id}
            layout={{
              gap: 4,
              paddingHorizontal: 14,
              paddingVertical: 12,
              ...(isAssistant ? {} : { marginLeft: 28 }),
            }}
            style={{
              background: isAssistant ? theme.card : theme.subtleStrong,
              cornerRadius: 14,
            }}
          >
            <Text fontSize={11} fontWeight="medium" color={theme.muted}>
              {isAssistant ? m(msg("Companion")) : m(msg("You"))}
            </Text>
            <Text fontSize={14} lineHeight={20} color={theme.foreground}>
              {message.text}
            </Text>
          </View>
        );
      })}

      {messages.length > 0 && loading ? (
        <Text fontSize={13} color={theme.muted}>
          {m(msg("Checking the chat and preparing your answer…"))}
        </Text>
      ) : null}

      {error ? (
        <Text fontSize={14} color={theme.danger}>
          {error}
        </Text>
      ) : null}

      {!loading ? (
        <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {quickPrompts.map((prompt) => (
            <Button key={prompt} label={prompt} compact onPress={() => submit(prompt)} />
          ))}
        </View>
      ) : null}

      <View
        layout={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 12 }}
        style={{ background: theme.inputBackground, cornerRadius: 14 }}
      >
        <TextInput
          key={inputNonce}
          layout={{ flex: 1, height: 44 }}
          placeholder={m(msg("Ask anything about this chat…"))}
          defaultValue={draft}
          onTextChanged={({ text }) => setDraft(text)}
        />
        <Button
          label={draft.trim() ? m(msg("Ask")) : m(msg("Update"))}
          tone="primary"
          compact
          disabled={loading}
          onPress={() => submit()}
        />
      </View>
    </ScrollPage>
  );
}
