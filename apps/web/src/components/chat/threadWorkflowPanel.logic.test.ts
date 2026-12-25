import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { useClosedViewStore } from "../../closedViewStore";
import { selectActiveRightPanelSurface, useRightPanelStore } from "../../rightPanelStore";
import { selectThreadWorkflowState, useThreadWorkflowStore } from "../../threadWorkflowStore";
import {
  buildThreadWorkflowTree,
  countWorkflowDescendants,
  workflowAccentColor,
} from "./threadWorkflowPanel.logic";

const refA = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-A"));
const refB = scopeThreadRef("env-1" as EnvironmentId, ThreadId.make("thread-B"));

function makeSubagentRow(
  overrides: Partial<ThreadSubagentOverviewRow> & { readonly key: string },
): ThreadSubagentOverviewRow {
  return {
    depth: 0,
    parentThreadId: ThreadId.make("thread-A"),
    childThreadId: null,
    subagent: null,
    rawSubagent: null,
    childShell: null,
    workflowGroup: null,
    stopTarget: null,
    status: "completed",
    active: false,
    subtreeActive: false,
    childCount: 0,
    startedAt: null,
    completedAt: null,
    updatedAt: null,
    sortTimeMs: 0,
    ...overrides,
  };
}

beforeEach(() => {
  useThreadWorkflowStore.setState({ byThreadKey: {} });
  useClosedViewStore.setState({ entries: [] });
  useRightPanelStore.setState({
    byThreadKey: {},
    threadPanelVisibilityByThreadKey: {},
    terminalObservationsByThreadKey: {},
    userActionRevisionByThreadKey: {},
    closeRevisionByThreadKey: {},
  });
});

describe("threadWorkflowPanel.logic", () => {
  it("defaults to a single root box carrying the chat title", () => {
    const tree = buildThreadWorkflowTree({
      threadTitle: "Mara Sterling episodes 19-22",
      fallbackTitle: "New thread",
      threadActive: false,
      subagentRows: [],
      customNodes: [],
      resolveSubagentTitle: () => "Subagent",
    });

    expect(tree).toEqual({
      id: "root",
      kind: "root",
      title: "Mara Sterling episodes 19-22",
      status: "idle",
      colorIndex: 0,
      children: [],
    });
    expect(countWorkflowDescendants(tree)).toBe(0);
  });

  it("falls back to the fallback title when thread title is empty", () => {
    const tree = buildThreadWorkflowTree({
      threadTitle: "   ",
      fallbackTitle: "New thread",
      threadActive: true,
      subagentRows: [],
      customNodes: [],
      resolveSubagentTitle: () => "Subagent",
    });

    expect(tree.title).toBe("New thread");
    expect(tree.status).toBe("running");
  });

  it("branches nested subagents and custom nodes under the root box", () => {
    const childThreadId = ThreadId.make("child-1");
    const grandChildId = ThreadId.make("child-2");
    const tree = buildThreadWorkflowTree({
      threadTitle: "Main chat",
      fallbackTitle: "New thread",
      threadActive: true,
      subagentRows: [
        makeSubagentRow({
          key: "sub-1",
          depth: 0,
          childThreadId,
          status: "running",
          active: true,
          subtreeActive: true,
        }),
        makeSubagentRow({
          key: "sub-2",
          depth: 1,
          parentThreadId: childThreadId,
          childThreadId: grandChildId,
          status: "failed",
        }),
      ],
      customNodes: [
        { id: "n1", parentId: null, title: "Episode 19", status: "todo", colorIndex: 1 },
        { id: "n2", parentId: "n1", title: "Audio QA", status: "done", colorIndex: 2 },
      ],
      resolveSubagentTitle: (row) => (row.key === "sub-1" ? "Worker A" : "Helper B"),
    });

    expect(tree.children).toHaveLength(2);
    expect(tree.children[0]?.title).toBe("Worker A");
    expect(tree.children[0]?.status).toBe("running");
    expect(tree.children[0]?.children[0]?.title).toBe("Helper B");
    expect(tree.children[0]?.children[0]?.status).toBe("error");
    expect(tree.children[1]?.title).toBe("Episode 19");
    expect(tree.children[1]?.children[0]?.title).toBe("Audio QA");
    expect(countWorkflowDescendants(tree)).toBe(4);
  });

  it("cycles chart accent variables cleanly", () => {
    expect(workflowAccentColor(0)).toBe("var(--chart-1)");
    expect(workflowAccentColor(5)).toBe("var(--chart-6)");
    expect(workflowAccentColor(6)).toBe("var(--chart-1)");
  });
});

describe("threadWorkflowStore + rightPanelStore integration", () => {
  it("isolates custom workflow nodes per thread and supports subtree deletion", () => {
    const store = useThreadWorkflowStore.getState();
    const ep19 = store.addNode(refA, { title: "Episode 19" });
    expect(ep19).not.toBeNull();
    const qa = store.addNode(refA, { parentId: ep19, title: "Visual QA" });
    expect(qa).not.toBeNull();
    store.addNode(refB, { title: "Other chat step" });

    store.cycleNodeStatus(refA, ep19!);
    store.renameNode(refA, qa!, "Audio QA");

    const stateA = selectThreadWorkflowState(useThreadWorkflowStore.getState().byThreadKey, refA);
    expect(stateA.nodes).toHaveLength(2);
    expect(stateA.nodes[0]?.status).toBe("in_progress");
    expect(stateA.nodes[1]?.title).toBe("Audio QA");

    store.removeNode(refA, ep19!);
    expect(
      selectThreadWorkflowState(useThreadWorkflowStore.getState().byThreadKey, refA).nodes,
    ).toEqual([]);
    expect(
      selectThreadWorkflowState(useThreadWorkflowStore.getState().byThreadKey, refB).nodes,
    ).toHaveLength(1);
  });

  it("opens workflow surface in rightPanelStore and cleans up workflow nodes on thread removal", () => {
    useThreadWorkflowStore.getState().addNode(refA, { title: "Draft step" });
    useRightPanelStore.getState().open(refA, "workflow");

    expect(selectActiveRightPanelSurface(useRightPanelStore.getState().byThreadKey, refA)).toEqual({
      id: "workflow",
      kind: "workflow",
    });

    useRightPanelStore.getState().closeSurface(refA, "workflow");
    expect(useClosedViewStore.getState().entries[0]).toMatchObject({
      kind: "panel-tab",
      surface: { id: "workflow", kind: "workflow" },
    });

    useRightPanelStore.getState().removeThread(refA);
    expect(
      selectThreadWorkflowState(useThreadWorkflowStore.getState().byThreadKey, refA).nodes,
    ).toEqual([]);
  });
});
