import { MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { WorkflowDiagramNode } from "./threadWorkflowPanel.logic";
import {
  buildWorkflowSplitCheckPrompt,
  buildWorkflowSplitCheckTitle,
  deriveWorkflowSplitCheckView,
  formatWorkflowSplitModelLabel,
  resolveWorkflowSplitForkSourceThreadId,
  resolveWorkflowSplitModelSelection,
} from "./threadWorkflowSplit.logic";

const NOW = Date.parse("2026-12-26T00:00:00.000Z");

function makeProvider(
  driver: string,
  models: ServerProvider["models"],
  overrides?: Partial<ServerProvider>,
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: "1.5.22",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-26T00:00:00.000Z",
    models,
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

describe("threadWorkflowSplit.logic", () => {
  it("prefers Antigravity Helium at medium effort when available", () => {
    const antigravity = makeProvider("antigravity", [
      { slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false, capabilities: null },
      { slug: "gemini-helium", name: "Gemini Helium", isCustom: false, capabilities: null },
    ]);

    const selection = resolveWorkflowSplitModelSelection({
      providers: [antigravity],
      now: NOW,
    });

    expect(selection).toEqual({
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-helium",
      options: [{ id: "thought_level", value: "medium" }],
    });
    expect(formatWorkflowSplitModelLabel(selection, [antigravity])).toBe("Gemini Helium · Medium");
  });

  it("falls back from Helium to Neon medium when Helium quota is exhausted", () => {
    const antigravity = makeProvider(
      "antigravity",
      [
        { slug: "gemini-helium", name: "Gemini Helium", isCustom: false, capabilities: null },
        { slug: "gemini-4-neon", name: "Gemini 4 Neon", isCustom: false, capabilities: null },
      ],
      {
        usageLimits: {
          checkedAt: "2026-12-26T00:00:00.000Z",
          windows: [
            {
              id: "gemini-helium-5h",
              kind: "session",
              label: "Helium",
              usedPercent: 100,
              resetsAt: "2026-12-26T05:00:00.000Z",
              modelIds: ["gemini-helium"],
            },
          ],
        },
      },
    );

    const selection = resolveWorkflowSplitModelSelection({
      providers: [antigravity],
      now: NOW,
    });

    expect(selection).toEqual({
      instanceId: ProviderInstanceId.make("antigravity"),
      model: "gemini-4-neon",
      options: [{ id: "thought_level", value: "medium" }],
    });
    expect(formatWorkflowSplitModelLabel(selection, [antigravity])).toBe("Gemini 4 Neon · Medium");
  });

  it("falls back to the thread provider with medium reasoning when Antigravity is unavailable", () => {
    const claude = makeProvider("claudeAgent", [
      {
        slug: "claude-sonnet-5-6",
        name: "Claude Sonnet 5.6",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "effort",
              label: "Reasoning",
              type: "select",
              role: "reasoning",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium" },
                { id: "high", label: "High" },
              ],
            },
          ],
        },
      },
    ]);

    const selection = resolveWorkflowSplitModelSelection({
      providers: [claude],
      fallbackSelection: {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet-5-6",
        options: [{ id: "effort", value: "high" }],
      },
      now: NOW,
    });

    expect(selection).toEqual({
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-sonnet-5-6",
      options: [{ id: "effort", value: "medium" }],
    });
  });

  it("resolves fork source to root thread when viewing a subagent thread", () => {
    const rootId = ThreadId.make("root-thread");
    const subId = ThreadId.make("sub-thread");
    const rootShell = {
      id: rootId,
      lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: rootId },
      delegatedFrom: undefined,
    };
    const subShell = {
      id: subId,
      lineage: {
        parentThreadId: rootId,
        relationshipToParent: "subagent" as const,
        rootThreadId: rootId,
      },
      delegatedFrom: undefined,
    };

    expect(
      resolveWorkflowSplitForkSourceThreadId({
        currentThreadId: subId,
        currentShell: subShell,
        readShell: (id) => (id === rootId ? rootShell : null),
      }),
    ).toBe(rootId);
  });

  it("builds targeted split prompts for provider-native vs app-owned subagents and whole workflows", () => {
    const rootId = ThreadId.make("thread-root");
    const childA = ThreadId.make("thread-child-a");
    const childB = ThreadId.make("thread-child-b");
    const nativeNode: WorkflowDiagramNode = {
      id: "subagent:thread:child-a",
      kind: "subagent",
      title: "Build Zagros terrain, chars & FX",
      status: "running",
      colorIndex: 1,
      targetThreadId: childA,
      parentThreadId: rootId,
      origin: "provider_native",
      promptPreview: "Create Zagros terrain mesh, character rigs, and explosion FX.",
      children: [],
    };
    const appOwnedNode: WorkflowDiagramNode = {
      id: "subagent:thread:child-b",
      kind: "subagent",
      title: "Build aircraft & ordnance assets",
      status: "running",
      colorIndex: 2,
      targetThreadId: childB,
      parentThreadId: rootId,
      origin: "app_owned",
      children: [],
    };
    const tree: WorkflowDiagramNode = {
      id: "root",
      kind: "root",
      title: "OpenBlender",
      status: "running",
      colorIndex: 0,
      children: [nativeNode, appOwnedNode],
    };

    const nativePrompt = buildWorkflowSplitCheckPrompt({
      target: { scope: "node", node: nativeNode },
      rootThreadId: rootId,
      rootTitle: "OpenBlender",
      rootStatus: "running",
      tree,
    });
    expect(nativePrompt).toContain(`threadId: ${childA}`);
    expect(nativePrompt).toContain("read-only provider-native subagent");
    expect(nativePrompt).toContain("Build aircraft & ordnance assets");
    expect(nativePrompt).toContain("t3_thread_read");

    const appOwnedPrompt = buildWorkflowSplitCheckPrompt({
      target: { scope: "node", node: appOwnedNode },
      rootThreadId: rootId,
      rootTitle: "OpenBlender",
      rootStatus: "running",
      tree,
    });
    expect(appOwnedPrompt).toContain("sendable delegated subagent");

    const workflowPrompt = buildWorkflowSplitCheckPrompt({
      target: { scope: "workflow" },
      rootThreadId: rootId,
      rootTitle: "OpenBlender",
      rootStatus: "running",
      tree,
    });
    expect(workflowPrompt).toContain("Currently running subagents to inspect:");
    expect(workflowPrompt).toContain("Build Zagros terrain, chars & FX");
    expect(workflowPrompt).toContain("Build aircraft & ordnance assets");
    expect(buildWorkflowSplitCheckTitle({ scope: "node", node: nativeNode }, "OpenBlender")).toBe(
      "Split check: Build Zagros terrain, chars & FX",
    );
  });

  it("derives live check views from analyzer thread shells", () => {
    const checkThreadId = ThreadId.make("check-1");
    const updatedAt = DateTime.makeUnsafe("2026-12-26T00:01:00.000Z");

    expect(
      deriveWorkflowSplitCheckView({ isLaunching: true, threadId: undefined, shell: undefined }),
    ).toEqual({ status: "launching" });

    expect(
      deriveWorkflowSplitCheckView({
        isLaunching: false,
        threadId: checkThreadId,
        shell: {
          status: "running",
          activeRunId: RunId.make("run-1"),
          latestRunId: RunId.make("run-1"),
          lastError: null,
          latestVisibleMessage: null,
        },
      }),
    ).toEqual({ status: "running", threadId: checkThreadId });

    expect(
      deriveWorkflowSplitCheckView({
        isLaunching: false,
        threadId: checkThreadId,
        shell: {
          status: "completed",
          activeRunId: null,
          latestRunId: RunId.make("run-1"),
          lastError: null,
          latestVisibleMessage: {
            id: MessageId.make("msg-1"),
            role: "assistant",
            text: "**Verdict: Split triggered**\nSteered OpenBlender to separate chars and FX.",
            updatedAt,
          },
        },
      }),
    ).toEqual({
      status: "completed",
      threadId: checkThreadId,
      summary: "Verdict: Split triggered",
    });
  });
});
