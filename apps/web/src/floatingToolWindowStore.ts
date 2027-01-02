import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";

import { randomUUID } from "./lib/utils";

export type FloatingToolKind = "lazygit" | "nvim";

export const FLOATING_TOOL_THREAD_ID = ThreadId.make("floating-tool");

export interface FloatingToolFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FloatingToolWindowState {
  readonly tool: FloatingToolKind;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly terminalId: string;
  readonly open: boolean;
  readonly minimized: boolean;
  readonly maximized: boolean;
  readonly zOrder: number;
  readonly frame: FloatingToolFrame | null;
}

interface OpenFloatingToolInput {
  readonly tool: FloatingToolKind;
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
}

interface FloatingToolWindowStoreState {
  readonly windows: Partial<Record<FloatingToolKind, FloatingToolWindowState>>;
  readonly nextZOrder: number;
  readonly openOrToggle: (input: OpenFloatingToolInput) => void;
  readonly close: (tool: FloatingToolKind) => void;
  readonly minimize: (tool: FloatingToolKind) => void;
  readonly bringToFront: (tool: FloatingToolKind) => void;
  readonly restart: (tool: FloatingToolKind) => void;
  readonly switchFolder: (
    tool: FloatingToolKind,
    environmentId: EnvironmentId,
    cwd: string,
  ) => void;
  readonly toggleMaximize: (tool: FloatingToolKind) => void;
  readonly setFrame: (tool: FloatingToolKind, frame: FloatingToolFrame | null) => void;
}

const FRAME_STORAGE_KEY_PREFIX = "t3code.floatingToolFrame.";
// Keeps floating windows below ThemeEditorPanel (110), popovers (130), and tooltips (140).
const MAX_Z_ORDER_BEFORE_COMPACT = 28;

function frameStorageKey(tool: FloatingToolKind): string {
  return `${FRAME_STORAGE_KEY_PREFIX}${tool}`;
}

function createFloatingToolTerminalId(tool: FloatingToolKind): string {
  return `${tool}-${randomUUID().slice(0, 8)}`;
}

function normalizeFrame(frame: FloatingToolFrame): FloatingToolFrame {
  return {
    x: Math.round(frame.x),
    y: Math.round(frame.y),
    width: Math.round(frame.width),
    height: Math.round(frame.height),
  };
}

function isValidFrame(value: unknown): value is FloatingToolFrame {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.x === "number" &&
    Number.isFinite(candidate.x) &&
    typeof candidate.y === "number" &&
    Number.isFinite(candidate.y) &&
    typeof candidate.width === "number" &&
    Number.isFinite(candidate.width) &&
    candidate.width > 0 &&
    typeof candidate.height === "number" &&
    Number.isFinite(candidate.height) &&
    candidate.height > 0
  );
}

function loadSavedFrame(tool: FloatingToolKind): FloatingToolFrame | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(frameStorageKey(tool));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isValidFrame(parsed) ? normalizeFrame(parsed) : null;
  } catch {
    return null;
  }
}

function persistSavedFrame(tool: FloatingToolKind, frame: FloatingToolFrame | null): void {
  if (typeof window === "undefined") return;
  try {
    const key = frameStorageKey(tool);
    if (frame === null) {
      window.localStorage.removeItem(key);
      return;
    }
    window.localStorage.setItem(key, JSON.stringify(normalizeFrame(frame)));
  } catch {}
}

function sameFrame(left: FloatingToolFrame | null, right: FloatingToolFrame | null): boolean {
  if (left === right) return true;
  if (left === null || right === null) return false;
  return (
    left.x === right.x &&
    left.y === right.y &&
    left.width === right.width &&
    left.height === right.height
  );
}

function isTopMostVisibleWindow(
  windows: Partial<Record<FloatingToolKind, FloatingToolWindowState>>,
  tool: FloatingToolKind,
): boolean {
  const target = windows[tool];
  if (!target || !target.open || target.minimized) return false;
  for (const candidate of Object.values(windows)) {
    if (!candidate || !candidate.open || candidate.minimized || candidate.tool === tool) continue;
    if (candidate.zOrder >= target.zOrder) return false;
  }
  return true;
}

function isHighestZOrderWindow(
  windows: Partial<Record<FloatingToolKind, FloatingToolWindowState>>,
  tool: FloatingToolKind,
): boolean {
  const target = windows[tool];
  if (!target || !target.open) return false;
  for (const candidate of Object.values(windows)) {
    if (!candidate || !candidate.open || candidate.tool === tool) continue;
    if (candidate.zOrder >= target.zOrder) return false;
  }
  return true;
}

function allocateFrontZOrder(
  windows: Partial<Record<FloatingToolKind, FloatingToolWindowState>>,
  nextZOrder: number,
  frontTool: FloatingToolKind,
): {
  readonly windows: Partial<Record<FloatingToolKind, FloatingToolWindowState>>;
  readonly zOrder: number;
  readonly nextZOrder: number;
} {
  if (nextZOrder <= MAX_Z_ORDER_BEFORE_COMPACT) {
    return { windows, zOrder: nextZOrder, nextZOrder: nextZOrder + 1 };
  }

  const others = Object.values(windows)
    .filter(
      (candidate): candidate is FloatingToolWindowState =>
        candidate !== undefined && candidate.open && candidate.tool !== frontTool,
    )
    .sort((left, right) => left.zOrder - right.zOrder);

  const compacted: Partial<Record<FloatingToolKind, FloatingToolWindowState>> = {};
  let cursor = 1;
  for (const candidate of others) {
    compacted[candidate.tool] =
      candidate.zOrder === cursor ? candidate : { ...candidate, zOrder: cursor };
    cursor += 1;
  }
  return { windows: compacted, zOrder: cursor, nextZOrder: cursor + 1 };
}

