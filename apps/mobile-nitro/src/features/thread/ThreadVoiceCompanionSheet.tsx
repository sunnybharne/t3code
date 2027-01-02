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
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useRoute } from "nitro-ui-navigation";
import {
  List,
  ListDataSource,
  type ListRenderers,
  Text,
  TextInput,
  type TextInputRef,
  View,
} from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import type { DetailRoutes } from "../../routes.ts";
import { appAtomRegistry } from "../../state/registry.ts";
import { environmentThreadShells, threadEnvironment } from "../../state/threads.ts";
import { ActivityIndicator } from "../../ui/ActivityIndicator.tsx";
import { useBottomInset } from "../../ui/bottomInsets.ts";
import { Button } from "../../ui/Button.tsx";
import { GlassSurface } from "../../ui/GlassSurface.tsx";
import { Icon } from "../../ui/Icon.tsx";
import { KeyboardInset } from "../../ui/KeyboardInset.tsx";
import { ChipRow } from "../../ui/MenuChips.tsx";
import { Pressable } from "../../ui/Pressable.tsx";
import { useSafeArea } from "../../ui/safeArea.ts";
import { useTheme } from "../../ui/theme.ts";
import { impactHaptic } from "../../ui/uikit.ts";

const EMPTY_MESSAGES: ReadonlyArray<VoiceCompanionMessage> = [];
const COMPOSER_MIN_HEIGHT = 52;
const QUICK_PROMPT_CHIP_HEIGHT = 32;

type CompanionRows = {
  block: {
    readonly node: ReactNode;
    readonly gap: number;
  };
};

const companionRenderers: ListRenderers<CompanionRows> = {
  block: ({ item }) => <View layout={{ paddingBottom: item.data.gap }}>{item.data.node}</View>,
};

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
  // Nitro has no read-aloud TTS runtime yet; keep spoken replies disabled and non-blocking.
  speak: async () => undefined,
  stopSpeech: () => undefined,
  getReadAloudSettings: () => DEFAULT_READ_ALOUD_SETTINGS,
});
nitroVoiceCompanionController.setAutoSpeakReplies(false);

