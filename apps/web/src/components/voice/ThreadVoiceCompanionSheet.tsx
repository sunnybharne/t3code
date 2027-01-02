import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isVoiceCompanionPlaybackId,
  type VoiceCompanionMessage,
} from "@t3tools/client-runtime/voice-companion";
import {
  cancelSpeechSynthesisModelDownload,
  downloadSpeechSynthesisModel,
  getSpeechSynthesisModels,
  isSpeechModelBusyError,
  speechModelDownloadErrorDetail,
} from "@t3tools/client-runtime/voice-input";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  EMPTY_SPEECH_SYNTHESIS_CATALOG,
  READ_ALOUD_LABELS,
  READ_ALOUD_SPEEDS,
  type SpeechSynthesisCatalog,
  type SpeechSynthesisProvider,
} from "@t3tools/contracts/readAloud";
import { useNavigate } from "@tanstack/react-router";
import * as Option from "effect/Option";
import { useGT } from "gt-react";
import {
  ArrowUpIcon,
  AudioLinesIcon,
  DownloadIcon,
  HeadphonesIcon,
  PauseIcon,
  PlayIcon,
  RefreshCwIcon,
  SquareIcon,
  Trash2Icon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { getClientSettings, updateClientSettings, useClientSettings } from "~/hooks/useSettings";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { readAloudController } from "~/speech/readAloud";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import {
  TextFieldDictationCover,
  TextFieldSpeechControls,
  useTextFieldSpeech,
} from "~/speech/useTextFieldSpeech";
import {
  getPreferredLocalSpeech,
  setPreferredLocalSpeech,
  subscribePreferredLocalSpeech,
  voiceCompanionController,
} from "~/speech/voiceCompanion";
import { useEnvironments, usePrimaryEnvironmentId } from "~/state/environments";
import { useEnvironmentScope, usePreparedConnection } from "~/state/session";
import { textDirection } from "~/textDirection";
import { useThreadPopout } from "~/threadPopoutStore";
import { VoiceWaveform } from "../chat/VoiceInputPill";
import { useSpeechModelSizeFormatter } from "../settings/SpeechModelComparison";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Sheet, SheetDescription, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { Spinner } from "../ui/spinner";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";

const EMPTY_MESSAGES: ReadonlyArray<VoiceCompanionMessage> = [];
const KOKORO_MODEL_ID = "kokoro-82m";
const DEFAULT_VOICE_VALUE = "__default__";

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

export function ThreadVoiceCompanionSheet(props: {
  readonly popoutThreadRef?: ScopedThreadRef | undefined;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const speedFormat = new Intl.NumberFormat(useFormattingLocale());
  const formatSize = useSpeechModelSizeFormatter();
  const snapshot = useSyncExternalStore(
    voiceCompanionController.subscribe,
    voiceCompanionController.getSnapshot,
  );
  const readAloud = useSyncExternalStore(
    readAloudController.subscribe,
    readAloudController.getSnapshot,
  );
  const preferredLocalSpeech = useSyncExternalStore(
    subscribePreferredLocalSpeech,
    getPreferredLocalSpeech,
  );
  const readAloudSettings = useClientSettings((value) => value.readAloud);
  const { environments } = useEnvironments();
  const primaryEnvironmentId = usePrimaryEnvironmentId();

  const [levelSample, setLevelSample] = useState({ level: 0, seq: 0 });
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [catalogState, setCatalogState] = useState<{
    readonly key: string;
    readonly version: number;
    readonly catalog: SpeechSynthesisCatalog;
  }>({ key: "", version: -1, catalog: EMPTY_SPEECH_SYNTHESIS_CATALOG });
  const [upgradeBannerDismissed, setUpgradeBannerDismissed] = useState(false);
  const [kokoroRequesting, setKokoroRequesting] = useState(false);
  const [kokoroCancelling, setKokoroCancelling] = useState(false);
  const [kokoroError, setKokoroError] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  const activeRef = snapshot.activeThreadRef;
  const activeKey = snapshot.activeThreadKey;
  const popoutKey = props.popoutThreadRef ? scopedThreadKey(props.popoutThreadRef) : null;
  const activePopout = useThreadPopout(props.popoutThreadRef ? null : activeRef);
  const ownsActiveSession =
    activeKey !== null &&
    (popoutKey !== null ? activeKey === popoutKey : activePopout === undefined);
  const isOpen = snapshot.open && ownsActiveSession;

  const session = activeKey ? snapshot.sessions[activeKey] : undefined;
  const messages = session?.messages ?? EMPTY_MESSAGES;
  const loading = session?.loading === true;
  const error = session?.error ?? null;
  const speechError =
    readAloud.status === "error" && isVoiceCompanionPlaybackId(readAloud.id) && readAloud.error
      ? readAloud.error
      : null;
  const threadTitle = session?.threadTitle || snapshot.activeThreadTitle || gt`Current chat`;
  const lastAssistantMessage = messages.findLast((message) => message.role === "assistant") ?? null;

  const companionAudioActive =
    isVoiceCompanionPlaybackId(readAloud.id) &&
    (readAloud.status === "loading" ||
      readAloud.status === "playing" ||
      readAloud.status === "paused");

  const usingFallbackVoice =
    readAloudSettings.provider === "off" || readAloudSettings.provider === "system";
  const fallbackEnvironmentId =
    activeRef?.environmentId ??
    primaryEnvironmentId ??
    environments.find((entry) => entry.connection.phase === "connected")?.environmentId ??
    null;
  const catalogEnvironmentId = usingFallbackVoice
    ? fallbackEnvironmentId
    : readAloudSettings.environmentId;
  const catalogProvider: SpeechSynthesisProvider = usingFallbackVoice
    ? "local"
    : readAloudSettings.provider;
  const catalogPrepared = Option.getOrNull(usePreparedConnection(catalogEnvironmentId));
  const canManageLocalSpeech = useEnvironmentScope(catalogEnvironmentId, AuthSettingsWriteScope);
  const catalogKey = catalogPrepared ? `${catalogPrepared.environmentId}:${catalogProvider}` : "";
  const catalog =
    catalogState.key === catalogKey ? catalogState.catalog : EMPTY_SPEECH_SYNTHESIS_CATALOG;
  const localModels = usingFallbackVoice
    ? catalog.models.filter((entry) => entry.install !== undefined)
    : [];
  const installedLocalModel = usingFallbackVoice
    ? (localModels.find(
        (entry) => entry.id === KOKORO_MODEL_ID && entry.install?.state === "installed",
      ) ??
      localModels.find((entry) => entry.install?.state === "installed") ??
      null)
    : null;
  const kokoroModel = usingFallbackVoice
    ? (localModels.find((entry) => entry.id === KOKORO_MODEL_ID) ?? null)
    : null;
  const kokoroInstall = kokoroModel?.install ?? null;
  const kokoroDownloading =
    kokoroInstall?.state === "downloading" || kokoroInstall?.state === "verifying";

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Subscribes to the external audio player loudness stream while companion audio plays.
  useEffect(
    () =>
      isOpen && companionAudioActive
        ? readAloudController.subscribeLevel((nextLevel) =>
            setLevelSample((current) =>
              nextLevel === 0 && current.level === 0
                ? current
                : { level: nextLevel, seq: current.seq + 1 },
            ),
          )
        : undefined,
    [isOpen, companionAudioActive],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Fetches speech model metadata for the voice badge, inline voice selector, and local Kokoro upgrade banner.
  useEffect(() => {
    if ((!isOpen && !kokoroRequesting) || !catalogPrepared) return;
    const abort = new AbortController();
    void runEnvironmentSpeech(getSpeechSynthesisModels(catalogPrepared, catalogProvider), {
      signal: abort.signal,
    }).then(
      (result) => {
        if (abort.signal.aborted) return;
        setCatalogState({ key: catalogKey, version: catalogVersion, catalog: result });
        if (catalogProvider === "local") {
          const installed =
            result.models.find(
              (entry) => entry.id === KOKORO_MODEL_ID && entry.install?.state === "installed",
            ) ?? result.models.find((entry) => entry.install?.state === "installed");
          if (installed) {
            setPreferredLocalSpeech({
              environmentId: catalogPrepared.environmentId,
              model: installed.id,
              voice: "",
            });
          } else if (getPreferredLocalSpeech()?.environmentId === catalogPrepared.environmentId) {
            setPreferredLocalSpeech(null);
          }
        }
      },
      () => {
        if (!abort.signal.aborted) {
          setCatalogState({
            key: catalogKey,
            version: catalogVersion,
            catalog: EMPTY_SPEECH_SYNTHESIS_CATALOG,
          });
        }
      },
    );
    return () => abort.abort();
  }, [isOpen, kokoroRequesting, catalogPrepared, catalogProvider, catalogKey, catalogVersion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Polls download progress while Kokoro is downloading or verifying on the environment.
  useEffect(() => {
    if (
      !usingFallbackVoice ||
      !catalogPrepared ||
      (!kokoroDownloading && !kokoroRequesting) ||
      catalogState.version !== catalogVersion
    ) {
      return;
    }
    const timer = window.setTimeout(() => setCatalogVersion((value) => value + 1), 1_000);
    return () => window.clearTimeout(timer);
  }, [
    usingFallbackVoice,
    catalogPrepared,
    kokoroDownloading,
    kokoroRequesting,
    catalogState.version,
    catalogVersion,
  ]);

  const lastMessageId = messages.at(-1)?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Scrolls the companion transcript container into view when a new message or error arrives.
  useEffect(() => {
    if (!isOpen || (lastMessageId === null && !loading && !error && !speechError)) return;
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [isOpen, lastMessageId, loading, error, speechError]);

  const paused = readAloud.status === "paused";
  const selectedModelId = readAloudSettings.model || catalog.defaultModel;
  const activeModelEntry = !usingFallbackVoice
    ? catalog.models.find((entry) => entry.id === selectedModelId)
    : undefined;
  const activeVoices =
    !usingFallbackVoice && catalog.supportsVoiceSelection && activeModelEntry
      ? activeModelEntry.voices.map((voiceId) => ({
          id: voiceId,
          name: activeModelEntry.voiceNames?.[voiceId] ?? voiceId,
        }))
      : [];
  const selectedVoiceLabel = readAloudSettings.voice
    ? (activeVoices.find((entry) => entry.id === readAloudSettings.voice)?.name ??
      readAloudSettings.voice)
    : gt({ context: "default voice" })`Default`;

  const voiceSourceLabel =
    readAloudSettings.provider === "local"
      ? (activeModelEntry?.name ?? (readAloudSettings.model || gt`Local voice`))
      : readAloudSettings.provider === "off" && preferredLocalSpeech
        ? (catalog.models.find((entry) => entry.id === preferredLocalSpeech.model)?.name ??
          preferredLocalSpeech.model)
        : usingFallbackVoice
          ? gt`System voice`
          : READ_ALOUD_LABELS[readAloudSettings.provider];

  const openVoiceSettings = () => {
    voiceCompanionController.close();
    void navigate({ to: "/settings/voice" });
  };

  const switchToLocalModel = (
    environmentId: EnvironmentId,
    model: { readonly id: string; readonly name: string },
  ) => {
    setPreferredLocalSpeech({ environmentId, model: model.id, voice: "" });
    const current = getClientSettings().readAloud;
    void updateClientSettings({
      readAloud: {
        ...current,
        provider: "local",
        environmentId,
        model: model.id,
        voice: "",
      },
    });
    toastManager.add({
      type: "success",
      title: gt`Switched voice to ${{ name: model.name }}`,
      description: gt`Voice Companion and Read aloud now use ${{ name: model.name }} locally.`,
    });
  };

  const runKokoroAction = async (action: "download" | "cancel") => {
    if (!catalogPrepared || !canManageLocalSpeech) return;
    if (action === "download") setKokoroRequesting(true);
    else setKokoroCancelling(true);
    setKokoroError("");
    try {
      const result = await runEnvironmentSpeech(
        action === "download"
          ? downloadSpeechSynthesisModel(catalogPrepared, KOKORO_MODEL_ID)
          : cancelSpeechSynthesisModelDownload(catalogPrepared, KOKORO_MODEL_ID),
      );
      const installedEntry = result.models.find(
        (entry) => entry.id === KOKORO_MODEL_ID && entry.install?.state === "installed",
      );
      if (action === "download" && installedEntry) {
        setPreferredLocalSpeech({
          environmentId: catalogPrepared.environmentId,
          model: KOKORO_MODEL_ID,
          voice: "",
        });
        const current = getClientSettings().readAloud;
        void updateClientSettings({
          readAloud: {
            ...current,
            provider: "local",
            environmentId: catalogPrepared.environmentId,
            model: KOKORO_MODEL_ID,
            voice: "",
          },
        });
        toastManager.add({
          type: "success",
          title: gt`Kokoro neural voice installed`,
          description: gt`Voice Companion and Read aloud now use Kokoro locally.`,
        });
      }
    } catch (cause) {
      setKokoroError(
        isSpeechModelBusyError(cause)
          ? gt`Only one model can be downloaded or changed at a time. Wait for the current one to finish, then try again.`
          : action === "download"
            ? (speechModelDownloadErrorDetail(cause) ??
              gt`Could not download Kokoro. Check the environment connection and disk space.`)
            : gt`Could not cancel the download. Try again.`,
      );
    }
    if (action === "download") setKokoroRequesting(false);
    else setKokoroCancelling(false);
    setCatalogVersion((value) => value + 1);
  };

  const kokoroProgress =
    kokoroInstall?.downloaded === undefined || kokoroInstall.size === 0
      ? 0
      : Math.min(100, (kokoroInstall.downloaded / kokoroInstall.size) * 100);
  const showInstalledUpgradeBanner =
    usingFallbackVoice &&
    catalogPrepared !== null &&
    installedLocalModel !== null &&
    !upgradeBannerDismissed;
  const showDownloadUpgradeBanner =
    usingFallbackVoice &&
    catalogPrepared !== null &&
    installedLocalModel === null &&
    kokoroInstall !== null &&
    canManageLocalSpeech &&
    (!upgradeBannerDismissed || kokoroDownloading || kokoroRequesting);

  const handleSpeedChange = (value: string | null) => {
    if (!value) return;
    const speed = Number(value);
    void updateClientSettings({ readAloud: { ...getClientSettings().readAloud, speed } });
    void readAloudController.setSpeed(speed);
  };

  return (
    <Sheet
      open={isOpen}
      onOpenChange={(open, eventDetails) => {
        if (open) return;
        // Base UI's dismiss handler fires on held Esc repeats after a nested popup closes.
        if (eventDetails.reason === "escape-key" && eventDetails.event.repeat) {
          return eventDetails.cancel();
        }
        voiceCompanionController.close();
      }}
    >
      <SheetPopup
        side="right"
        variant="inset"
        layer="navigation"
        showCloseButton={false}
        keepMounted
        className="mt-(--workspace-topbar-height) h-[calc(100%-var(--workspace-topbar-height))] max-h-[calc(100%-var(--workspace-topbar-height))] wco:mt-(--workspace-topbar-height) wco:h-[calc(100%-var(--workspace-topbar-height))] wco:max-h-[calc(100%-var(--workspace-topbar-height))]"
      >
        <SheetHeader>
          <div className="flex items-start justify-between gap-2">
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
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Close`}
              onClick={() => voiceCompanionController.close()}
            >
              <XIcon className="size-4" />
            </Button>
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
                onClick={() => {
                  voiceCompanionController.stopSpeaking();
                  void voiceCompanionController.requestBriefing(activeRef, threadTitle, {
                    forceRefresh: true,
                  });
                }}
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
            <SharedTooltipTrigger
              render={
                <Button type="button" size="xs" variant="ghost" onClick={openVoiceSettings} />
              }
              label={gt`Open voice settings`}
            >
              <AudioLinesIcon className="size-3.5" />
              <span className="max-w-28 truncate">{voiceSourceLabel}</span>
            </SharedTooltipTrigger>
            {activeVoices.length > 0 ? (
              <div className="max-w-32">
                <Select
                  value={readAloudSettings.voice || DEFAULT_VOICE_VALUE}
                  onValueChange={(value) => {
                    if (!value) return;
                    const voice = value === DEFAULT_VOICE_VALUE ? "" : value;
                    void updateClientSettings({
                      readAloud: { ...getClientSettings().readAloud, voice },
                    });
                  }}
                >
                  <SelectTrigger size="compact" variant="ghost" aria-label={gt`Voice`}>
                    <SelectValue>{selectedVoiceLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup align="end">
                    <SelectItem value={DEFAULT_VOICE_VALUE}>
                      {gt({ context: "default voice" })`Default`}
                    </SelectItem>
                    {activeVoices.map((voice) => (
                      <SelectItem key={voice.id} value={voice.id}>
                        {voice.name}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}
            <div>
              <Select value={String(readAloudSettings.speed)} onValueChange={handleSpeedChange}>
                <SelectTrigger size="compact" variant="ghost" aria-label={gt`Read-aloud speed`}>
                  <SelectValue>{speedFormat.format(readAloudSettings.speed)}×</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end">
                  {READ_ALOUD_SPEEDS.map((speed) => (
                    <SelectItem key={speed} value={String(speed)}>
                      {speedFormat.format(speed)}×
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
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
            <div className="flex shrink-0 items-center gap-1.5">
              <div className="flex w-10 items-center">
                <VoiceWaveform
                  level={paused ? 0 : levelSample.level}
                  sampleKey={paused ? 0 : levelSample.seq}
                />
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

        {showInstalledUpgradeBanner && installedLocalModel && catalogPrepared ? (
          <div className="mx-6 mb-2 flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2">
            <div className="min-w-0 flex-1 text-xs">
              <span className="font-medium text-foreground">{gt`Better voice ready:`}</span>{" "}
              <span className="text-muted-foreground">
                {gt`Switch to ${{ name: installedLocalModel.name }}`}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button
                type="button"
                size="xs"
                variant="secondary"
                onClick={() =>
                  switchToLocalModel(catalogPrepared.environmentId, installedLocalModel)
                }
              >
                {gt`Switch to ${{ name: installedLocalModel.name }}`}
              </Button>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Dismiss voice suggestion`}
                onClick={() => setUpgradeBannerDismissed(true)}
              >
                <XIcon className="size-3.5" />
              </Button>
            </div>
          </div>
        ) : null}

        {showDownloadUpgradeBanner && kokoroInstall ? (
          <div className="mx-6 mb-2 flex flex-col gap-2 rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <AudioLinesIcon aria-hidden className="size-3.5 shrink-0 text-primary" />
                  <span>{gt`Better voice available`}</span>
                </div>
                <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">
                  {gt`Install Kokoro neural voice (~${{ size: formatSize(kokoroInstall.size) }}, runs locally) instead of the robotic system voice.`}
                </p>
              </div>
              {!kokoroDownloading && !kokoroRequesting ? (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Dismiss voice suggestion`}
                  onClick={() => setUpgradeBannerDismissed(true)}
                >
                  <XIcon className="size-3.5" />
                </Button>
              ) : null}
            </div>
            {kokoroDownloading ? (
              <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                  <div
                    role="progressbar"
                    aria-label={gt`Kokoro download progress`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(kokoroProgress)}
                    className="h-1.5 overflow-hidden rounded-full bg-muted forced-colors:border"
                  >
                    <div
                      className="h-full bg-primary transition-[width] duration-200 forced-colors:bg-[Highlight]"
                      style={{ width: `${kokoroProgress}%` }}
                    />
                  </div>
                  <p className="mt-1 text-2xs text-muted-foreground tabular-nums">
                    {kokoroInstall.state === "verifying"
                      ? gt`Verifying download…`
                      : gt`${{ percent: Math.round(kokoroProgress) }}% downloaded`}
                  </p>
                </div>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={kokoroCancelling}
                  onClick={() => void runKokoroAction("cancel")}
                >
                  {gt`Cancel`}
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  disabled={kokoroRequesting}
                  onClick={() => void runKokoroAction("download")}
                >
                  <DownloadIcon className="size-3.5" />
                  {kokoroRequesting ? gt`Starting…` : gt`Install Kokoro`}
                </Button>
                <Button type="button" size="xs" variant="ghost" onClick={openVoiceSettings}>
                  {gt`All voices`}
                </Button>
              </div>
            )}
            {kokoroError ? (
              <p role="alert" className="text-xs text-destructive">
                {kokoroError}
              </p>
            ) : null}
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
                      onClick={() => void voiceCompanionController.retry(activeRef, threadTitle)}
                    >
                      {gt`Try again`}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {speechError ? (
              <div
                role="alert"
                className="flex flex-col gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-3 text-xs text-destructive"
              >
                <p>{speechError}</p>
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeRef && lastAssistantMessage ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() =>
                        void voiceCompanionController.replayMessage(
                          activeRef,
                          threadTitle,
                          lastAssistantMessage.id,
                        )
                      }
                    >
                      {gt`Retry`}
                    </Button>
                  ) : null}
                  <Button type="button" size="xs" variant="outline" onClick={openVoiceSettings}>
                    {gt`Voice settings`}
                  </Button>
                </div>
              </div>
            ) : null}

            <div ref={endRef} />
          </div>
        </div>

        {ownsActiveSession && activeRef !== null && activeKey !== null ? (
          <VoiceCompanionComposer
            key={activeKey}
            environmentId={activeRef.environmentId}
            threadId={activeRef.threadId}
            ownerKey={`voice-companion:${activeKey}`}
            threadTitle={threadTitle}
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
  });

  const submitQuestion = (rawText: string) => {
    if (props.loading) return;
    voiceCompanionController.stopSpeaking();
    const question = rawText.trim();
    if (!question) {
      void voiceCompanionController.requestBriefing(ref, props.threadTitle, {
        forceRefresh: true,
      });
      return;
    }
    setDraft("");
    void voiceCompanionController.askQuestion(ref, props.threadTitle, question);
  };

  const handleSubmit = (rawText?: string) => {
    if (props.loading || speech.preparing) return;
    if (rawText !== undefined) {
      if (speech.blocksSubmission) speech.cancel();
      submitQuestion(rawText);
      return;
    }
    if (speech.blocksSubmission) {
      speech.submitAfterDictation((transcribedText) => {
        submitQuestion(transcribedText);
      });
      return;
    }
    submitQuestion(draft);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (!event.repeat) handleSubmit();
    }
  };

  const quickPrompts = [
    gt`What was done and what was not done?`,
    gt`Which files changed?`,
    gt`Any errors or blockers?`,
    gt`What should I do next?`,
  ];

  const inputDisabled = props.loading && speech.state.phase === "idle";
  const hasQuestionPending = draft.trim().length > 0 || speech.blocksSubmission;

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
              disabled={inputDisabled}
              readOnly={speech.freezesEditor}
              placeholder={gt`Ask anything about this chat, or use the mic…`}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={handleKeyDown}
            />
          </TextFieldDictationCover>
        </div>
        <div className="flex shrink-0 items-center gap-1 pb-0.5">
          <TextFieldSpeechControls speech={speech} disabled={inputDisabled} />
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-sm"
                variant="default"
                disabled={props.loading || speech.preparing}
                aria-label={hasQuestionPending ? gt`Ask Voice Companion` : gt`Get latest update`}
                onClick={() => handleSubmit()}
              />
            }
            label={hasQuestionPending ? gt`Ask` : gt`Get latest update`}
          >
            <ArrowUpIcon className="size-4" />
          </SharedTooltipTrigger>
        </div>
      </div>
    </div>
  );
}
