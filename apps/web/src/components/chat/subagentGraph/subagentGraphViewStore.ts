import { create } from "zustand";

export type SubagentPanelViewMode = "list" | "graph";

export interface SubagentGraphViewStoreState {
  readonly viewMode: SubagentPanelViewMode;
  readonly setViewMode: (mode: SubagentPanelViewMode) => void;
  readonly toggleViewMode: () => void;
}

const STORAGE_KEY = "t3code:subagent-panel-view-mode:v2";
const DEFAULT_VIEW_MODE: SubagentPanelViewMode = "graph";

function isSubagentPanelViewMode(value: unknown): value is SubagentPanelViewMode {
  return value === "list" || value === "graph";
}

function readSavedViewMode(): SubagentPanelViewMode {
  if (typeof window === "undefined") return DEFAULT_VIEW_MODE;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return isSubagentPanelViewMode(raw) ? raw : DEFAULT_VIEW_MODE;
  } catch {
    return DEFAULT_VIEW_MODE;
  }
}

function writeSavedViewMode(mode: SubagentPanelViewMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, mode);
  } catch {}
}

export const useSubagentGraphViewStore = create<SubagentGraphViewStoreState>((set, get) => ({
  viewMode: readSavedViewMode(),
  setViewMode: (mode) => {
    if (get().viewMode === mode) return;
    writeSavedViewMode(mode);
    set({ viewMode: mode });
  },
  toggleViewMode: () => {
    const next: SubagentPanelViewMode = get().viewMode === "list" ? "graph" : "list";
    writeSavedViewMode(next);
    set({ viewMode: next });
  },
}));
