import { assert, describe, it } from "vite-plus/test";

import {
  VOICE_COMMANDER_DEFAULT_WIDTH,
  VOICE_COMMANDER_MAX_WIDTH,
  VOICE_COMMANDER_MIN_WIDTH,
  clampVoiceCommanderWidth,
  isVoiceCommanderToggleShortcut,
  resolveVoiceCommanderEmbedMode,
} from "./VoiceCommanderDock.logic";

describe("VoiceCommanderDock.logic", () => {
  it("clamps dock width within min, max, and viewport bounds", () => {
    assert.strictEqual(clampVoiceCommanderWidth(100), VOICE_COMMANDER_MIN_WIDTH);
    assert.strictEqual(clampVoiceCommanderWidth(1200), VOICE_COMMANDER_MAX_WIDTH);
    assert.strictEqual(clampVoiceCommanderWidth(600, 900), 460);
    assert.strictEqual(clampVoiceCommanderWidth(Number.NaN), VOICE_COMMANDER_DEFAULT_WIDTH);
  });

  it("selects webview on Electron, iframe on localhost web, and blocks non-loopback hosts", () => {
    const hubUrl = "http://localhost:4499/#t=token";
    assert.strictEqual(
      resolveVoiceCommanderEmbedMode({ isElectron: true, pageHostname: "app", hubUrl }),
      "webview",
    );
    assert.strictEqual(
      resolveVoiceCommanderEmbedMode({ isElectron: false, pageHostname: "localhost", hubUrl }),
      "iframe",
    );
    assert.strictEqual(
      resolveVoiceCommanderEmbedMode({ isElectron: false, pageHostname: "127.0.0.1", hubUrl }),
      "iframe",
    );
    assert.strictEqual(
      resolveVoiceCommanderEmbedMode({
        isElectron: false,
        pageHostname: "app.t3.codes",
        hubUrl,
      }),
      "remote-blocked",
    );
    assert.strictEqual(
      resolveVoiceCommanderEmbedMode({
        isElectron: true,
        pageHostname: "app",
        hubUrl: "https://example.com",
      }),
      "none",
    );
  });

  it("matches Mod+Alt+V cleanly per platform", () => {
    assert.isTrue(
      isVoiceCommanderToggleShortcut(
        { metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, code: "KeyV", key: "√" },
        true,
      ),
    );
    assert.isTrue(
      isVoiceCommanderToggleShortcut(
        { metaKey: false, ctrlKey: true, altKey: true, shiftKey: false, code: "KeyV", key: "v" },
        false,
      ),
    );
    assert.isFalse(
      isVoiceCommanderToggleShortcut(
        { metaKey: true, ctrlKey: false, altKey: false, shiftKey: true, code: "KeyV", key: "V" },
        true,
      ),
    );
  });
});
