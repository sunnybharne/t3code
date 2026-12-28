import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isVoiceCompanionPlaybackId,
  type VoiceCompanionMessage,
} from "@t3tools/client-runtime/voice-companion";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  HeadphonesIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  SquareIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { readAloudController } from "~/speech/readAloud";
import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import { voiceCompanionController } from "~/speech/voiceCompanion";
import { useEnvironmentScope } from "~/state/session";
import { textDirection } from "~/textDirection";
import { VoiceWaveform } from "../chat/VoiceInputPill";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";

const EMPTY_MESSAGES: ReadonlyArray<VoiceCompanionMessage> = [];

function formatTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return "";
  return new Date(parsed).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function ThreadVoiceCompanionButton(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly latestRunId?: RunId | null | undefined;
  readonly latestStatus?: string | null | undefined;
}) {
  const gt = useGT();
  const canOperate = useEnvironmentScope(props.environmentId, AuthOrchestrationOperateScope);
  const snapshot = useSyncExternalStore(
    voiceCompanionController.subscribe,
    voiceCompanionController.getSnapshot,
  );
  const readAloud = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );

  if (!canOperate) return null;

  const ref = scopeThreadRef(props.environmentId, props.threadId);
  const key = scopedThreadKey(ref);
  const session = snapshot.sessions[key];
  const isOpenForThis = snapshot.open && snapshot.activeThreadKey === key;
  const isSpeakingThis =
    isVoiceCompanionPlaybackId(readAloud.id) &&
    (readAloud.status === "loading" || readAloud.status === "playing") &&
    snapshot.speakingThreadRef !== null &&
    scopedThreadKey(snapshot.speakingThreadRef) === key;
  const hasUnread = session?.unreadBriefing === true;
  const label = isSpeakingThis
    ? gt`Voice Companion is speaking. Click to open.`
    : gt`Voice Companion: hear update and ask about this chat`;

  return (
    <div className="relative flex shrink-0 items-center [-webkit-app-region:no-drag]">
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="icon-xs"
            variant={isOpenForThis || isSpeakingThis ? "secondary" : "ghost"}
            aria-label={label}
            aria-pressed={isOpenForThis}
            onClick={() =>
              voiceCompanionController.toggle(ref, props.threadTitle, {
                autoBrief: true,
                latestRunId: props.latestRunId ?? null,
                latestStatus: props.latestStatus ?? null,
              })
            }
          />
        }
        label={label}
      >
        <HeadphonesIcon className="size-3.5" />
      </SharedTooltipTrigger>
      {hasUnread || isSpeakingThis ? (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-0.5 -right-0.5 size-2 rounded-full bg-primary ring-2 ring-background"
        />
      ) : null}
    </div>
  );
}