export const useFloatingToolWindowStore = create<FloatingToolWindowStoreState>((set) => ({
  windows: {},
  nextZOrder: 1,
  openOrToggle: ({ tool, environmentId, cwd }) =>
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open) {
        const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
        return {
          windows: {
            ...front.windows,
            [tool]: {
              tool,
              environmentId,
              cwd,
              terminalId: createFloatingToolTerminalId(tool),
              open: true,
              minimized: false,
              maximized: false,
              zOrder: front.zOrder,
              frame: loadSavedFrame(tool),
            },
          },
          nextZOrder: front.nextZOrder,
        };
      }

      if (existing.minimized) {
        const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
        return {
          windows: {
            ...front.windows,
            [tool]: {
              ...existing,
              minimized: false,
              zOrder: front.zOrder,
            },
          },
          nextZOrder: front.nextZOrder,
        };
      }

      if (isTopMostVisibleWindow(state.windows, tool)) {
        return {
          windows: {
            ...state.windows,
            [tool]: {
              ...existing,
              minimized: true,
            },
          },
        };
      }

      const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
      return {
        windows: {
          ...front.windows,
          [tool]: {
            ...existing,
            zOrder: front.zOrder,
          },
        },
        nextZOrder: front.nextZOrder,
      };
    }),
  close: (tool) =>
    set((state) => {
      if (!(tool in state.windows)) return state;
      const { [tool]: _removed, ...rest } = state.windows;
      return { windows: rest };
    }),
  minimize: (tool) =>
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open || existing.minimized) return state;
      return {
        windows: {
          ...state.windows,
          [tool]: {
            ...existing,
            minimized: true,
          },
        },
      };
    }),
  bringToFront: (tool) =>
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open || isHighestZOrderWindow(state.windows, tool)) {
        return state;
      }
      const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
      return {
        windows: {
          ...front.windows,
          [tool]: {
            ...existing,
            zOrder: front.zOrder,
          },
        },
        nextZOrder: front.nextZOrder,
      };
    }),
  restart: (tool) =>
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open) return state;
      const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
      return {
        windows: {
          ...front.windows,
          [tool]: {
            ...existing,
            terminalId: createFloatingToolTerminalId(tool),
            minimized: false,
            zOrder: front.zOrder,
          },
        },
        nextZOrder: front.nextZOrder,
      };
    }),
  switchFolder: (tool, environmentId, cwd) =>
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open) return state;
      const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
      return {
        windows: {
          ...front.windows,
          [tool]: {
            ...existing,
            environmentId,
            cwd,
            terminalId: createFloatingToolTerminalId(tool),
            minimized: false,
            zOrder: front.zOrder,
          },
        },
        nextZOrder: front.nextZOrder,
      };
    }),
  toggleMaximize: (tool) =>
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open) return state;
      if (isHighestZOrderWindow(state.windows, tool)) {
        return {
          windows: {
            ...state.windows,
            [tool]: {
              ...existing,
              maximized: !existing.maximized,
            },
          },
        };
      }
      const front = allocateFrontZOrder(state.windows, state.nextZOrder, tool);
      return {
        windows: {
          ...front.windows,
          [tool]: {
            ...existing,
            maximized: !existing.maximized,
            zOrder: front.zOrder,
          },
        },
        nextZOrder: front.nextZOrder,
      };
    }),
  setFrame: (tool, frame) => {
    const normalized = frame === null ? null : normalizeFrame(frame);
    persistSavedFrame(tool, normalized);
    set((state) => {
      const existing = state.windows[tool];
      if (!existing || !existing.open || sameFrame(existing.frame, normalized)) {
        return state;
      }
      return {
        windows: {
          ...state.windows,
          [tool]: {
            ...existing,
            frame: normalized,
          },
        },
      };
    });
  },
}));

export function openOrToggleFloatingTool(input: OpenFloatingToolInput): void {
  useFloatingToolWindowStore.getState().openOrToggle(input);
}

export function closeFloatingTool(tool: FloatingToolKind): void {
  useFloatingToolWindowStore.getState().close(tool);
}

export function minimizeFloatingTool(tool: FloatingToolKind): void {
  useFloatingToolWindowStore.getState().minimize(tool);
}

export function bringFloatingToolToFront(tool: FloatingToolKind): void {
  useFloatingToolWindowStore.getState().bringToFront(tool);
}

export function restartFloatingTool(tool: FloatingToolKind): void {
  useFloatingToolWindowStore.getState().restart(tool);
}

export function switchFloatingToolFolder(
  tool: FloatingToolKind,
  environmentId: EnvironmentId,
  cwd: string,
): void {
  useFloatingToolWindowStore.getState().switchFolder(tool, environmentId, cwd);
}

export function toggleMaximizeFloatingTool(tool: FloatingToolKind): void {
  useFloatingToolWindowStore.getState().toggleMaximize(tool);
}

export function setFloatingToolFrame(
  tool: FloatingToolKind,
  frame: FloatingToolFrame | null,
): void {
  useFloatingToolWindowStore.getState().setFrame(tool, frame);
}
