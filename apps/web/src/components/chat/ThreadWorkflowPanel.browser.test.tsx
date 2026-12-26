import "~/index.css";

import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ThreadWorkflowCanvas } from "./ThreadWorkflowPanel";
import { buildThreadWorkflowTree, type WorkflowDiagramNode } from "./threadWorkflowPanel.logic";
import type { WorkflowSplitCheckTarget } from "./threadWorkflowSplit.logic";

const noop = () => {};

function withSunnyDarkTheme(): Disposable {
  const root = document.documentElement;
  const previousDark = root.classList.contains("dark");
  const previousThemeId = root.dataset.themeId;
  const overrides = {
    "--app-theme-canvas": "#000000",
    "--app-theme-surface": "#030503",
    "--app-theme-text": "#00f03c",
    "--app-theme-border": "#003b0c",
    "--app-theme-accent": "#00ff41",
    "--app-theme-focus": "#00ff41",
  } as const;

  root.classList.add("dark");
  root.dataset.themeId = "sunny-hq";
  for (const [name, value] of Object.entries(overrides)) {
    root.style.setProperty(name, value);
  }

  return {
    [Symbol.dispose]() {
      if (!previousDark) root.classList.remove("dark");
      if (previousThemeId === undefined) delete root.dataset.themeId;
      else root.dataset.themeId = previousThemeId;
      for (const name of Object.keys(overrides)) {
        root.style.removeProperty(name);
      }
    },
  };
}

