import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isVoiceCompanionPlaybackId,
  type VoiceCompanionMessage,
} from "@t3tools/client-runtime/voice-companion";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { READ_ALOUD_SPEEDS } from "@t3tools/contracts/readAloud";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Platform, Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { saveMobilePreferences } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { openSettings } from "../settings/settings-navigation";
import { readAloudController } from "./playback";
import { useReadAloudSettings } from "./useReadAloudSettings";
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
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const readAloudSettings = useReadAloudSettings();
  const speedFormat = new Intl.NumberFormat(useFormattingLocale());
  const scrollRef = useRef<ScrollViewInstance>(null);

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
  const ttsError =
    readAloud.status === "error" && isVoiceCompanionPlaybackId(readAloud.id) && readAloud.error
      ? readAloud.error
      : null;
  const speaking =
    isVoiceCompanionPlaybackId(readAloud.id) &&
    (readAloud.status === "loading" ||
      readAloud.status === "playing" ||
      readAloud.status === "paused");
  const paused = readAloud.status === "paused";
  const lastMessageId = messages.at(-1)?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the companion transcript to the bottom when new messages, loading, or errors appear.
  useEffect(() => {
    if (lastMessageId === null && !loading && !error && !ttsError) return;
    const frame = requestAnimationFrame(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [lastMessageId, loading, error, ttsError]);

  const close = () => navigation.goBack();

  const changeSpeed = (speed: number) => {
    if (speed === readAloudSettings.speed) return;
    void savePreferences({ readAloud: { ...readAloudSettings, speed } });
    void readAloudController.setSpeed(speed);
  };

  const submit = (rawText?: string) => {
    if (loading) return;
    mobileVoiceCompanionController.stopSpeaking();
    const question = (rawText ?? draft).trim();
    if (!question) {
      void mobileVoiceCompanionController.requestBriefing(threadRef, threadTitle);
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

  const speedLabel = gt`${{ speed: speedFormat.format(readAloudSettings.speed) }}×`;
  const showVoiceUpgradeHint =
    readAloudSettings.provider === "off" || readAloudSettings.provider === "system";

  const content = (
    <KeyboardAvoidingView automaticOffset behavior="padding" className="flex-1">
      <ScrollView
        ref={scrollRef}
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
            onPress={() => {
              mobileVoiceCompanionController.stopSpeaking();
              void mobileVoiceCompanionController.requestBriefing(threadRef, threadTitle, {
                forceRefresh: true,
              });
            }}
          />
          {messages.length > 0 ? (
            <Button
              label={gt`Clear`}
              size="compact"
              disabled={loading}
              onPress={() => mobileVoiceCompanionController.clearSession(threadRef)}
            />
          ) : null}
        </View>

        {showVoiceUpgradeHint ? (
          <View className="flex-row items-center justify-between gap-2 rounded-2xl border border-border-subtle bg-surface px-3.5 py-2.5">
            <Text className="min-w-0 flex-1 text-xs leading-normal text-foreground-muted">
              {gt`Using device speech. Pick a local neural model on your environment or a cloud voice for richer playback.`}
            </Text>
            <Button
              label={gt`Voice settings`}
              size="compact"
              tone="text"
              onPress={() => openSettings(navigation, "SettingsVoiceAdvanced")}
            />
          </View>
        ) : null}

        {messages.length === 0 && loading ? (
          <View className="flex-row items-center gap-2.5 rounded-2xl border border-border-subtle bg-surface px-4 py-3">
            <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            <Text className="flex-1 text-sm text-foreground-muted">
              {gt`Checking this chat for the latest update…`}
            </Text>
          </View>
        ) : null}

        {messages.length === 0 && !loading && !error ? (
          <View className="gap-2 rounded-2xl border border-dashed border-border-subtle bg-surface px-4 py-4">
            <View className="flex-row items-center gap-2">
              <SymbolView
                name="headphones"
                size={16}
                tintColorClassName="accent-primary-text"
                type="monochrome"
              />
              <Text className="text-sm font-t3-medium text-foreground">
                {gt`Ask this AI about the chat`}
              </Text>
            </View>
            <Text className="text-xs leading-relaxed text-foreground-muted">
              {gt`Get a spoken summary of what got done, what did not, or ask any follow-up question without touching the main chat.`}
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
          <View
            accessibilityRole="alert"
            className="gap-2 rounded-2xl border border-danger-foreground/30 bg-danger/10 px-4 py-3"
          >
            <Text className="text-sm text-danger-foreground">{error}</Text>
            <Button
              label={gt`Try again`}
              size="compact"
              disabled={loading}
              onPress={() => {
                mobileVoiceCompanionController.stopSpeaking();
                void mobileVoiceCompanionController.retry(threadRef, threadTitle);
              }}
            />
          </View>
        ) : null}

        {ttsError && ttsError !== error ? (
          <View
            accessibilityRole="alert"
            className="gap-1.5 rounded-2xl border border-danger-foreground/30 bg-danger/10 px-4 py-3"
          >
            <Text className="text-sm text-danger-foreground">{ttsError}</Text>
          </View>
        ) : null}
      </ScrollView>

      {speaking ? (
        <View
          accessibilityRole="toolbar"
          accessibilityLabel={gt`Voice playback controls`}
          className="mx-5 mb-2 flex-row items-center gap-1 rounded-2xl border border-border-subtle bg-surface px-2 py-1"
        >
          {readAloud.status === "loading" ? (
            <View
              accessible
              accessibilityLabel={gt`Preparing voice`}
              accessibilityState={{ busy: true }}
              className="h-9 w-9 items-center justify-center"
            >
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            </View>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={paused ? gt`Resume speaking` : gt`Pause speaking`}
              onPress={() =>
                paused ? void readAloudController.resume() : readAloudController.pause()
              }
              className="h-9 w-9 items-center justify-center active:opacity-70"
            >
              <SymbolView
                name={paused ? "play.fill" : "pause.fill"}
                size={13}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            </Pressable>
          )}
          <Text className="min-w-0 flex-1 font-t3-medium text-xs text-foreground" numberOfLines={1}>
            {readAloud.status === "loading"
              ? gt`Preparing voice…`
              : paused
                ? gt`Voice paused`
                : gt`Speaking update…`}
          </Text>
          <Menu
            accessible
            accessibilityRole="button"
            accessibilityLabel={gt`Playback speed: ${{ speed: speedFormat.format(readAloudSettings.speed) }}×`}
            title={gt`Playback speed`}
            actions={READ_ALOUD_SPEEDS.map((speed) => ({
              id: String(speed),
              title: gt`${{ speed: speedFormat.format(speed) }}×`,
              state: speed === readAloudSettings.speed ? ("on" as const) : ("off" as const),
            }))}
            onPressAction={({ nativeEvent }) => changeSpeed(Number(nativeEvent.event))}
          >
            <View className="h-9 flex-row items-center gap-1 px-2">
              <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
                {speedLabel}
              </Text>
              <SymbolView
                name="chevron.down"
                size={10}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </View>
          </Menu>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Stop speaking`}
            onPress={() => mobileVoiceCompanionController.stopSpeaking()}
            className="h-9 w-9 items-center justify-center active:opacity-70"
          >
            <SymbolView
              name="stop.fill"
              size={13}
              tintColorClassName="accent-foreground-secondary"
              type="monochrome"
            />
          </Pressable>
        </View>
      ) : null}

      <View
        className="gap-2 border-t border-border-subtle px-5 pt-3"
        style={{ paddingBottom: keyboardVisible ? 10 : Math.max(insets.bottom, 16) }}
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
            className="max-h-28 min-h-10 flex-1 rounded-xl border border-border-subtle px-3 py-2 text-sm text-foreground"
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
    </KeyboardAvoidingView>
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
