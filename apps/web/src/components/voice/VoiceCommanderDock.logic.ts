import { isLoopbackAntigravityHubUrl } from "@t3tools/contracts/antigravityVoiceHub";

export const VOICE_COMMANDER_DEFAULT_WIDTH = 430;
export const VOICE_COMMANDER_MIN_WIDTH = 340;
export const VOICE_COMMANDER_MAX_WIDTH = 720;
const MIN_MAIN_WORKSPACE_WIDTH = 440;

export function resolveVoiceCommanderMaxWidth(viewportWidth?: number): number {
  if (viewportWidth === undefined || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return VOICE_COMMANDER_MAX_WIDTH;
  }
  return Math.max(
    VOICE_COMMANDER_MIN_WIDTH,
    Math.min(VOICE_COMMANDER_MAX_WIDTH, Math.floor(viewportWidth - MIN_MAIN_WORKSPACE_WIDTH)),
  );
}

export function clampVoiceCommanderWidth(width: number, viewportWidth?: number): number {
  if (!Number.isFinite(width)) return VOICE_COMMANDER_DEFAULT_WIDTH;
  const maxWidth = resolveVoiceCommanderMaxWidth(viewportWidth);
  return Math.max(VOICE_COMMANDER_MIN_WIDTH, Math.min(maxWidth, Math.round(width)));
}

export type VoiceCommanderEmbedMode = "webview" | "iframe" | "remote-blocked" | "none";

export function resolveVoiceCommanderEmbedMode(input: {
  readonly isElectron: boolean;
  readonly pageHostname: string;
  readonly hubUrl: string | null;
}): VoiceCommanderEmbedMode {
  if (!input.hubUrl || !isLoopbackAntigravityHubUrl(input.hubUrl)) return "none";
  if (input.isElectron) return "webview";
  const host = input.pageHostname.toLowerCase();
  if (host === "localhost" || host === "127.0.0.1") return "iframe";
  return "remote-blocked";
}

export function isVoiceCommanderToggleShortcut(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "code" | "key">,
  isMac: boolean,
): boolean {
  const modPressed = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!modPressed || !event.altKey || event.shiftKey) return false;
  return event.code === "KeyV" || event.key.toLowerCase() === "v";
}
