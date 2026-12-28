import { assert, describe, it } from "vite-plus/test";

import {
  buildPaplibaWorkbenchEmbedUrl,
  filterLocalWorkbenchProjects,
  isPaplibaWorkbenchToggleShortcut,
  resolvePaplibaWorkbenchEmbedMode,
  selectInitialWorkbenchWorkspace,
} from "./PaplibaWorkbenchPage.logic";

describe("PaplibaWorkbenchPage.logic", () => {
  it("selects webview on Electron, browser-only on web, and none for non-loopback URLs", () => {
    const url = "http://127.0.0.1:53124/#token=secret";
    assert.strictEqual(
      resolvePaplibaWorkbenchEmbedMode({ isElectron: true, workbenchUrl: url }),
      "webview",
    );
    assert.strictEqual(
      resolvePaplibaWorkbenchEmbedMode({ isElectron: false, workbenchUrl: url }),
      "browser-only",
    );
    assert.strictEqual(
      resolvePaplibaWorkbenchEmbedMode({
        isElectron: true,
        workbenchUrl: "https://example.com",
      }),
      "none",
    );
    assert.strictEqual(
      resolvePaplibaWorkbenchEmbedMode({ isElectron: true, workbenchUrl: null }),
      "none",
    );
  });

  it("matches Mod+Alt+W cleanly per platform", () => {
    assert.isTrue(
      isPaplibaWorkbenchToggleShortcut(
        { metaKey: true, ctrlKey: false, altKey: true, shiftKey: false, code: "KeyW", key: "∑" },
        true,
      ),
    );
    assert.isTrue(
      isPaplibaWorkbenchToggleShortcut(
        { metaKey: false, ctrlKey: true, altKey: true, shiftKey: false, code: "KeyW", key: "w" },
        false,
      ),
    );
    assert.isFalse(
      isPaplibaWorkbenchToggleShortcut(
        { metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, code: "KeyW", key: "w" },
        true,
      ),
    );
  });

  it("filters local non-scratch projects and picks initial workspace with clear precedence", () => {
    const localProjects = filterLocalWorkbenchProjects(
      [
        {
          id: "1",
          title: "No project",
          workspaceRoot: "/Users/sunny/.sunnycode/scratch",
          environmentId: "env-local",
        },
        {
          id: "2",
          title: "t3code",
          workspaceRoot: "/Users/sunny/code/t3code",
          environmentId: "env-local",
        },
        {
          id: "3",
          title: "papliba-workbench",
          workspaceRoot: "/Users/sunny/code/papliba-workbench",
          environmentId: "env-local",
        },
        {
          id: "4",
          title: "remote-only",
          workspaceRoot: "/srv/remote",
          environmentId: "env-remote",
        },
      ],
      "env-local",
    );

    assert.deepStrictEqual(
      localProjects.map((p) => p.title),
      ["papliba-workbench", "t3code"],
    );

    assert.strictEqual(
      selectInitialWorkbenchWorkspace({
        requestedWorkspace: "/Users/sunny/code/t3code",
        runningWorkspace: "/Users/sunny/code/papliba-workbench",
        projects: localProjects,
      }),
      "/Users/sunny/code/t3code",
    );

    assert.strictEqual(
      selectInitialWorkbenchWorkspace({
        runningWorkspace: "/Users/sunny/code/t3code",
        projects: localProjects,
      }),
      "/Users/sunny/code/t3code",
    );

    assert.strictEqual(
      selectInitialWorkbenchWorkspace({
        projects: localProjects,
      }),
      "/Users/sunny/code/papliba-workbench",
    );
  });

  it("builds loopback embed URL with host/threadId query params while preserving fragment token", () => {
    const base = "http://127.0.0.1:53124/#token=secret-token";
    assert.strictEqual(
      buildPaplibaWorkbenchEmbedUrl({ baseUrl: base, host: "t3code", threadId: "thr_abc-123" }),
      "http://127.0.0.1:53124/?host=t3code&threadId=thr_abc-123#token=secret-token",
    );
    assert.strictEqual(
      buildPaplibaWorkbenchEmbedUrl({ baseUrl: base, host: "t3code", threadId: null }),
      "http://127.0.0.1:53124/?host=t3code#token=secret-token",
    );
    assert.strictEqual(
      buildPaplibaWorkbenchEmbedUrl({
        baseUrl: "https://example.com/#token=nope",
        host: "t3code",
        threadId: "thr_1",
      }),
      null,
    );
  });
});
