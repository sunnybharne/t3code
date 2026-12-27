import { create } from "zustand";
import { persist } from "zustand/middleware";

import {
  VOICE_COMMANDER_DEFAULT_WIDTH,
  clampVoiceCommanderWidth,
} from "./components/voice/VoiceCommanderDock.logic";

const VOICE_COMMANDER_STORAGE_KEY = "t3code:voice-commander:v1";

interface VoiceCommanderStoreState {
  readonly open: boolean;
  readonly width: number;
  readonly setOpen: (open: boolean) => void;
  readonly toggle: () => void;
  readonly setWidth: (width: number) => void;
  readonly resetWidth: () => void;
}

export const useVoiceCommanderStore = create<VoiceCommanderStoreState>()(
  persist(
    (set) => ({
      open: false,
      width: VOICE_COMMANDER_DEFAULT_WIDTH,
      setOpen: (open) => set({ open }),
      toggle: () => set((state) => ({ open: !state.open })),
      setWidth: (width) => set({ width: clampVoiceCommanderWidth(width) }),
      resetWidth: () => set({ width: VOICE_COMMANDER_DEFAULT_WIDTH }),
    }),
    {
      name: VOICE_COMMANDER_STORAGE_KEY,
      partialize: (state) => ({
        open: state.open,
        width: state.width,
      }),
    },
  ),
);

export function toggleVoiceCommanderDock(): void {
  useVoiceCommanderStore.getState().toggle();
}
