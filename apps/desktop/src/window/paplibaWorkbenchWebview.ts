import {
  PAPLIBA_WORKBENCH_PARTITION,
  isLoopbackPaplibaWorkbenchUrl,
} from "@t3tools/contracts/paplibaWorkbench";
import type * as Electron from "electron";

const ALLOWED_WORKBENCH_PERMISSIONS = new Set([
  "clipboard-read",
  "clipboard-sanitized-write",
  "fullscreen",
  "notifications",
]);

export function isPaplibaWorkbenchAttachAllowed(
  partition: unknown,
  src: unknown,
): partition is typeof PAPLIBA_WORKBENCH_PARTITION {
  if (partition !== PAPLIBA_WORKBENCH_PARTITION) return false;
  if (src === undefined || src === "" || src === "about:blank") return true;
  return typeof src === "string" && isLoopbackPaplibaWorkbenchUrl(src);
}

function isPaplibaWorkbenchOriginAllowed(urlOrOrigin: string | undefined): boolean {
  if (!urlOrOrigin) return false;
  return isLoopbackPaplibaWorkbenchUrl(urlOrOrigin);
}

export function hardenPaplibaWorkbenchWebPreferences(
  webPreferences: Electron.WebPreferences,
): void {
  delete webPreferences.preload;
  webPreferences.sandbox = true;
  webPreferences.nodeIntegration = false;
  webPreferences.nodeIntegrationInSubFrames = false;
  webPreferences.contextIsolation = true;
  webPreferences.disableHtmlFullscreenWindowResize = true;
}

const configuredWorkbenchSessions = new WeakSet<object>();

export function isConfiguredPaplibaWorkbenchSession(session: object | undefined): boolean {
  return session !== undefined && configuredWorkbenchSessions.has(session);
}

export function configurePaplibaWorkbenchSession(input: {
  readonly session: Pick<
    Electron.Session,
    "setPermissionRequestHandler" | "setPermissionCheckHandler"
  >;
}): void {
  if (configuredWorkbenchSessions.has(input.session)) return;
  configuredWorkbenchSessions.add(input.session);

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

    if (permission === "openExternal" || !isPaplibaWorkbenchOriginAllowed(origin)) {
      callback(false);
      return;
    }

    callback(ALLOWED_WORKBENCH_PERMISSIONS.has(permission));
  });

  input.session.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (!isPaplibaWorkbenchOriginAllowed(requestingOrigin)) return false;
    return ALLOWED_WORKBENCH_PERMISSIONS.has(permission);
  });
}
