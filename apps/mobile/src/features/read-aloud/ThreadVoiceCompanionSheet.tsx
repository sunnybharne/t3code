import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isVoiceCompanionPlaybackId,
  type VoiceCompanionMessage,
} from "@t3tools/client-runtime/voice-companion";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { SymbolView } from "../../components/ui/AppSymbol";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";
import { useAtomValue } from "@effect/atom-react";
import { readAloudController } from "./playback";
import { mobileVoiceCompanionController } from "./voiceCompanion";

const TITLE = msg("Voice Companion");
const EMPTY_MESSAGES: ReadonlyArray<VoiceCompanionMessage> = [];

type VoiceCompanionTarget = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle?: string;
};

export function ThreadVoiceCompanionSheet({ route }: StaticScreenProps<VoiceCompanionTarget>) {
  const { environmentId, threadId } = route.params;
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const threadKey = scopedThreadKey(threadRef);
  const shell = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const fallbackTitle = route.params.threadTitle ?? gt`Current chat`;
  const threadTitle = shell?.title ?? fallbackTitle;

  const snapshot = useSyncExternalStore(
    mobileVoiceCompanionController.subscribe,
    mobileVoiceCompanionController.getSnapshot,
  );
  const readAloud = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const [draft, setDraft] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Opens the companion session and triggers the initial briefing on mount.
  useEffect(() => {
    const ref = scopeThreadRef(environmentId, threadId);
    const currentShell = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
    mobileVoiceCompanionController.open(ref, currentShell?.title ?? fallbackTitle, {
      autoBrief: true,
      latestRunId: currentShell?.latestRun?.runId ?? null,
      latestStatus: currentShell?.latestRun?.status ?? null,
    });
    return () => {
      mobileVoiceCompanionController.close();
    };
  }, [environmentId, threadId, fallbackTitle]);

  const session = snapshot.sessions[threadKey];
  const messages = session?.messages ?? EMPTY_MESSAGES;
  const loading = session?.loading === true;
  const error = session?.error ?? null;
  const speaking =
    isVoiceCompanionPlaybackId(readAloud.id) &&
    (readAloud.status === "loading" ||
      readAloud.status === "playing" ||
      readAloud.status === "paused");

  const close = () => navigation.goBack();

  const submit = (rawText?: string) => {
    if (loading) return;
    const question = (rawText ?? draft).trim();
    if (!question) {
      void mobileVoiceCompanionController.requestBriefing(threadRef, threadTitle, {
        speak: snapshot.autoSpeakReplies,
      });
      return;
    }
    setDraft("");
    void mobileVoiceCompanionController.askQuestion(threadRef, threadTitle, question);
  };

  const quickPrompts = [
    gt`What was done and what was not done?`,
    gt`Which files changed?`,
    gt`Any errors or blockers?`,
  ];

  const content = (
    <View className="flex-1">
      <ScrollView
        className="flex-1"
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
        contentContainerClassName="gap-3 px-5 pt-3 pb-4"
      >
        <Text className="text-xs text-foreground-muted" numberOfLines={1}>
          {threadTitle}
        </Text>
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={snapshot.autoSpeakReplies ? gt`Talk back: On` : gt`Talk back: Off`}
            size="compact"
            onPress={() =>
              mobileVoiceCompanionController.setAutoSpeakReplies(!snapshot.autoSpeakReplies)
            }
          />
          <Button
            label={gt`Fresh update`}
            size="compact"
            disabled={loading}
            onPress={() =>
              void mobileVoiceCompanionController.requestBriefing(threadRef, threadTitle, {
                speak: snapshot.autoSpeakReplies,
              })
            }
          />
          {speaking ? (
            <Button
              label={gt`Stop voice`}
              size="compact"
              onPress={() => mobileVoiceCompanionController.stopSpeaking()}
            />
          ) : null}
          {messages.length > 0 ? (
            <Button
              label={gt`Clear`}
              size="compact"
              disabled={loading}
              onPress={() => mobileVoiceCompanionController.clearSession(threadRef)}
            />
          ) : null}
        </View>

        {messages.length === 0 && loading ? (
          <View className="flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-surface px-4 py-3">
            <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            <Text className="flex-1 text-sm text-foreground-muted">
              {gt`Checking this chat for the latest update…`}
            </Text>
          </View>
        ) : null}

        {messages.map((message) => {
          const isAssistant = message.role === "assistant";
          return (
            <View
              key={message.id}
              className={
                isAssistant
                  ? "gap-1.5 rounded-2xl border border-border-subtle bg-surface px-4 py-3"
                  : "ml-8 gap-1 rounded-2xl bg-primary/15 px-4 py-2.5"
              }
            >
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {isAssistant ? gt`Companion` : gt`You`}
                </Text>
                {isAssistant ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Speak this reply again`}
                    onPress={() =>
                      void mobileVoiceCompanionController.replayMessage(
                        threadRef,
                        threadTitle,
                        message.id,
                      )
                    }
                    className="p-1 active:opacity-60"
                  >
                    <SymbolView
                      name="speaker.wave.2"
                      size={15}
                      tintColorClassName="accent-foreground-muted"
                    />
                  </Pressable>
                ) : null}
              </View>
              <Text selectable className="text-sm leading-normal text-foreground">
                {message.text}
              </Text>
            </View>
          );
        })}

        {messages.length > 0 && loading ? (
          <View className="flex-row items-center gap-2 rounded-2xl border border-border-subtle bg-surface px-4 py-2.5">
            <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            <Text className="text-xs text-foreground-muted">
              {gt`Checking the chat and preparing your answer…`}
            </Text>
          </View>
        ) : null}

        {error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {error}
          </Text>
        ) : null}
      </ScrollView>

      <View
        className="gap-2 border-t border-border-subtle px-5 pt-3"
        style={{ paddingBottom: Math.max(insets.bottom, 16) }}
      >
        {!loading ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row gap-2">
              {quickPrompts.map((prompt) => (
                <Button key={prompt} label={prompt} size="compact" onPress={() => submit(prompt)} />
              ))}
            </View>
          </ScrollView>
        ) : null}
        <View className="flex-row items-end gap-2">
          <TextInput
            accessibilityLabel={gt`Ask Voice Companion`}
            placeholder={gt`Ask anything about this chat…`}
            value={draft}
            onChangeText={setDraft}
            multiline
            editable={!loading}
            className="max-h-28 flex-1 rounded-xl border border-border-subtle px-3 py-2 text-sm text-foreground"
          />
          <Button
            label={draft.trim() ? gt`Ask` : gt`Update`}
            tone="primary"
            size="compact"
            disabled={loading}
            onPress={() => submit()}
          />
        </View>
      </View>
    </View>
  );

  if (Platform.OS === "ios") {
    return (
      <View collapsable={false} className="flex-1 bg-sheet">
        <SheetHeader presentation="native" title={m(TITLE)} onClose={close} />
        {content}
      </View>
    );
  }

  return (
    <View collapsable={false} className="flex-1 bg-header">
      <NativeStackScreenOptions options={{ sheetCornerRadius: 28 }} />
      <AppBar sheet title={m(TITLE)} hideBottomBorder onBack={close} />
      <ScreenContent>{content}</ScreenContent>
    </View>
  );
}
