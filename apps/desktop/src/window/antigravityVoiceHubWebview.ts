import {
  ANTIGRAVITY_VOICE_HUB_PARTITION,
  isLoopbackAntigravityHubUrl,
} from "@t3tools/contracts/antigravityVoiceHub";
import type * as Electron from "electron";

const ALLOWED_VOICE_HUB_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "mediaKeySystem",
  "notifications",
]);

export function isAntigravityVoiceHubAttachAllowed(
  partition: unknown,
  src: unknown,
): partition is typeof ANTIGRAVITY_VOICE_HUB_PARTITION {
  if (partition !== ANTIGRAVITY_VOICE_HUB_PARTITION) return false;
  if (src === undefined || src === "" || src === "about:blank") return true;
  return typeof src === "string" && isLoopbackAntigravityHubUrl(src);
}

function isAntigravityVoiceHubOriginAllowed(urlOrOrigin: string | undefined): boolean {
  if (!urlOrOrigin) return false;
  return isLoopbackAntigravityHubUrl(urlOrOrigin);
}

function isAudioOnlyMediaRequest(mediaTypes: unknown): boolean {
  if (!Array.isArray(mediaTypes) || mediaTypes.length === 0) return true;
  return mediaTypes.every((type) => type === "audio");
}

export function hardenAntigravityVoiceHubWebPreferences(
  webPreferences: Electron.WebPreferences,
): void {
  delete webPreferences.preload;
  webPreferences.sandbox = true;
  webPreferences.nodeIntegration = false;
  webPreferences.nodeIntegrationInSubFrames = false;
  webPreferences.contextIsolation = true;
  webPreferences.disableHtmlFullscreenWindowResize = true;
}

const configuredVoiceHubSessions = new WeakSet<object>();

export function isConfiguredAntigravityVoiceHubSession(session: object | undefined): boolean {
  return session !== undefined && configuredVoiceHubSessions.has(session);
}

export function configureAntigravityVoiceHubSession(input: {
  readonly session: Pick<
    Electron.Session,
    "setPermissionRequestHandler" | "setPermissionCheckHandler"
  >;
  readonly platform: NodeJS.Platform;
  readonly getMediaAccessStatus: (mediaType: "microphone" | "camera") => string;
  readonly askForMediaAccess: (mediaType: "microphone" | "camera") => Promise<boolean>;
}): void {
  if (configuredVoiceHubSessions.has(input.session)) return;
  configuredVoiceHubSessions.add(input.session);

  input.session.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    const securityOrigin =
      "securityOrigin" in details && typeof details.securityOrigin === "string"
        ? details.securityOrigin.trim()
        : "";
    const requestingUrl =
      "requestingUrl" in details && typeof details.requestingUrl === "string"
        ? details.requestingUrl.trim()
        : "";
    const origin = securityOrigin || requestingUrl || undefined;

    if (permission === "openExternal" || !isAntigravityVoiceHubOriginAllowed(origin)) {
      callback(false);
      return;
    }

    if (permission === "media") {
      if (!isAudioOnlyMediaRequest("mediaTypes" in details ? details.mediaTypes : undefined)) {
        callback(false);
        return;
      }
      if (input.platform !== "darwin") {
        callback(true);
        return;
      }
      const status = input.getMediaAccessStatus("microphone");
      if (status === "granted") {
        callback(true);
        return;
      }
      if (status !== "not-determined") {
        callback(false);
        return;
      }
      void input
        .askForMediaAccess("microphone")
        .then((granted) => callback(granted))
        .catch(() => callback(false));
      return;
    }

    callback(ALLOWED_VOICE_HUB_PERMISSIONS.has(permission));
  });

  input.session.setPermissionCheckHandler((_webContents, permission, requestingOrigin, details) => {
    if (!isAntigravityVoiceHubOriginAllowed(requestingOrigin)) return false;
    if (permission === "media") {
      if (details?.mediaType && details.mediaType !== "audio") return false;
      if (input.platform !== "darwin") return true;
      const status = input.getMediaAccessStatus("microphone");
      return status === "granted" || status === "not-determined";
    }
    return ALLOWED_VOICE_HUB_PERMISSIONS.has(permission);
  });
}