describe("ThreadWorkflowCanvas", () => {
  it("renders a single centered chat card with the theme accent top bar", async () => {
    using _theme = withSunnyDarkTheme();
    await page.viewport(640, 480);

    const tree = buildThreadWorkflowTree({
      threadTitle: "Channel purpose question",
      fallbackTitle: "New thread",
      threadActive: false,
      subagentRows: [],
      customNodes: [],
      resolveSubagentTitle: () => "Subagent",
    });

    await using _screen = await render(
      <div className="h-[480px] w-[640px] bg-background text-foreground">
        <ThreadWorkflowCanvas
          tree={tree}
          hasCustomNodes={false}
          onAddNode={noop}
          onRenameNode={noop}
          onCycleNodeStatus={noop}
          onRemoveNode={noop}
          onResetCustomNodes={noop}
          onOpenThread={noop}
        />
      </div>,
    );

    const rootNode = document.querySelector<HTMLElement>('[data-workflow-node="root"]');
    expect(rootNode).not.toBeNull();
    expect(rootNode!.textContent?.trim()).toBe("Channel purpose question");

    const style = getComputedStyle(rootNode!);
    expect(style.borderTopWidth).toBe("3px");
    expect(style.borderTopColor).toBe("rgb(0, 255, 65)");

    const panel = document.querySelector<HTMLElement>('[data-testid="thread-workflow-panel"]');
    const panelRect = panel!.getBoundingClientRect();
    const nodeRect = rootNode!.getBoundingClientRect();
    expect(
      Math.abs(nodeRect.left + nodeRect.width / 2 - (panelRect.left + panelRect.width / 2)),
    ).toBeLessThanOrEqual(4);
    expect(
      Math.abs(nodeRect.top + nodeRect.height / 2 - (panelRect.top + panelRect.height / 2)),
    ).toBeLessThanOrEqual(4);
  });

  it("uses the dark chart palette on child branch cards", async () => {
    using _theme = withSunnyDarkTheme();
    await page.viewport(960, 560);

    const tree = buildThreadWorkflowTree({
      threadTitle: "Channel purpose question",
      fallbackTitle: "New thread",
      threadActive: false,
      subagentRows: [],
      customNodes: [
        { id: "ep19", parentId: null, title: "China's BEST Fusion", status: "todo", colorIndex: 1 },
        { id: "ep20", parentId: null, title: "Svalbard Seed Vault", status: "todo", colorIndex: 2 },
        {
          id: "ep21",
          parentId: null,
          title: "Bharatiya Antariksh Station",
          status: "todo",
          colorIndex: 3,
        },
      ],
      resolveSubagentTitle: () => "Subagent",
    });

    await using _screen = await render(
      <div className="h-[560px] w-[960px] bg-background text-foreground">
        <ThreadWorkflowCanvas
          tree={tree}
          hasCustomNodes
          onAddNode={noop}
          onRenameNode={noop}
          onCycleNodeStatus={noop}
          onRemoveNode={noop}
          onResetCustomNodes={noop}
          onOpenThread={noop}
        />
      </div>,
    );

    const firstEl = document.querySelector<HTMLElement>('[data-workflow-node="ep19"]');
    const secondEl = document.querySelector<HTMLElement>('[data-workflow-node="ep20"]');
    const thirdEl = document.querySelector<HTMLElement>('[data-workflow-node="ep21"]');

    expect(getComputedStyle(firstEl!).borderTopColor).toBe("rgb(45, 212, 191)");
    expect(getComputedStyle(secondEl!).borderTopColor).toBe("rgb(251, 191, 36)");
    expect(getComputedStyle(thirdEl!).borderTopColor).toBe("rgb(192, 132, 252)");
  });

  it("triggers workflow-level and per-subagent AI split checks without opening the subagent card", async () => {
    using _theme = withSunnyDarkTheme();
    await page.viewport(960, 560);

    const subThreadId = ThreadId.make("child-zagros");
    const checkThreadId = ThreadId.make("split-check-1");
    const subNode: WorkflowDiagramNode = {
      id: "subagent:thread:child-zagros",
      kind: "subagent",
      title: "Build Zagros terrain, chars & FX",
      status: "running",
      colorIndex: 1,
      targetThreadId: subThreadId,
      children: [],
    };
    const subNode2: WorkflowDiagramNode = {
      id: "subagent:thread:child-aircraft",
      kind: "subagent",
      title: "Build aircraft & ordnance assets",
      status: "running",
      colorIndex: 2,
      targetThreadId: ThreadId.make("child-aircraft"),
      children: [],
    };
    const subNode3: WorkflowDiagramNode = {
      id: "subagent:thread:child-director",
      kind: "subagent",
      title: "Build 4-shot sequence director",
      status: "running",
      colorIndex: 3,
      targetThreadId: ThreadId.make("child-director"),
      children: [],
    };
    const tree: WorkflowDiagramNode = {
      id: "root",
      kind: "root",
      title: "OpenBlender",
      status: "running",
      colorIndex: 0,
      children: [subNode2, subNode, subNode3],
    };

    const requested: WorkflowSplitCheckTarget[] = [];
    const openedThreads: ThreadId[] = [];
    const openedChecks: ThreadId[] = [];

    await using _screen = await render(
      <div className="h-[560px] w-[960px] bg-background text-foreground">
        <ThreadWorkflowCanvas
          tree={tree}
          hasCustomNodes={false}
          onAddNode={noop}
          onRenameNode={noop}
          onCycleNodeStatus={noop}
          onRemoveNode={noop}
          onResetCustomNodes={noop}
          onOpenThread={(id) => openedThreads.push(id)}
          splitCheckEnabled
          splitCheckModelLabel="Gemini Helium · Medium"
          splitChecksByKey={{
            workflow: {
              status: "completed",
              threadId: checkThreadId,
              summary: "Verdict: Split triggered",
            },
            [subNode2.id]: {
              status: "running",
              threadId: ThreadId.make("split-check-2"),
            },
          }}
          onRequestSplitCheck={(target) => requested.push(target)}
          onOpenSplitCheck={(id) => openedChecks.push(id)}
        />
      </div>,
    );

    const topButton = document.querySelector<HTMLButtonElement>(
      '[data-workflow-split-action="workflow"]',
    );
    expect(topButton).not.toBeNull();
    topButton!.click();
    expect(requested).toEqual([{ scope: "workflow" }]);

    const topResultButton = document.querySelector<HTMLButtonElement>(
      '[data-workflow-split-view="workflow"]',
    );
    expect(topResultButton).not.toBeNull();
    topResultButton!.click();
    expect(openedChecks).toEqual([checkThreadId]);

    const subSplitButton = document.querySelector<HTMLButtonElement>(
      `[data-workflow-split-action="${subNode.id}"]`,
    );
    expect(subSplitButton).not.toBeNull();
    subSplitButton!.click();
    expect(requested).toEqual([{ scope: "workflow" }, { scope: "node", node: subNode }]);
    expect(openedThreads).toEqual([]);
  });
});
