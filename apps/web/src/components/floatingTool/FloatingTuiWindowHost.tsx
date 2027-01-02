import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AuthTerminalOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import * as Schema from "effect/Schema";
import { T, useGT, Var } from "gt-react";
import {
  GitBranchIcon,
  Maximize2Icon,
  Minimize2Icon,
  MinusIcon,
  RotateCwIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";

import { TYPOGRAPHY_ADVANCED_STORAGE_KEY } from "../../appearanceFonts";
import {
  bringFloatingToolToFront,
  closeFloatingTool,
  FLOATING_TOOL_THREAD_ID,
  type FloatingToolFrame,
  type FloatingToolKind,
  type FloatingToolWindowState,
  minimizeFloatingTool,
  restartFloatingTool,
  setFloatingToolFrame,
  switchFloatingToolFolder,
  toggleMaximizeFloatingTool,
  useFloatingToolWindowStore,
} from "../../floatingToolWindowStore";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useViewportSize } from "../../hooks/useViewportSize";
import { isElementOfAnyWindow, useOwnerWindow } from "../../lib/ownerWindow";
import { isPressMove } from "../../lib/pressPointer";
import { focusTerminal } from "../../lib/terminalFocus";
import { cn } from "../../lib/utils";
import { primaryServerKeybindingsAtom, serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { terminalEnvironment } from "../../state/terminal";
import { useKnownTerminalSessions } from "../../state/terminalSessions";
import { useAtomCommand } from "../../state/use-atom-command";
import { useStatusBarActiveTarget } from "../statusBar/AppBottomStatusBarContext";
import { TerminalViewport } from "../ThreadTerminalDrawer";
import { usePortalContainer } from "../ui/portal-container";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const FLOATING_TOOL_KINDS: readonly FloatingToolKind[] = ["lazygit", "nvim"];
const EMPTY_TOOL_ARGS: readonly string[] = [];

const BASE_Z_INDEX = 70;
const STATUS_BAR_HEIGHT = 36;
const VIEWPORT_MARGIN = 8;
const MAXIMIZED_MARGIN = 16;
const MIN_WINDOW_WIDTH = 520;
const MIN_WINDOW_HEIGHT = 340;
const MAX_DEFAULT_WIDTH = 1220;
const MAX_DEFAULT_HEIGHT = 780;
const SECOND_WINDOW_OFFSET = 24;

type ResizeDirection = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

interface ViewportBounds {
  readonly width: number;
  readonly height: number;
}

interface FloatingWindowGesture {
  readonly kind: "drag" | ResizeDirection;
  readonly pointerId: number;
  readonly pointerType: string;
  readonly startX: number;
  readonly startY: number;
  readonly startFrame: FloatingToolFrame;
}

interface FloatingToolExitFailure {
  readonly terminalId: string;
  readonly exitCode: number | null;
  readonly exitSignal: number | null;
}

const RESIZE_HANDLES: ReadonlyArray<{
  readonly direction: ResizeDirection;
  readonly className: string;
}> = [
  { direction: "n", className: "inset-x-2.5 top-0 h-1 cursor-ns-resize" },
  { direction: "s", className: "inset-x-2.5 bottom-0 h-1.5 cursor-ns-resize" },
  { direction: "w", className: "inset-y-2.5 left-0 w-1.5 cursor-ew-resize" },
  { direction: "e", className: "inset-y-2.5 right-0 w-1.5 cursor-ew-resize" },
  { direction: "nw", className: "top-0 left-0 size-2.5 cursor-nwse-resize" },
  { direction: "ne", className: "top-0 right-0 size-2.5 cursor-nesw-resize" },
  { direction: "sw", className: "bottom-0 left-0 size-2.5 cursor-nesw-resize" },
  { direction: "se", className: "right-0 bottom-0 size-2.5 cursor-nwse-resize" },
];

const HEADER_ICON_BUTTON_CLASS =
  "inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

function getToolDisplayName(tool: FloatingToolKind): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Proper product names shown verbatim in all locales.
  return tool === "lazygit" ? "Lazygit" : "Neovim";
}

