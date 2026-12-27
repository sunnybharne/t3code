import { PAPLIBA_WORKBENCH_PARTITION } from "@t3tools/contracts/paplibaWorkbench";
import { assert, describe, it } from "vite-plus/test";

import {
  configurePaplibaWorkbenchSession,
  hardenPaplibaWorkbenchWebPreferences,
  isConfiguredPaplibaWorkbenchSession,
  isPaplibaWorkbenchAttachAllowed,
} from "./paplibaWorkbenchWebview.ts";

describe("paplibaWorkbenchWebview", () => {
  it("allows only loopback URLs and about:blank in the dedicated workbench partition", () => {
    assert.isTrue(
      isPaplibaWorkbenchAttachAllowed(
        PAPLIBA_WORKBENCH_PARTITION,
        "http://127.0.0.1:53124/#token=secret",
      ),
    );
    assert.isTrue(
      isPaplibaWorkbenchAttachAllowed(
        PAPLIBA_WORKBENCH_PARTITION,
        "http://localhost:53124/#token=secret",
      ),
    );
    assert.isTrue(isPaplibaWorkbenchAttachAllowed(PAPLIBA_WORKBENCH_PARTITION, "about:blank"));
    assert.isFalse(
      isPaplibaWorkbenchAttachAllowed(PAPLIBA_WORKBENCH_PARTITION, "https://example.com"),
    );
    assert.isFalse(
      isPaplibaWorkbenchAttachAllowed("persist:other", "http://127.0.0.1:53124/#token=secret"),
    );
  });

  it("hardens guest webPreferences without any preload script", () => {
    const prefs: Record<string, unknown> = {
      preload: "/tmp/evil.js",
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
    };
    hardenPaplibaWorkbenchWebPreferences(prefs);
    assert.isUndefined(prefs.preload);
    assert.strictEqual(prefs.sandbox, true);
    assert.strictEqual(prefs.nodeIntegration, false);
    assert.strictEqual(prefs.nodeIntegrationInSubFrames, false);
    assert.strictEqual(prefs.contextIsolation, true);
    assert.strictEqual(prefs.disableHtmlFullscreenWindowResize, true);
  });

  it("grants safe loopback UI permissions while denying media, openExternal, and non-loopback origins", () => {
    const handlers: {
      request:
        | ((
            wc: unknown,
            permission: string,
            cb: (allowed: boolean) => void,
            details: Record<string, unknown>,
          ) => void)
        | undefined;
      check: ((wc: unknown, permission: string, origin: string) => boolean) | undefined;
    } = {
      request: undefined,
      check: undefined,
    };

    const fakeSession = {
      setPermissionRequestHandler: (handler: typeof handlers.request) => {
        handlers.request = handler;
      },
      setPermissionCheckHandler: (handler: typeof handlers.check) => {
        handlers.check = handler;
      },
    };

    configurePaplibaWorkbenchSession({
      session: fakeSession as never,
    });

    assert.isTrue(isConfiguredPaplibaWorkbenchSession(fakeSession));
    assert.isDefined(handlers.request);
    assert.isDefined(handlers.check);

    const request = (permission: string, details: Record<string, unknown>) => {
      let granted: boolean | null = null;
      handlers.request?.(
        {},
        permission,
        (allowed) => {
          granted = allowed;
        },
        details,
      );
      return granted;
    };

    assert.strictEqual(
      request("clipboard-sanitized-write", { securityOrigin: "http://127.0.0.1:53124" }),
      true,
    );
    assert.strictEqual(
      request("clipboard-read", { securityOrigin: "http://localhost:53124" }),
      true,
    );
    assert.strictEqual(request("media", { securityOrigin: "http://127.0.0.1:53124" }), false);
    assert.strictEqual(
      request("openExternal", { securityOrigin: "http://127.0.0.1:53124" }),
      false,
    );
    assert.strictEqual(request("clipboard-read", { securityOrigin: "https://example.com" }), false);

    assert.isTrue(handlers.check?.({}, "notifications", "http://127.0.0.1:53124"));
    assert.isFalse(handlers.check?.({}, "media", "http://127.0.0.1:53124"));
    assert.isFalse(handlers.check?.({}, "notifications", "https://example.com"));
  });
});