export function ThreadVoiceCompanionSheet() {
  const gt = useGT();
  const snapshot = useSyncExternalStore(
    voiceCompanionController.subscribe,
    voiceCompanionController.getSnapshot,
  );
  const readAloud = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );

  const [level, setLevel] = useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);

  const activeRef = snapshot.activeThreadRef;
  const activeKey = snapshot.activeThreadKey;
  const session = activeKey ? snapshot.sessions[activeKey] : undefined;
  const messages = session?.messages ?? EMPTY_MESSAGES;
  const loading = session?.loading === true;
  const error = session?.error ?? null;
  const threadTitle = session?.threadTitle || snapshot.activeThreadTitle || gt`Current chat`;

  const companionAudioActive =
    isVoiceCompanionPlaybackId(readAloud.id) &&
    (readAloud.status === "loading" ||
      readAloud.status === "playing" ||
      readAloud.status === "paused");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to the external audio player loudness stream while companion audio plays.
  useEffect(
    () => (companionAudioActive ? readAloudController.subscribeLevel(setLevel) : undefined),
    [companionAudioActive],
  );

  const lastMessageId = messages.at(-1)?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the companion transcript container into view when a new message arrives.
  useEffect(() => {
    if (!snapshot.open || (lastMessageId === null && !loading)) return;
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [snapshot.open, lastMessageId, loading]);

  const paused = readAloud.status === "paused";

  return (
    <Sheet
      open={snapshot.open}
      onOpenChange={(open) => {
        if (!open) voiceCompanionController.close();
      }}
    >
      <SheetPopup side="right" variant="inset">
        <SheetHeader>
          <div className="flex items-start justify-between gap-2 pr-8">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <HeadphonesIcon aria-hidden className="size-4 shrink-0 text-primary" />
                <SheetTitle>{gt`Voice Companion`}</SheetTitle>
              </div>
              <SheetDescription>
                <span className="block truncate" dir={textDirection(threadTitle)}>
                  {threadTitle}
                </span>
              </SheetDescription>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <Button
              type="button"
              size="xs"
              variant={snapshot.autoSpeakReplies ? "secondary" : "outline"}
              onClick={() =>
                voiceCompanionController.setAutoSpeakReplies(!snapshot.autoSpeakReplies)
              }
            >
              {snapshot.autoSpeakReplies ? (
                <Volume2Icon className="size-3.5" />
              ) : (
                <VolumeXIcon className="size-3.5" />
              )}
              {snapshot.autoSpeakReplies ? gt`Talk back: On` : gt`Talk back: Off`}
            </Button>
            {activeRef ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={loading}
                onClick={() =>
                  void voiceCompanionController.requestBriefing(activeRef, threadTitle, {
                    speak: snapshot.autoSpeakReplies,
                  })
                }
              >
                <RefreshCwIcon className="size-3.5" />
                {gt`Fresh update`}
              </Button>
            ) : null}
            {activeRef && messages.length > 0 ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={loading}
                onClick={() => voiceCompanionController.clearSession(activeRef)}
              >
                <Trash2Icon className="size-3.5" />
                {gt`Clear`}
              </Button>
            ) : null}
          </div>
        </SheetHeader>

        {companionAudioActive ? (
          <div className="mx-6 mb-2 flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 px-3 py-2">
            <div className="flex min-w-0 items-center gap-2">
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={paused ? gt`Resume speaking` : gt`Pause speaking`}
                onClick={() =>
                  paused ? void readAloudController.resume() : readAloudController.pause()
                }
              >
                {paused ? (
                  <PlayIcon className="size-3.5 fill-current" />
                ) : (
                  <PauseIcon className="size-3.5 fill-current" />
                )}
              </Button>
              <span className="truncate text-xs font-medium text-foreground">
                {readAloud.status === "loading"
                  ? gt`Preparing voice…`
                  : paused
                    ? gt`Voice paused`
                    : gt`Speaking update…`}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="flex w-10 items-center">
                <VoiceWaveform level={paused ? 0 : level} />
              </div>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Stop speaking`}
                onClick={() => voiceCompanionController.stopSpeaking()}
              >
                <SquareIcon className="size-3 fill-current" />
              </Button>
            </div>
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-y-auto border-y border-border/60">
          <div className="flex flex-col gap-3 px-6 py-4">
            {messages.length === 0 && loading ? (
              <div className="flex items-center gap-2.5 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-3 text-sm text-muted-foreground">
                <Spinner className="size-4 shrink-0" />
                <span>{gt`Checking this chat for the latest update…`}</span>
              </div>
            ) : null}

            {messages.length === 0 && !loading && !error ? (
              <div className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border/70 bg-muted/20 p-4 text-sm text-muted-foreground">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <HeadphonesIcon aria-hidden className="size-4 text-primary" />
                  <span>{gt`Ask this AI about the chat`}</span>
                </div>
                <p className="text-xs leading-relaxed">
                  {gt`Get a spoken summary of what got done, what did not, or ask any follow-up question by voice or text without touching the main chat.`}
                </p>
              </div>
            ) : null}

            {messages.map((message) => {
              const isAssistant = message.role === "assistant";
              const time = formatTime(message.generatedAt);
              return (
                <div
                  key={message.id}
                  className={
                    isAssistant
                      ? "flex flex-col gap-1.5 rounded-xl border border-border/60 bg-muted/30 px-3.5 py-3"
                      : "ml-6 flex flex-col gap-1 rounded-xl bg-primary/10 px-3.5 py-2.5 text-foreground"
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                        {isAssistant ? gt`Companion` : gt`You`}
                      </span>
                      {message.autoBriefing ? (
                        <Badge variant="outline" size="sm">
                          {gt`Auto`}
                        </Badge>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-1">
                      {time ? (
                        <span className="text-2xs text-muted-foreground tabular-nums">{time}</span>
                      ) : null}
                      {isAssistant && activeRef ? (
                        <SharedTooltipTrigger
                          render={
                            <Button
                              type="button"
                              size="icon-xs"
                              variant="ghost"
                              aria-label={gt`Speak this reply again`}
                              onClick={() =>
                                void voiceCompanionController.replayMessage(
                                  activeRef,
                                  threadTitle,
                                  message.id,
                                )
                              }
                            />
                          }
                          label={gt`Speak again`}
                        >
                          <Volume2Icon className="size-3.5" />
                        </SharedTooltipTrigger>
                      ) : null}
                    </div>
                  </div>
                  <p
                    className="whitespace-pre-wrap text-sm leading-relaxed text-foreground"
                    dir={textDirection(message.text)}
                  >
                    {message.text}
                  </p>
                </div>
              );
            })}

            {messages.length > 0 && loading ? (
              <div className="flex items-center gap-2 rounded-xl border border-border/60 bg-muted/20 px-3.5 py-2.5 text-xs text-muted-foreground">
                <Spinner className="size-3.5 shrink-0" />
                <span>{gt`Checking the chat and preparing your answer…`}</span>
              </div>
            ) : null}

            {error ? (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-3 text-xs text-destructive"
              >
                <p>{error}</p>
                {activeRef ? (
                  <div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void voiceCompanionController.requestBriefing(activeRef, threadTitle, {
                          speak: snapshot.autoSpeakReplies,
                        })
                      }
                    >
                      {gt`Try again`}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            <div ref={endRef} />
          </div>
        </div>

        {snapshot.open && activeRef !== null && activeKey !== null ? (
          <VoiceCompanionComposer
            key={activeKey}
            environmentId={activeRef.environmentId}
            threadId={activeRef.threadId}
            ownerKey={`voice-companion:${activeKey}`}
            threadTitle={threadTitle}
            autoSpeakReplies={snapshot.autoSpeakReplies}
            loading={loading}
          />
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}

function VoiceCompanionComposer(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly ownerKey: string;
  readonly threadTitle: string;
  readonly autoSpeakReplies: boolean;
  readonly loading: boolean;
}) {
  const gt = useGT();
  const [draft, setDraft] = useState("");
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const ref = scopeThreadRef(props.environmentId, props.threadId);

  const speech = useTextFieldSpeech({
    environmentId: props.environmentId,
    ownerKey: props.ownerKey,
    label: gt`Voice Companion`,
    text: draft,
    textareaRef,
    onTextChange: setDraft,
    disabled: props.loading,
  });

  const handleSubmit = (rawText?: string) => {
    if (props.loading) return;
    const question = (rawText ?? draft).trim();
    if (!question) {
      void voiceCompanionController.requestBriefing(ref, props.threadTitle, {
        speak: props.autoSpeakReplies,
      });
      return;
    }
    setDraft("");
    void voiceCompanionController.askQuestion(ref, props.threadTitle, question);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      handleSubmit();
    }
  };

  const quickPrompts = [
    gt`What was done and what was not done?`,
    gt`Which files changed?`,
    gt`Any errors or blockers?`,
    gt`What should I do next?`,
  ];

  return (
    <div className="flex flex-col gap-2.5 p-4">
      {!props.loading ? (
        <div className="flex flex-wrap gap-1.5">
          {quickPrompts.map((prompt) => (
            <Button
              key={prompt}
              type="button"
              size="xs"
              variant="outline"
              onClick={() => handleSubmit(prompt)}
            >
              {prompt}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextFieldDictationCover speech={speech}>
            <Textarea
              ref={textareaRef}
              size="sm"
              rows={2}
              value={draft}
              disabled={props.loading}
              placeholder={gt`Ask anything about this chat, or use the mic…`}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
            />
          </TextFieldDictationCover>
        </div>
        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          <TextFieldSpeechControls speech={speech} disabled={props.loading} />
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="default"
                disabled={props.loading}
                aria-label={draft.trim() ? gt`Ask Voice Companion` : gt`Get latest update`}
                onClick={() => handleSubmit()}
              />
            }
            label={draft.trim() ? gt`Ask` : gt`Get latest update`}
          >
            <ArrowUpIcon className="size-4" />
          </SharedTooltipTrigger>
        </div>
      </div>
    </div>
  );
}