function formatShortFolderPath(cwd: string): string {
  const trimmed = cwd.replace(/[/\\]+$/u, "");
  if (trimmed.length === 0) return cwd;
  const segments = trimmed.split(/[/\\]+/u).filter((segment) => segment.length > 0);
  if (segments.length === 0) return cwd;
  if (segments.length === 1) return segments[0]!.normalize("NFC");
  return `${segments.at(-2)!.normalize("NFC")}/${segments.at(-1)!.normalize("NFC")}`;
}

function clampFloatingFrame(frame: FloatingToolFrame, viewport: ViewportBounds): FloatingToolFrame {
  const maxWidth = Math.max(240, viewport.width - VIEWPORT_MARGIN * 2);
  const maxHeight = Math.max(200, viewport.height - STATUS_BAR_HEIGHT - VIEWPORT_MARGIN * 2);
  const minWidth = Math.min(MIN_WINDOW_WIDTH, maxWidth);
  const minHeight = Math.min(MIN_WINDOW_HEIGHT, maxHeight);
  const width = Math.min(Math.max(Math.round(frame.width), minWidth), maxWidth);
  const height = Math.min(Math.max(Math.round(frame.height), minHeight), maxHeight);
  const maxX = Math.max(VIEWPORT_MARGIN, viewport.width - width - VIEWPORT_MARGIN);
  const maxY = Math.max(
    VIEWPORT_MARGIN,
    viewport.height - STATUS_BAR_HEIGHT - height - VIEWPORT_MARGIN,
  );
  return {
    x: Math.min(Math.max(Math.round(frame.x), VIEWPORT_MARGIN), maxX),
    y: Math.min(Math.max(Math.round(frame.y), VIEWPORT_MARGIN), maxY),
    width,
    height,
  };
}

function computeCenteredFrame(viewport: ViewportBounds, offset: number): FloatingToolFrame {
  const availableHeight = Math.max(200, viewport.height - STATUS_BAR_HEIGHT);
  const width = Math.min(MAX_DEFAULT_WIDTH, Math.round(viewport.width * 0.9));
  const height = Math.min(MAX_DEFAULT_HEIGHT, Math.round(availableHeight * 0.86));
  const x = Math.round((viewport.width - width) / 2) + offset;
  const y = Math.round((availableHeight - height) / 2) + offset;
  return clampFloatingFrame({ x, y, width, height }, viewport);
}

function computeMaximizedFrame(viewport: ViewportBounds): FloatingToolFrame {
  return {
    x: MAXIMIZED_MARGIN,
    y: MAXIMIZED_MARGIN,
    width: Math.max(240, viewport.width - MAXIMIZED_MARGIN * 2),
    height: Math.max(200, viewport.height - STATUS_BAR_HEIGHT - MAXIMIZED_MARGIN * 2),
  };
}

function computeResizedFrame(
  start: FloatingToolFrame,
  direction: ResizeDirection,
  dx: number,
  dy: number,
  viewport: ViewportBounds,
): FloatingToolFrame {
  const minLeft = VIEWPORT_MARGIN;
  const minTop = VIEWPORT_MARGIN;
  const maxRight = Math.max(minLeft + 240, viewport.width - VIEWPORT_MARGIN);
  const maxBottom = Math.max(minTop + 200, viewport.height - STATUS_BAR_HEIGHT - VIEWPORT_MARGIN);
  const minWidth = Math.min(MIN_WINDOW_WIDTH, maxRight - minLeft);
  const minHeight = Math.min(MIN_WINDOW_HEIGHT, maxBottom - minTop);

  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;

  if (direction.includes("w")) {
    left = Math.min(Math.max(start.x + dx, minLeft), right - minWidth);
  }
  if (direction.includes("e")) {
    right = Math.max(Math.min(start.x + start.width + dx, maxRight), left + minWidth);
  }
  if (direction.includes("n")) {
    top = Math.min(Math.max(start.y + dy, minTop), bottom - minHeight);
  }
  if (direction.includes("s")) {
    bottom = Math.max(Math.min(start.y + start.height + dy, maxBottom), top + minHeight);
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(right - left),
    height: Math.round(bottom - top),
  };
}

