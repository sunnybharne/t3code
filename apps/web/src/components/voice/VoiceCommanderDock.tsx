import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  ANTIGRAVITY_VOICE_HUB_PARTITION,
  type AntigravityVoiceHubState,
} from "@t3tools/contracts/antigravityVoiceHub";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages } from "gt-react";
import {
  AudioLinesIcon,
  ExternalLinkIcon,
  PanelRightCloseIcon,
  RefreshCwIcon,
  RotateCwIcon,
  SquareIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useResizeDrag } from "~/hooks/useResizeDrag";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn, isMacPlatform } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";
import { useVoiceCommanderStore } from "~/voiceCommanderStore";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import {
  VOICE_COMMANDER_MIN_WIDTH,
  clampVoiceCommanderWidth,
  isVoiceCommanderToggleShortcut,
  resolveVoiceCommanderEmbedMode,
  resolveVoiceCommanderMaxWidth,
} from "./VoiceCommanderDock.logic";

type VoiceHubWebviewElement = HTMLElement & {
  reload?: () => void;
};

const IDLE_HUB_STATUS_ATOM = Atom.make(AsyncResult.initial<AntigravityVoiceHubState, never>()).pipe(
  Atom.withLabel("voice-commander:hub-status:idle"),
);

const STOPPED_HUB_STATE: AntigravityVoiceHubState = {
  status: "stopped",
  url: null,
  port: null,
  cwd: null,
  pid: null,
  error: null,
};