function VoiceCompanionComposer(props: {
  readonly loading: boolean;
  readonly onSubmit: (rawText?: string) => boolean;
}) {
  const theme = useTheme();
  const m = useMessages();
  const sides = useSafeArea("left", "right");
  const bottomInset = useBottomInset();
  const inputRef = useRef<TextInputRef>(null);
  const replacing = useRef(false);
  const [draft, setDraft] = useState("");

  const replaceText = (text: string) => {
    replacing.current = inputRef.current?.markedTextRange !== undefined;
    setDraft(text);
    inputRef.current?.setText(text);
    if (replacing.current) inputRef.current?.blur();
  };

  const submit = (rawText?: string) => {
    if (props.loading) return;
    const text = (rawText ?? draft).trim();
    if (!props.onSubmit(text)) return;
    if (text.length > 0) {
      replaceText("");
    }
    inputRef.current?.blur();
  };

  const quickPrompts = [
    m(msg("What was done and what was not done?")),
    m(msg("Which files changed?")),
    m(msg("Any errors or blockers?")),
  ];

  return (
    <View
      layout={{
        position: "absolute",
        left: 0,
        right: 0,
        bottom: bottomInset + 8,
      }}
    >
      {!props.loading ? (
        <View layout={{ paddingLeft: sides.left, paddingRight: sides.right }}>
          <ChipRow inset={12}>
            {quickPrompts.map((prompt) => (
              <Pressable
                key={prompt}
                onPress={() => submit(prompt)}
                layout={{
                  flexDirection: "row",
                  alignItems: "center",
                  height: QUICK_PROMPT_CHIP_HEIGHT,
                  paddingLeft: 12,
                  paddingRight: 12,
                  borderWidth: 1,
                }}
                style={{
                  background: theme.glassFallback,
                  borderColor: theme.inputBorder,
                  cornerRadius: QUICK_PROMPT_CHIP_HEIGHT / 2,
                }}
              >
                <Text
                  fontSize={13}
                  fontWeight="medium"
                  color={theme.foreground}
                  numberOfLines={1}
                  iosRenderer="core-text"
                >
                  {prompt}
                </Text>
              </Pressable>
            ))}
          </ChipRow>
        </View>
      ) : null}

      <View layout={{ paddingLeft: sides.left + 12, paddingRight: sides.right + 12 }}>
        <GlassSurface
          cornerRadius={COMPOSER_MIN_HEIGHT / 2}
          layout={{
            flexDirection: "row",
            alignItems: "flex-end",
            minHeight: COMPOSER_MIN_HEIGHT,
            paddingLeft: 14,
            paddingRight: 6,
            paddingTop: 6,
            paddingBottom: 6,
            gap: 8,
          }}
        >
          <TextInput
            ref={inputRef}
            multiline
            defaultValue={draft}
            placeholder={m(msg("Ask anything about this chat…"))}
            isUserInteractionEnabled={!props.loading}
            // Reject edits while loading; Return submits instead of adding a newline.
            onBeforeTextChange={(edit) => {
              if (props.loading) return edit.text;
              if (!edit.proposedText.includes("\n")) return edit.proposedText;
              if (edit.proposedText.replace(/\r?\n/g, "") === edit.text.replace(/\r?\n/g, "")) {
                queueMicrotask(() => submit(edit.text));
                return edit.text;
              }
              return edit.proposedText.replace(/\r?\n+/g, " ");
            }}
            onTextChanged={(change) => {
              if (replacing.current) {
                replacing.current = change.markedTextRange !== undefined;
                return;
              }
              setDraft(change.text);
            }}
            layout={{
              flex: 1,
              height: undefined,
              minHeight: 40,
              maxHeight: 112,
              paddingTop: 10,
              paddingBottom: 9,
            }}
            style={{ opacity: props.loading ? 0.5 : 1 }}
          />
          <Button
            label={draft.trim() ? m(msg("Ask")) : m(msg("Update"))}
            tone="primary"
            compact
            disabled={props.loading}
            onPress={() => submit()}
          />
        </GlassSurface>
      </View>
    </View>
  );
}