function sameFrame(left: FloatingToolFrame, right: FloatingToolFrame): boolean {
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

function NeovimMark({ className }: { readonly className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      viewBox="0 0 16 16"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path d="M2.5 3.2L5.3 1.2V14.8L2.5 12.8V3.2Z" fill="currentColor" fillOpacity="0.68" />
      <path d="M10.7 1.2L13.5 3.2V12.8L10.7 14.8V1.2Z" fill="currentColor" fillOpacity="0.88" />
      <path d="M5.3 1.2L13.5 12.8L10.7 14.8L2.5 3.2L5.3 1.2Z" fill="currentColor" />
    </svg>
  );
}

function FloatingToolKeyHints({ tool }: { readonly tool: FloatingToolKind }) {
  if (tool === "lazygit") {
    return (
      <div className="flex h-6 shrink-0 items-center gap-2 overflow-x-auto border-t border-border/60 bg-sidebar/60 px-2.5 font-mono text-3xs text-muted-foreground select-none">
        <span className="inline-flex shrink-0 items-center gap-1">
          <kbd className="text-foreground/80">j/k</kbd>
          <T>navigate</T>
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <kbd className="text-foreground/80">space</kbd>
          <T>stage</T>
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <kbd className="text-foreground/80">c</kbd>
          <T>commit</T>
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <kbd className="text-foreground/80">P</kbd>
          <T>push</T>
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <kbd className="text-foreground/80">?</kbd>
          <T>help</T>
        </span>
        <span aria-hidden="true">·</span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <kbd className="text-foreground/80">q</kbd>
          <T>quit</T>
        </span>
      </div>
    );
  }

  return (
    <div className="flex h-6 shrink-0 items-center gap-2 overflow-x-auto border-t border-border/60 bg-sidebar/60 px-2.5 font-mono text-3xs text-muted-foreground select-none">
      <span className="inline-flex shrink-0 items-center gap-1">
        <kbd className="text-foreground/80">i</kbd>
        <T>insert</T>
      </span>
      <span aria-hidden="true">·</span>
      <span className="inline-flex shrink-0 items-center gap-1">
        <kbd className="text-foreground/80">Esc</kbd>
        <T>normal</T>
      </span>
      <span aria-hidden="true">·</span>
      <span className="inline-flex shrink-0 items-center gap-1">
        <kbd className="text-foreground/80">:w</kbd>
        <T>save</T>
      </span>
      <span aria-hidden="true">·</span>
      <span className="inline-flex shrink-0 items-center gap-1">
        <kbd className="text-foreground/80">:wq</kbd>
        <T>save &amp; quit</T>
      </span>
      <span aria-hidden="true">·</span>
      <span className="inline-flex shrink-0 items-center gap-1">
        <kbd className="text-foreground/80">:q!</kbd>
        <T>quit</T>
      </span>
    </div>
  );
}

function FloatingTuiWindowItem({
  win,
  hasOtherCenteredWindow,
  viewport,
  activeEnvironmentId,
  activeCwd,
  keybindings,
  advancedTypography,
}: {
  readonly win: FloatingToolWindowState;
  readonly hasOtherCenteredWindow: boolean;
  readonly viewport: ViewportBounds;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly activeCwd: string | null;
  readonly keybindings: ResolvedKeybindingsConfig;
  readonly advancedTypography: boolean;
}) {
  const gt = useGT();
  const view = useOwnerWindow();
  const runTerminalClose = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const runTerminalWrite = useAtomCommand(terminalEnvironment.write, { reportFailure: false });
  const canOperateTerminal = useEnvironmentScope(win.environmentId, AuthTerminalOperateScope);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(win.environmentId));
  const supportsDirectCommand =
    serverConfig?.environment.capabilities?.terminalCommandLaunch === true;
  const knownSessions = useKnownTerminalSessions({
    environmentId: win.environmentId,
    threadId: FLOATING_TOOL_THREAD_ID,
  });
  const currentSession =
    knownSessions?.find((session) => session.target.terminalId === win.terminalId)?.state ?? null;
  const currentSessionStatus = currentSession?.status ?? null;

  const [centeredOffset] = useState(() =>
    win.frame === null && hasOtherCenteredWindow ? SECOND_WINDOW_OFFSET : 0,
  );
  const [liveFrame, setLiveFrame] = useState<FloatingToolFrame | null>(null);
  const [exitFailure, setExitFailure] = useState<FloatingToolExitFailure | null>(null);

  const gestureRef = useRef<FloatingWindowGesture | null>(null);
  const captureRef = useRef<HTMLElement | null>(null);
  const latestFrameRef = useRef<FloatingToolFrame | null>(null);
  const closingTerminalIdsRef = useRef<Set<string>>(new Set());
  const fallbackSentTerminalIdRef = useRef<string | null>(null);

  const threadRef = scopeThreadRef(win.environmentId, FLOATING_TOOL_THREAD_ID);
  const toolTitle = getToolDisplayName(win.tool);
  const shortFolder = formatShortFolderPath(win.cwd);
  const currentExitFailure = exitFailure?.terminalId === win.terminalId ? exitFailure : null;
  const sessionErrored = currentSessionStatus === "error";
  const hasExitError = currentExitFailure !== null || sessionErrored;

  const hasFolderDrift =
    activeEnvironmentId !== null &&
    activeCwd !== null &&
    activeCwd.length > 0 &&
    (activeCwd !== win.cwd || activeEnvironmentId !== win.environmentId);

  const baseFrame =
    win.frame !== null
      ? clampFloatingFrame(win.frame, viewport)
      : computeCenteredFrame(viewport, centeredOffset);
  const displayedFrame = win.maximized ? computeMaximizedFrame(viewport) : (liveFrame ?? baseFrame);

  const closePtySession = (environmentId: EnvironmentId, terminalId: string) => {
    closingTerminalIdsRef.current.add(terminalId);
    if (!readEnvironmentScope(environmentId, AuthTerminalOperateScope)) return;
    void runTerminalClose({
      environmentId,
      input: {
        threadId: FLOATING_TOOL_THREAD_ID,
        terminalId,
        deleteHistory: true,
      },
    });
  };

  const finishGesture = () => {
    const gesture = gestureRef.current;
    if (!gesture) return;
    gestureRef.current = null;
    const captured = captureRef.current;
    captureRef.current = null;
    if (captured?.hasPointerCapture(gesture.pointerId)) {
      captured.releasePointerCapture(gesture.pointerId);
    }
    const finalFrame = latestFrameRef.current;
    latestFrameRef.current = null;
    setLiveFrame(null);
    if (finalFrame && !sameFrame(finalFrame, gesture.startFrame)) {
      setFloatingToolFrame(win.tool, finalFrame);
    }
  };

  const endInterruptedGesture = useEffectEvent(() => {
    finishGesture();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends an active drag or resize gesture if the window loses focus
  useEffect(() => {
    view.addEventListener("blur", endInterruptedGesture);
    return () => {
      view.removeEventListener("blur", endInterruptedGesture);
    };
  }, [view]);

  const focusFloatingTerminal = useEffectEvent((terminalId: string) => {
    focusTerminal(scopeThreadRef(win.environmentId, FLOATING_TOOL_THREAD_ID), terminalId);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores DOM focus to the terminal when the window opens, un-minimizes, restarts, or comes to front
  useEffect(() => {
    if (win.minimized || win.zOrder <= 0) return;
    focusFloatingTerminal(win.terminalId);
  }, [win.minimized, win.terminalId, win.zOrder]);

  const sendFallbackLaunchCommand = useEffectEvent((terminalId: string) => {
    void runTerminalWrite({
      environmentId: win.environmentId,
      input: {
        threadId: FLOATING_TOOL_THREAD_ID,
        terminalId,
        data: `exec ${win.tool}\r`,
      },
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- launches the tool via exec once an older server without terminalCommandLaunch opens the PTY
  useEffect(() => {
    if (
      serverConfig === null ||
      supportsDirectCommand ||
      !canOperateTerminal ||
      currentSessionStatus !== "running" ||
      fallbackSentTerminalIdRef.current === win.terminalId
    ) {
      return;
    }
    fallbackSentTerminalIdRef.current = win.terminalId;
    sendFallbackLaunchCommand(win.terminalId);
  }, [
    canOperateTerminal,
    currentSessionStatus,
    serverConfig,
    supportsDirectCommand,
    win.terminalId,
  ]);

  const beginGesture = (
    event: ReactPointerEvent<HTMLElement>,
    kind: FloatingWindowGesture["kind"],
  ) => {
    if (event.button !== 0 || win.maximized) return;
    if (
      kind === "drag" &&
      isElementOfAnyWindow(event.target) &&
      event.target.closest("button, a, input")
    ) {
      return;
    }
    bringFloatingToolToFront(win.tool);
    finishGesture();
    const startFrame = displayedFrame;
    gestureRef.current = {
      kind,
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      startX: event.clientX,
      startY: event.clientY,
      startFrame,
    };
    latestFrameRef.current = startFrame;
    captureRef.current = event.currentTarget;
    event.currentTarget.setPointerCapture(event.pointerId);
    if (kind !== "drag") {
      event.preventDefault();
    }
    event.stopPropagation();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLElement>) => {
    const gesture = gestureRef.current;
    if (!gesture || !isPressMove(gesture, event)) return;
    if ((event.buttons & 1) === 0) {
      finishGesture();
      return;
    }
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    const liveViewport = { width: view.innerWidth, height: view.innerHeight };
    const nextFrame =
      gesture.kind === "drag"
        ? clampFloatingFrame(
            {
              ...gesture.startFrame,
              x: gesture.startFrame.x + dx,
              y: gesture.startFrame.y + dy,
            },
            liveViewport,
          )
        : computeResizedFrame(gesture.startFrame, gesture.kind, dx, dy, liveViewport);
    if (latestFrameRef.current && sameFrame(latestFrameRef.current, nextFrame)) return;
    latestFrameRef.current = nextFrame;
    setLiveFrame(nextFrame);
  };

  const endGesture = (event: ReactPointerEvent<HTMLElement>) => {
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    finishGesture();
  };

  const handleLostCapture = (event: ReactPointerEvent<HTMLElement>) => {
    if (
      gestureRef.current?.pointerId === event.pointerId &&
      captureRef.current === event.currentTarget
    ) {
      finishGesture();
    }
  };

  const handleRestart = () => {
    setExitFailure(null);
    closePtySession(win.environmentId, win.terminalId);
    restartFloatingTool(win.tool);
  };

  const handleClose = () => {
    setExitFailure(null);
    closePtySession(win.environmentId, win.terminalId);
    closeFloatingTool(win.tool);
  };

  const handleSwitchFolder = () => {
    if (!hasFolderDrift || activeEnvironmentId === null || activeCwd === null) return;
    setExitFailure(null);
    closePtySession(win.environmentId, win.terminalId);
    switchFloatingToolFolder(win.tool, activeEnvironmentId, activeCwd);
  };

  const handleSessionExited = (info?: {
    readonly exitCode: number | null;
    readonly exitSignal: number | null;
  }) => {
    if (closingTerminalIdsRef.current.has(win.terminalId)) return;
    if (info?.exitCode === 0) {
      closePtySession(win.environmentId, win.terminalId);
      closeFloatingTool(win.tool);
      return;
    }
    setExitFailure({
      terminalId: win.terminalId,
      exitCode: info?.exitCode ?? null,
      exitSignal: info?.exitSignal ?? null,
    });
  };

  const exitStatusMessage =
    currentExitFailure !== null
      ? currentExitFailure.exitCode !== null
        ? gt`${{ tool: toolTitle }} exited with code ${{ code: currentExitFailure.exitCode }}`
        : currentExitFailure.exitSignal !== null
          ? gt`${{ tool: toolTitle }} exited with signal ${{ signal: currentExitFailure.exitSignal }}`
          : gt`${{ tool: toolTitle }} session ended unexpectedly`
      : sessionErrored
        ? gt`Could not start ${{ tool: toolTitle }}`
        : null;

  return (
    <section
      aria-label={toolTitle}
      data-floating-tui-window={win.tool}
      data-terminal-owner="floating"
      data-thread-terminal-drawer=""
      className={cn(
        "dialog-glass fixed flex flex-col overflow-hidden rounded-xl border border-border shadow-2xl [-webkit-app-region:no-drag]",
        win.minimized && "hidden",
      )}
      style={{
        left: displayedFrame.x,
        top: displayedFrame.y,
        width: displayedFrame.width,
        height: displayedFrame.height,
        zIndex: BASE_Z_INDEX + win.zOrder,
      }}
      onPointerDownCapture={(event) => {
        bringFloatingToolToFront(win.tool);
        if (
          !win.minimized &&
          !(
            isElementOfAnyWindow(event.target) &&
            event.target.closest(
              "button, code, [data-floating-tui-resize], [data-floating-tui-exit-error]",
            )
          )
        ) {
          focusTerminal(threadRef, win.terminalId);
        }
      }}
    >
      <header
        className={cn(
          "flex h-9 shrink-0 touch-none items-center justify-between gap-2 border-b border-border/70 bg-sidebar/80 px-2.5 select-none",
          !win.maximized && "cursor-grab active:cursor-grabbing",
        )}
        onPointerDown={(event) => beginGesture(event, "drag")}
        onPointerMove={handlePointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onLostPointerCapture={handleLostCapture}
        onDoubleClick={(event) => {
          if (isElementOfAnyWindow(event.target) && event.target.closest("button, a, input")) {
            return;
          }
          toggleMaximizeFloatingTool(win.tool);
        }}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {win.tool === "lazygit" ? (
            <GitBranchIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
          ) : (
            <NeovimMark className="size-3.5 shrink-0 text-success" />
          )}
          <span className="shrink-0 text-xs font-medium text-foreground">{toolTitle}</span>
          <SharedTooltipTrigger
            render={
              <span
                dir="ltr"
                className="max-w-64 truncate rounded-md bg-muted/60 px-1.5 py-0.5 font-mono text-2xs text-muted-foreground"
              />
            }
            label={win.cwd}
            side="bottom"
            sideOffset={6}
          >
            {shortFolder}
          </SharedTooltipTrigger>
          <SharedTooltipTrigger
            render={
              <span
                role="status"
                aria-label={hasExitError ? gt`Exited with error` : gt`Running`}
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  hasExitError ? "bg-warning" : "bg-success",
                )}
              />
            }
            label={hasExitError ? gt`Exited with error` : gt`Running`}
            side="bottom"
            sideOffset={6}
          />
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          <SharedTooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Restart ${{ tool: toolTitle }}`}
                className={HEADER_ICON_BUTTON_CLASS}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={handleRestart}
              />
            }
            label={gt`Restart ${{ tool: toolTitle }}`}
            side="bottom"
            sideOffset={6}
          >
            <RotateCwIcon aria-hidden="true" className="size-3.5" />
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            render={
              <button
                type="button"
                aria-label={win.maximized ? gt`Restore window` : gt`Maximize window`}
                className={HEADER_ICON_BUTTON_CLASS}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => toggleMaximizeFloatingTool(win.tool)}
              />
            }
            label={win.maximized ? gt`Restore window` : gt`Maximize window`}
            side="bottom"
            sideOffset={6}
          >
            {win.maximized ? (
              <Minimize2Icon aria-hidden="true" className="size-3.5" />
            ) : (
              <Maximize2Icon aria-hidden="true" className="size-3.5" />
            )}
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Minimize ${{ tool: toolTitle }}`}
                className={HEADER_ICON_BUTTON_CLASS}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={() => minimizeFloatingTool(win.tool)}
              />
            }
            label={gt`Minimize (keeps session running)`}
            side="bottom"
            sideOffset={6}
          >
            <MinusIcon aria-hidden="true" className="size-3.5" />
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            render={
              <button
                type="button"
                aria-label={gt`Close ${{ tool: toolTitle }}`}
                className={HEADER_ICON_BUTTON_CLASS}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={handleClose}
              />
            }
            label={gt`Close ${{ tool: toolTitle }}`}
            side="bottom"
            sideOffset={6}
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </SharedTooltipTrigger>
        </div>
      </header>

      {hasFolderDrift && activeCwd !== null ? (
        <div
          data-floating-tui-drift-banner=""
          className="flex shrink-0 items-center justify-between gap-2 border-b border-warning/30 bg-warning-surface px-2.5 py-1 text-2xs text-warning-foreground"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            <TriangleAlertIcon aria-hidden="true" className="size-3 shrink-0 text-warning" />
            <span className="shrink-0 font-medium">
              <T>Active folder changed</T>
            </span>
            <SharedTooltipTrigger
              render={<span dir="ltr" className="min-w-0 truncate font-mono opacity-85" />}
              label={activeCwd}
              side="bottom"
              sideOffset={6}
            >
              {formatShortFolderPath(activeCwd)}
            </SharedTooltipTrigger>
          </div>
          <button
            type="button"
            className="inline-flex h-5 shrink-0 cursor-pointer items-center rounded-sm border border-warning/35 bg-warning/15 px-2 text-2xs font-medium text-warning-foreground transition-colors hover:bg-warning/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={handleSwitchFolder}
          >
            <T>Switch</T>
          </button>
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1 bg-(--terminal-background)">
        <TerminalViewport
          advancedTypography={advancedTypography}
          threadRef={threadRef}
          threadId={FLOATING_TOOL_THREAD_ID}
          terminalId={win.terminalId}
          terminalLabel={toolTitle}
          cwd={win.cwd}
          {...(supportsDirectCommand ? { command: win.tool, args: EMPTY_TOOL_ARGS } : {})}
          tuiMode
          autoFocus={!win.minimized}
          visible={!win.minimized}
          keybindings={keybindings}
          onSessionExited={handleSessionExited}
        />
      </div>

      {exitStatusMessage !== null ? (
        <div
          role="alert"
          data-floating-tui-exit-error=""
          className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-error/30 bg-error-surface px-3 py-2 text-xs text-error-foreground"
        >
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-error" />
              <span>{exitStatusMessage}</span>
            </span>
            <span className="text-2xs opacity-85">
              <T>
                Install with{" "}
                <code className="rounded-sm bg-background/60 px-1 py-0.5 font-mono text-2xs">
                  <Var>
                    {win.tool === "lazygit" ? "brew install lazygit" : "brew install neovim"}
                  </Var>
                </code>
              </T>
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="inline-flex h-6 cursor-pointer items-center rounded-md border border-error/35 bg-error/15 px-2 text-2xs font-medium text-error-foreground transition-colors hover:bg-error/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handleRestart}
            >
              <T>Relaunch</T>
            </button>
            <button
              type="button"
              className="inline-flex h-6 cursor-pointer items-center rounded-md px-2 text-2xs font-medium text-error-foreground/85 transition-colors hover:bg-error/15 hover:text-error-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={handleClose}
            >
              <T>Close</T>
            </button>
          </div>
        </div>
      ) : null}

      <FloatingToolKeyHints tool={win.tool} />

      {!win.maximized
        ? RESIZE_HANDLES.map(({ direction, className }) => (
            <div
              key={direction}
              role="presentation"
              data-floating-tui-resize={direction}
              className={cn("absolute z-20 touch-none", className)}
              onPointerDown={(event) => beginGesture(event, direction)}
              onPointerMove={handlePointerMove}
              onPointerUp={endGesture}
              onPointerCancel={endGesture}
              onLostPointerCapture={handleLostCapture}
            />
          ))
        : null}
    </section>
  );
}

function FloatingTuiWindowLayer({
  openWindows,
}: {
  readonly openWindows: readonly FloatingToolWindowState[];
}) {
  const portalContainer = usePortalContainer();
  const view = useOwnerWindow();
  const viewport = useViewportSize();
  const activeTarget = useStatusBarActiveTarget();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const [advancedTypography] = useLocalStorage(
    TYPOGRAPHY_ADVANCED_STORAGE_KEY,
    false,
    Schema.Boolean,
  );

  const targetContainer = portalContainer ?? view.document.body;

  return createPortal(
    <>
      {openWindows.map((win) => {
        const hasOtherCenteredWindow = openWindows.some(
          (other) =>
            other.tool !== win.tool &&
            other.open &&
            !other.minimized &&
            !other.maximized &&
            other.frame === null,
        );
        return (
          <FloatingTuiWindowItem
            key={win.tool}
            win={win}
            hasOtherCenteredWindow={hasOtherCenteredWindow}
            viewport={viewport}
            activeEnvironmentId={activeTarget.environmentId}
            activeCwd={activeTarget.gitCwd}
            keybindings={keybindings}
            advancedTypography={advancedTypography}
          />
        );
      })}
    </>,
    targetContainer,
  );
}

export function FloatingTuiWindowHost() {
  const windows = useFloatingToolWindowStore((state) => state.windows);
  const openWindows = FLOATING_TOOL_KINDS.map((tool) => windows[tool]).filter(
    (win): win is FloatingToolWindowState => win !== undefined && win.open,
  );

  if (openWindows.length === 0) return null;

  return <FloatingTuiWindowLayer openWindows={openWindows} />;
}