export function VoiceCommanderDock() {
  const gt = useGT();
  const m = useMessages();
  const open = useVoiceCommanderStore((state) => state.open);
  const storedWidth = useVoiceCommanderStore((state) => state.width);
  const setOpen = useVoiceCommanderStore((state) => state.setOpen);
  const toggle = useVoiceCommanderStore((state) => state.toggle);
  const setWidth = useVoiceCommanderStore((state) => state.setWidth);
  const resetWidth = useVoiceCommanderStore((state) => state.resetWidth);

  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const statusQuery = useAtomValue(
    environmentId !== null
      ? serverEnvironment.antigravityVoiceHubStatus({ environmentId, input: {} })
      : IDLE_HUB_STATUS_ATOM,
  );
  const startVoiceHub = useAtomCommand(serverEnvironment.startAntigravityVoiceHub, {
    reportFailure: false,
  });
  const stopVoiceHub = useAtomCommand(serverEnvironment.stopAntigravityVoiceHub, {
    reportFailure: false,
  });

  const [override, setOverride] = useState<{
    readonly state: AntigravityVoiceHubState;
    readonly baseServerState: AntigravityVoiceHubState | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [liveWidth, setLiveWidth] = useState<number | null>(null);
  const manuallyStoppedRef = useRef(false);
  const autoStartAttemptedRef = useRef(false);
  const webviewRef = useRef<VoiceHubWebviewElement | null>(null);

  const serverState = statusQuery._tag === "Success" ? statusQuery.value : null;
  // Clear a local optimistic/command override once the server query delivers a fresher snapshot.
  const activeOverride =
    override !== null && override.baseServerState === serverState ? override.state : null;
  const hubState = activeOverride ?? serverState ?? STOPPED_HUB_STATE;
  const effectiveStatus = busy ? "starting" : hubState.status;
  const effectiveWidth = clampVoiceCommanderWidth(
    liveWidth ?? storedWidth,
    typeof window !== "undefined" ? window.innerWidth : undefined,
  );

  const startHub = useStableCallback(async (forceRestart: boolean) => {
    if (environmentId === null || !canOperate) return;
    manuallyStoppedRef.current = false;
    setBusy(true);
    const snapshotBefore = serverState;
    setOverride({
      baseServerState: snapshotBefore,
      state: {
        status: "starting",
        url: forceRestart ? null : hubState.url,
        port: hubState.port,
        cwd: hubState.cwd,
        pid: hubState.pid,
        error: null,
      },
    });
    const result = await startVoiceHub({
      environmentId,
      input: forceRestart ? { forceRestart: true } : {},
    });
    setBusy(false);
    if (result._tag === "Success") {
      setOverride({ baseServerState: snapshotBefore, state: result.value });
      return;
    }
    if (result._tag === "Failure") {
      setOverride({
        baseServerState: snapshotBefore,
        state: {
          status: "error",
          url: null,
          port: null,
          cwd: hubState.cwd,
          pid: null,
          error:
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
            gt`Failed to start Antigravity Voice Hub.`,
        },
      });
    }
  });

  const stopHub = useStableCallback(async () => {
    if (environmentId === null || !canOperate) return;
    manuallyStoppedRef.current = true;
    autoStartAttemptedRef.current = false;
    setBusy(true);
    const snapshotBefore = serverState;
    const result = await stopVoiceHub({
      environmentId,
      input: {},
    });
    setBusy(false);
    if (result._tag === "Success") {
      setOverride({ baseServerState: snapshotBefore, state: result.value });
    } else if (result._tag === "Failure") {
      setOverride({
        baseServerState: snapshotBefore,
        state: {
          ...hubState,
          status: "error",
          error:
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
            gt`Failed to stop Antigravity Voice Hub.`,
        },
      });
    }
  });

  const handleToggle = useStableCallback(() => {
    toggle();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Global keyboard shortcut toggles the right-hand Voice Commander dock.
  useEffect(() => {
    const isMac = isMacPlatform(navigator.platform);
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.repeat) return;
      if (!isVoiceCommanderToggleShortcut(event, isMac)) return;
      event.preventDefault();
      event.stopPropagation();
      handleToggle();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [handleToggle]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Auto-start the local Antigravity Voice Hub when the dock opens from any trigger.
  useEffect(() => {
    if (!open) {
      manuallyStoppedRef.current = false;
      autoStartAttemptedRef.current = false;
      return;
    }
    if (
      environmentId === null ||
      !canOperate ||
      busy ||
      manuallyStoppedRef.current ||
      autoStartAttemptedRef.current ||
      hubState.status === "running" ||
      hubState.status === "starting"
    ) {
      return;
    }
    autoStartAttemptedRef.current = true;
    void startHub(false);
  }, [open, environmentId, canOperate, busy, hubState.status, startHub]);

  const resizeDrag = useResizeDrag<HTMLButtonElement>(() => ({
    width: effectiveWidth,
    edge: "left",
    bounds: {
      min: VOICE_COMMANDER_MIN_WIDTH,
      max: resolveVoiceCommanderMaxWidth(window.innerWidth),
    },
    resize: (nextWidth) => {
      setLiveWidth(nextWidth);
      return nextWidth;
    },
    finish: (finalWidth) => {
      setLiveWidth(null);
      setWidth(finalWidth);
    },
    cleanup: (committed) => {
      if (!committed) setLiveWidth(null);
    },
  }));

  const embedMode = resolveVoiceCommanderEmbedMode({
    isElectron,
    pageHostname: typeof window !== "undefined" ? window.location.hostname : "",
    hubUrl: hubState.url,
  });
  const isLive = hubState.status === "running" && embedMode !== "none";
  // Keep the guest mounted when collapsed while live so active Gemini Live voice calls stay connected.
  const keepSurfaceMounted = isLive && (embedMode === "webview" || embedMode === "iframe");
  const shouldRenderAside = open || keepSurfaceMounted;
  const shortcutHint = isMacPlatform(navigator.platform) ? "⌥⌘V" : "Ctrl+Alt+V";

  const reloadSurface = () => {
    if (embedMode === "webview" && webviewRef.current?.reload) {
      webviewRef.current.reload();
      return;
    }
    setReloadNonce((current) => current + 1);
  };

  return (
    <>
      {!open ? (
        <div className="fixed right-0 top-1/2 z-40 -translate-y-1/2 [-webkit-app-region:no-drag]">
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                onClick={handleToggle}
                aria-label={gt`Open Voice Commander (${{ shortcut: shortcutHint }})`}
                data-voice-commander-tab=""
                className="flex flex-col items-center gap-1.5 rounded-l-xl border border-r-0 border-border/80 bg-popover/92 px-1.5 py-2.5 text-muted-foreground shadow-md backdrop-blur-xl transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="relative flex items-center justify-center">
                  <AudioLinesIcon className="size-4" aria-hidden />
                  {isLive ? (
                    <span
                      className="absolute -top-1 -right-1 size-2 rounded-full bg-success ring-2 ring-popover"
                      aria-hidden
                    />
                  ) : null}
                </span>
                <span className="text-3xs font-medium tracking-wide [writing-mode:vertical-rl]">
                  <T>Voice</T>
                </span>
              </button>
            }
            label={
              isLive
                ? gt`Voice Commander is live (${{ shortcut: shortcutHint }})`
                : gt`Open Voice Commander (${{ shortcut: shortcutHint }})`
            }
            side="left"
          />
        </div>
      ) : null}

      {shouldRenderAside ? (
        <aside
          aria-label={gt`Voice Commander`}
          aria-hidden={open ? undefined : true}
          data-voice-commander-dock={open ? "open" : "minimized"}
          className={cn(
            "relative flex h-dvh shrink-0 flex-col bg-background",
            open ? "border-l border-border" : "pointer-events-none w-0 overflow-hidden border-l-0",
          )}
          style={open ? { width: `${effectiveWidth}px` } : undefined}
        >
          {open ? (
            <button
              ref={resizeDrag.ref}
              type="button"
              tabIndex={-1}
              aria-label={gt`Resize Voice Commander`}
              onPointerDown={resizeDrag.onPointerDown}
              onPointerMove={resizeDrag.onPointerMove}
              onPointerUp={resizeDrag.onPointerUp}
              onPointerCancel={resizeDrag.onPointerCancel}
              onLostPointerCapture={resizeDrag.onLostPointerCapture}
              onDoubleClick={() => {
                setLiveWidth(null);
                resetWidth();
              }}
              className="absolute inset-y-0 -left-1 z-30 w-2 cursor-col-resize bg-transparent transition-colors hover:bg-primary/25"
            />
          ) : null}

          <header className="drag-region flex h-[var(--workspace-topbar-height)] min-h-[var(--workspace-topbar-height)] shrink-0 items-center justify-between gap-2 border-b border-border/70 px-3 wco:pr-(--workspace-native-controls-inset)">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  effectiveStatus === "running"
                    ? "bg-success"
                    : effectiveStatus === "starting"
                      ? "bg-warning"
                      : effectiveStatus === "error"
                        ? "bg-destructive"
                        : "bg-muted-foreground/40",
                )}
                aria-hidden
              />
              <AudioLinesIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate text-xs font-medium text-foreground select-none">
                <T>Voice Commander</T>
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">
              {isLive ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Reload Voice Commander view`}
                      onClick={reloadSurface}
                    >
                      <RotateCwIcon />
                    </Button>
                  }
                  label={gt`Reload view`}
                  side="bottom"
                />
              ) : null}

              {canOperate ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Restart Antigravity Voice Hub`}
                      disabled={busy || environmentId === null}
                      onClick={() => void startHub(true)}
                    >
                      <RefreshCwIcon />
                    </Button>
                  }
                  label={gt`Restart Antigravity Hub`}
                  side="bottom"
                />
              ) : null}

              {hubState.url ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-muted"
                      aria-label={gt`Open Antigravity Voice Hub in browser`}
                      onClick={() => {
                        if (hubState.url) void ensureLocalApi().shell.openExternal(hubState.url);
                      }}
                    >
                      <ExternalLinkIcon />
                    </Button>
                  }
                  label={gt`Open in browser`}
                  side="bottom"
                />
              ) : null}

              {isLive && canOperate ? (
                <SharedTooltipTrigger
                  render={
                    <Button
                      size="icon-xs"
                      variant="ghost-destructive"
                      aria-label={gt`Stop Antigravity Voice Hub`}
                      disabled={busy}
                      onClick={() => void stopHub()}
                    >
                      <SquareIcon />
                    </Button>
                  }
                  label={gt`Stop hub`}
                  side="bottom"
                />
              ) : null}

              <SharedTooltipTrigger
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={gt`Collapse Voice Commander (${{ shortcut: shortcutHint }})`}
                    onClick={() => setOpen(false)}
                  >
                    <PanelRightCloseIcon />
                  </Button>
                }
                label={
                  isLive
                    ? gt`Minimize (keeps voice active · ${{ shortcut: shortcutHint }})`
                    : gt`Collapse (${{ shortcut: shortcutHint }})`
                }
                side="bottom"
              />
            </div>
          </header>

          <div className="relative flex min-h-0 flex-1 flex-col bg-background">
            {keepSurfaceMounted && hubState.url ? (
              embedMode === "webview" ? (
                <webview
                  key={reloadNonce}
                  ref={(node: VoiceHubWebviewElement | null) => {
                    webviewRef.current = node;
                  }}
                  src={hubState.url}
                  partition={ANTIGRAVITY_VOICE_HUB_PARTITION}
                  className="h-full w-full flex-1 border-0"
                />
              ) : (
                // oxlint-disable-next-line react/iframe-missing-sandbox -- Antigravity Voice Hub is a localhost-only app requiring scripts, storage, and microphone access.
                <iframe
                  key={reloadNonce}
                  src={hubState.url}
                  title={gt`Antigravity Voice Commander`}
                  allow="microphone; autoplay; clipboard-read; clipboard-write"
                  className="h-full w-full flex-1 border-0"
                />
              )
            ) : effectiveStatus === "starting" ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <Spinner />
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">
                    <T>Starting Antigravity Voice Hub…</T>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    <T>Connecting to your local Antigravity account and S Code MCP.</T>
                  </p>
                </div>
              </div>
            ) : embedMode === "remote-blocked" && hubState.url ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <p className="text-sm font-medium text-foreground">
                  <T>Antigravity Voice Hub runs on localhost only</T>
                </p>
                <p className="max-w-xs text-xs text-muted-foreground">
                  <T>
                    Open Sunny Code on the desktop app or forward the local port over SSH to embed
                    live voice mode here.
                  </T>
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (hubState.url) void ensureLocalApi().shell.openExternal(hubState.url);
                  }}
                >
                  <T>Open Hub URL</T>
                </Button>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                <AudioLinesIcon className="size-8 text-muted-foreground/70" aria-hidden />
                <div className="flex flex-col gap-1">
                  <p className="text-sm font-medium text-foreground">
                    {effectiveStatus === "error" ? (
                      <T>Could not start Antigravity Voice Hub</T>
                    ) : (
                      <T>Antigravity Voice Commander</T>
                    )}
                  </p>
                  <p className="max-w-xs text-xs text-muted-foreground">
                    {hubState.error ? (
                      hubState.error
                    ) : (
                      <T>
                        Talk bi-directionally with Antigravity to manage your projects, agents, and
                        chats using your existing account.
                      </T>
                    )}
                  </p>
                </div>
                <Button
                  size="sm"
                  disabled={busy || environmentId === null || !canOperate}
                  onClick={() => void startHub(false)}
                >
                  {effectiveStatus === "error" ? <T>Retry</T> : <T>Start Voice Hub</T>}
                </Button>
              </div>
            )}
          </div>
        </aside>
      ) : null}
    </>
  );
}
