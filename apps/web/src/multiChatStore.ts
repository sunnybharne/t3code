import {
  DEFAULT_MULTI_CHAT_FILTERS,
  DEFAULT_MULTI_CHAT_MAX_VISIBLE,
  MULTI_CHAT_SHOW_MORE_STEP,
  type MultiChatBucket,
  type MultiChatFilters,
  type MultiChatLayoutMode,
} from "@t3tools/client-runtime/state/multi-chat-view";
import { create } from "zustand";

const MULTI_CHAT_PREFS_STORAGE_KEY = "t3code:multi-chat-view:v1";
const MULTI_CHAT_OPEN_SESSION_KEY = "t3code:multi-chat-open:v1";

interface PersistedMultiChatPrefs {
  readonly layoutMode?: MultiChatLayoutMode;
  readonly showWorking?: boolean;
  readonly showCompleted?: boolean;
  readonly showSettled?: boolean;
  readonly maxVisible?: number;
}

interface MultiChatState {
  readonly open: boolean;
  readonly layoutMode: MultiChatLayoutMode;
  readonly filters: MultiChatFilters;
  readonly hiddenThreadKeys: readonly string[];
  readonly maxVisible: number;
  readonly openMultiChat: () => void;
  readonly closeMultiChat: () => void;
  readonly toggleMultiChat: () => void;
  readonly setLayoutMode: (layoutMode: MultiChatLayoutMode) => void;
  readonly toggleBucket: (bucket: MultiChatBucket) => void;
  readonly setFilters: (filters: Partial<MultiChatFilters>) => void;
  readonly hideThread: (threadKey: string) => void;
  readonly resetHiddenThreads: () => void;
  readonly showMorePanes: () => void;
  readonly resetMaxVisible: () => void;
}

function readInitialPrefs(): {
  readonly layoutMode: MultiChatLayoutMode;
  readonly filters: MultiChatFilters;
  readonly maxVisible: number;
} {
  const defaults = {
    layoutMode: "columns" as MultiChatLayoutMode,
    filters: DEFAULT_MULTI_CHAT_FILTERS,
    maxVisible: DEFAULT_MULTI_CHAT_MAX_VISIBLE,
  };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(MULTI_CHAT_PREFS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as PersistedMultiChatPrefs;
    const layoutMode: MultiChatLayoutMode = parsed.layoutMode === "grid" ? "grid" : "columns";
    const maxVisible =
      typeof parsed.maxVisible === "number" &&
      Number.isInteger(parsed.maxVisible) &&
      parsed.maxVisible >= 2 &&
      parsed.maxVisible <= 24
        ? parsed.maxVisible
        : defaults.maxVisible;
    return {
      layoutMode,
      filters: {
        showWorking:
          typeof parsed.showWorking === "boolean"
            ? parsed.showWorking
            : DEFAULT_MULTI_CHAT_FILTERS.showWorking,
        showCompleted:
          typeof parsed.showCompleted === "boolean"
            ? parsed.showCompleted
            : DEFAULT_MULTI_CHAT_FILTERS.showCompleted,
        showSettled:
          typeof parsed.showSettled === "boolean"
            ? parsed.showSettled
            : DEFAULT_MULTI_CHAT_FILTERS.showSettled,
      },
      maxVisible,
    };
  } catch {
    return defaults;
  }
}

function readInitialOpen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(MULTI_CHAT_OPEN_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

function persistPrefs(state: Pick<MultiChatState, "layoutMode" | "filters" | "maxVisible">): void {
  if (typeof window === "undefined") return;
  try {
    const payload: PersistedMultiChatPrefs = {
      layoutMode: state.layoutMode,
      showWorking: state.filters.showWorking,
      showCompleted: state.filters.showCompleted,
      showSettled: state.filters.showSettled,
      maxVisible: state.maxVisible,
    };
    window.localStorage.setItem(MULTI_CHAT_PREFS_STORAGE_KEY, JSON.stringify(payload));
  } catch {}
}

function persistOpen(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (open) window.sessionStorage.setItem(MULTI_CHAT_OPEN_SESSION_KEY, "1");
    else window.sessionStorage.removeItem(MULTI_CHAT_OPEN_SESSION_KEY);
  } catch {}
}

const initialPrefs = readInitialPrefs();

export const useMultiChatStore = create<MultiChatState>((set) => ({
  open: readInitialOpen(),
  layoutMode: initialPrefs.layoutMode,
  filters: initialPrefs.filters,
  hiddenThreadKeys: [],
  maxVisible: initialPrefs.maxVisible,
  openMultiChat: () => {
    persistOpen(true);
    set({ open: true });
  },
  closeMultiChat: () => {
    persistOpen(false);
    set({ open: false });
  },
  toggleMultiChat: () =>
    set((state) => {
      const next = !state.open;
      persistOpen(next);
      return { open: next };
    }),
  setLayoutMode: (layoutMode) =>
    set((state) => {
      const next = { ...state, layoutMode };
      persistPrefs(next);
      return { layoutMode };
    }),
  toggleBucket: (bucket) =>
    set((state) => {
      const nextFilters: MultiChatFilters =
        bucket === "working"
          ? { ...state.filters, showWorking: !state.filters.showWorking }
          : bucket === "completed"
            ? { ...state.filters, showCompleted: !state.filters.showCompleted }
            : { ...state.filters, showSettled: !state.filters.showSettled };
      const next = { ...state, filters: nextFilters };
      persistPrefs(next);
      return { filters: nextFilters };
    }),
  setFilters: (patch) =>
    set((state) => {
      const nextFilters: MultiChatFilters = { ...state.filters, ...patch };
      const next = { ...state, filters: nextFilters };
      persistPrefs(next);
      return { filters: nextFilters };
    }),
  hideThread: (threadKey) =>
    set((state) =>
      state.hiddenThreadKeys.includes(threadKey)
        ? state
        : { hiddenThreadKeys: [...state.hiddenThreadKeys, threadKey] },
    ),
  resetHiddenThreads: () => set({ hiddenThreadKeys: [] }),
  showMorePanes: () =>
    set((state) => {
      const maxVisible = Math.min(24, state.maxVisible + MULTI_CHAT_SHOW_MORE_STEP);
      const next = { ...state, maxVisible };
      persistPrefs(next);
      return { maxVisible };
    }),
  resetMaxVisible: () =>
    set((state) => {
      const maxVisible = DEFAULT_MULTI_CHAT_MAX_VISIBLE;
      const next = { ...state, maxVisible };
      persistPrefs(next);
      return { maxVisible };
    }),
}));

export function openMultiChatView(): void {
  useMultiChatStore.getState().openMultiChat();
}

export function closeMultiChatView(): void {
  useMultiChatStore.getState().closeMultiChat();
}

export function toggleMultiChatView(): void {
  useMultiChatStore.getState().toggleMultiChat();
}