export function ThreadVoiceCompanionSheet() {
  const theme = useTheme();
  const m = useMessages();
  const sides = useSafeArea("left", "right");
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

  const isBusy = () => loading || nitroVoiceCompanionController.getSession(threadRef).loading;

  const submit = (rawText?: string): boolean => {
    if (isBusy()) return false;
    impactHaptic();
    const question = (rawText ?? "").trim();
    if (!question) {
      void nitroVoiceCompanionController.requestBriefing(threadRef, threadTitle, { speak: false });
      return true;
    }
    void nitroVoiceCompanionController.askQuestion(threadRef, threadTitle, question);
    return true;
  };

  const [rows] = useState(
    () =>
      new ListDataSource<CompanionRows>({
        isContentEqualByType: {
          block: (left, right) =>
            left.data.node === right.data.node && left.data.gap === right.data.gap,
        },
      }),
  );

  const blocks: Array<{ readonly key: string; readonly node: ReactNode }> = [
    {
      key: "header",
      node: (
        <View layout={{ gap: 10 }}>
          <Text fontSize={13} color={theme.muted} numberOfLines={1}>
            {threadTitle}
          </Text>
          <View layout={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            <Button
              label={m(msg("Fresh update"))}
              compact
              disabled={loading}
              onPress={() => {
                if (isBusy()) return;
                impactHaptic();
                void nitroVoiceCompanionController.requestBriefing(threadRef, threadTitle, {
                  speak: false,
                  forceRefresh: true,
                });
              }}
            />
            {messages.length > 0 ? (
              <Button
                label={m(msg("Clear"))}
                compact
                disabled={loading}
                onPress={() => {
                  if (isBusy()) return;
                  impactHaptic();
                  nitroVoiceCompanionController.clearSession(threadRef);
                }}
              />
            ) : null}
          </View>
        </View>
      ),
    },
  ];

  if (messages.length === 0 && loading) {
    blocks.push({
      key: "initial-loading",
      node: (
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderWidth: 1,
          }}
          style={{
            background: theme.card,
            borderColor: theme.borderSubtle,
            cornerRadius: 14,
          }}
        >
          <ActivityIndicator layout={{ width: 18, height: 18 }} />
          <Text fontSize={14} color={theme.muted} layout={{ flex: 1 }}>
            {m(msg("Checking this chat for the latest update…"))}
          </Text>
        </View>
      ),
    });
  }

  if (messages.length === 0 && !loading && !error) {
    blocks.push({
      key: "empty",
      node: (
        <View
          layout={{
            gap: 6,
            paddingHorizontal: 16,
            paddingVertical: 14,
            borderWidth: 1,
          }}
          style={{
            background: theme.card,
            borderColor: theme.borderSubtle,
            cornerRadius: 14,
          }}
        >
          <View layout={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Icon name="headphones" size={16} color={theme.primary} />
            <Text fontSize={14} fontWeight="medium" color={theme.foreground}>
              {m(msg("Ask about this chat"))}
            </Text>
          </View>
          <Text fontSize={13} lineHeight={19} color={theme.muted}>
            {m(
              msg(
                "Get a summary of what got done and what did not, or ask any follow-up question without touching the main chat.",
              ),
            )}
          </Text>
        </View>
      ),
    });
  }

  for (const message of messages) {
    const isAssistant = message.role === "assistant";
    blocks.push({
      key: message.id,
      node: (
        <View
          layout={{
            gap: 4,
            paddingHorizontal: 14,
            paddingVertical: 12,
            ...(isAssistant ? { borderWidth: 1 } : { marginLeft: 28 }),
          }}
          style={{
            background: isAssistant ? theme.card : theme.subtleStrong,
            ...(isAssistant ? { borderColor: theme.borderSubtle } : {}),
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
      ),
    });
  }

  if (messages.length > 0 && loading) {
    blocks.push({
      key: "reply-loading",
      node: (
        <View
          layout={{
            flexDirection: "row",
            alignItems: "center",
            gap: 10,
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderWidth: 1,
          }}
          style={{
            background: theme.card,
            borderColor: theme.borderSubtle,
            cornerRadius: 14,
          }}
        >
          <ActivityIndicator layout={{ width: 16, height: 16 }} />
          <Text fontSize={13} color={theme.muted} layout={{ flex: 1 }}>
            {m(msg("Checking the chat and preparing your answer…"))}
          </Text>
        </View>
      ),
    });
  }

  if (error !== null) {
    blocks.push({
      key: "error",
      node: (
        <View
          layout={{
            gap: 10,
            paddingHorizontal: 14,
            paddingVertical: 12,
            borderWidth: 1,
          }}
          style={{
            background: theme.dangerBackground,
            borderColor: theme.dangerBorder,
            cornerRadius: 14,
          }}
        >
          <Text fontSize={14} lineHeight={20} color={theme.danger}>
            {error}
          </Text>
          <Button
            label={m(msg("Try again"))}
            compact
            disabled={loading}
            onPress={() => {
              if (isBusy()) return;
              impactHaptic();
              void nitroVoiceCompanionController.retry(threadRef, threadTitle, { speak: false });
            }}
          />
        </View>
      ),
    });
  }

  // The native List owns its rows outside React, so each render hands it the current blocks.
  useEffect(() => {
    rows.replaceData(
      blocks.map(({ key, node }, index) => ({
        type: "block" as const,
        key,
        data: { node, gap: index === blocks.length - 1 ? 0 : 12 },
      })),
    );
  });

  return (
    <KeyboardInset anchorsToEnd layout={{ flex: 1 }} style={{ background: theme.sheet }}>
      <List
        dataSource={rows}
        renderers={companionRenderers}
        estimatedItemSize={80}
        contentPadding={{
          left: sides.left + 20,
          right: sides.right + 20,
          top: 16,
          // KeyboardInset covers the pinned composer up to its top edge; leave breathing room.
          bottom: 16,
        }}
        layout={{ flex: 1 }}
        style={{ background: theme.sheet }}
      />
      <VoiceCompanionComposer key={threadKey} loading={loading} onSubmit={submit} />
    </KeyboardInset>
  );
}
