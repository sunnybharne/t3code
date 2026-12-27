import { ANTIGRAVITY_VOICE_HUB_PARTITION } from "@t3tools/contracts/antigravityVoiceHub";
import { assert, describe, it, vi } from "vite-plus/test";

import {
  configureAntigravityVoiceHubSession,
  hardenAntigravityVoiceHubWebPreferences,
  isAntigravityVoiceHubAttachAllowed,
  isConfiguredAntigravityVoiceHubSession,
} from "./antigravityVoiceHubWebview.ts";

describe("antigravityVoiceHubWebview", () => {
  it("allows only the voice hub partition with loopback or blank src", () => {
    assert.isTrue(
      isAntigravityVoiceHubAttachAllowed(
        ANTIGRAVITY_VOICE_HUB_PARTITION,
        "http://localhost:4499/#t=secret",
      ),
    );
    assert.isTrue(
      isAntigravityVoiceHubAttachAllowed(
        ANTIGRAVITY_VOICE_HUB_PARTITION,
        "http://127.0.0.1:4499/#t=secret",
      ),
    );
    assert.isTrue(
      isAntigravityVoiceHubAttachAllowed(ANTIGRAVITY_VOICE_HUB_PARTITION, "about:blank"),
    );
    assert.isFalse(
      isAntigravityVoiceHubAttachAllowed(ANTIGRAVITY_VOICE_HUB_PARTITION, "https://example.com"),
    );
    assert.isFalse(
      isAntigravityVoiceHubAttachAllowed("persist:other", "http://localhost:4499/#t=secret"),
    );
  });

  it("hardens webPreferences for the voice hub guest", () => {
    const prefs: Record<string, unknown> = {
      preload: "/evil/preload.js",
      nodeIntegration: true,
      sandbox: false,
    };
    hardenAntigravityVoiceHubWebPreferences(prefs);
    assert.isUndefined(prefs.preload);
    assert.strictEqual(prefs.sandbox, true);
    assert.strictEqual(prefs.nodeIntegration, false);
    assert.strictEqual(prefs.nodeIntegrationInSubFrames, false);
    assert.strictEqual(prefs.contextIsolation, true);
    assert.strictEqual(prefs.disableHtmlFullscreenWindowResize, true);
  });

  it("grants loopback microphone permission and denies non-loopback origins", async () => {
    let requestHandler:
      | ((
          wc: unknown,
          permission: string,
          cb: (allowed: boolean) => void,
          details: Record<string, unknown>,
        ) => void)
      | undefined;
    let checkHandler: ((wc: unknown, permission: string, origin: string) => boolean) | undefined;

    const fakeSession = {
      setPermissionRequestHandler: vi.fn((fn: typeof requestHandler) => {
        requestHandler = fn;
      }),
      setPermissionCheckHandler: vi.fn((fn: typeof checkHandler) => {
        checkHandler = fn;
      }),
    };
    const askForMediaAccess = vi.fn(async () => true);
    const getMediaAccessStatus = vi.fn(() => "not-determined");

    configureAntigravityVoiceHubSession({
      session: fakeSession as never,
      platform: "darwin",
      getMediaAccessStatus,
      askForMediaAccess,
    });
    assert.isTrue(isConfiguredAntigravityVoiceHubSession(fakeSession));

    const allowed = await new Promise<boolean>((resolve) => {
      requestHandler?.({}, "media", resolve, {
        securityOrigin: "http://localhost:4499",
      });
    });
    assert.isTrue(allowed);
    assert.strictEqual(askForMediaAccess.mock.calls.length, 1);

    const deniedRemote = await new Promise<boolean>((resolve) => {
      requestHandler?.({}, "media", resolve, {
        securityOrigin: "https://evil.example",
      });
    });
    assert.isFalse(deniedRemote);

    const allowedWithEmptySecurityOrigin = await new Promise<boolean>((resolve) => {
      requestHandler?.({}, "media", resolve, {
        securityOrigin: "",
        requestingUrl: "http://localhost:4499/#t=token",
        mediaTypes: ["audio"],
      });
    });
    assert.isTrue(allowedWithEmptySecurityOrigin);

    const deniedVideo = await new Promise<boolean>((resolve) => {
      requestHandler?.({}, "media", resolve, {
        securityOrigin: "http://localhost:4499",
        mediaTypes: ["video"],
      });
    });
    assert.isFalse(deniedVideo);

    getMediaAccessStatus.mockReturnValue("granted");
    assert.isTrue(checkHandler?.({}, "media", "http://localhost:4499"));
    assert.isFalse(checkHandler?.({}, "media", "https://evil.example"));
  });
});
