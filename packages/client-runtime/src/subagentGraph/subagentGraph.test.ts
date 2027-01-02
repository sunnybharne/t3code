import { EnvironmentId, NodeId, ProjectId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2Subagent,
  OrchestrationV2ThreadShell,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { deriveThreadSubagentsOverview } from "../state/threadSubagents.ts";
import {
  adaptThreadSubagentsToGraphInput,
  mapOrchestrationStatusToGraphStatus,
} from "./adapter.ts";
import {
  buildSubagentGraphData,
  findShortestSubagentPath,
  formatGraphDuration,
  getConnectedSubagentNodes,
} from "./graphData.ts";
import {
  computeFitSubagentCamera,
  createDefaultSubagentCamera,
  disperseSubagentNodesZ,
  projectSubagentWorldPoint,
  screenDeltaToWorld3D,
  screenToWorld2D,
  stepSubagentPhysics,
} from "./physics.ts";
import {
  DEFAULT_SUBAGENT_GRAPH_SETTINGS,
  hashString,
  mixColors,
  parseColorToRgb,
  relativeLuminance,
  resolveStaticSubagentGraphTheme,
  rgba,
  rgbToHex,
  sanitizeSubagentGraphSettings,
  SUBAGENT_GRAPH_THEME_LIST,
  SUBAGENT_GRAPH_THEMES,
  tryParseColorToRgb,
  type SubagentGraphLayoutMode,
  type SubagentGraphThemeId,
} from "./themes.ts";
import type { SubagentGraphItem, SubagentGraphStatus, SubagentGraphSummary } from "./types.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

function makeItem(
  overrides: Partial<SubagentGraphItem> & { readonly id: string; readonly label: string },
): SubagentGraphItem {
  const status = overrides.status ?? "running";
  const startedAt = overrides.startedAt ?? 10_000;
  return {
    parentId: null,
    status,
    rawStatus: status === "done" ? "completed" : status,
    isWorkflow: false,
    isRemote: false,
    remoteLabel: null,
    isForked: false,
    depth: 0,
    startedAt,
    endedAt: status === "running" ? null : startedAt + 5_000,
    lastActivityAt: overrides.lastActivityAt ?? startedAt + 2_000,
    childCount: 0,
    modelLabel: "GPT-5.4",
    branchLabel: null,
    stepLabel: status === "running" ? "Running" : "Done",
    shortStepLabel: status === "running" ? "Running" : "Done",
    previewText: null,
    failureText: status === "failed" ? "Failed" : null,
    attentionLabel: null,
    tags: [],
    childThreadId: null,
    remoteChild: null,
    canStop: status === "running",
    stopKey: status === "running" ? overrides.id : null,
    rowKey: overrides.id,
    ...overrides,
  };
}

function summarizeItems(items: readonly SubagentGraphItem[]): SubagentGraphSummary {
  let running = 0;
  let done = 0;
  let failed = 0;
  let stopped = 0;
  let earliestStartAt: number | null = null;
  for (const item of items) {
    if (item.status === "running") running += 1;
    else if (item.status === "done") done += 1;
    else if (item.status === "failed") failed += 1;
    else stopped += 1;
    if (earliestStartAt === null || item.startedAt < earliestStartAt) {
      earliestStartAt = item.startedAt;
    }
  }
  return {
    total: items.length,
    running,
    done,
    failed,
    stopped,
    earliestStartAt,
  };
}

function makeMultiWaveFixture() {
  const now = 90_000;
  const items: SubagentGraphItem[] = [
    makeItem({
      id: "w1-a",
      label: "Inspect Graph Renderer",
      status: "running",
      startedAt: 10_000,
      lastActivityAt: 88_000,
      childCount: 2,
      modelLabel: "Claude Opus 4.6",
      tags: ["renderer"],
    }),
    makeItem({
      id: "w1-b",
      label: "Build Theme Tokens",
      status: "done",
      startedAt: 12_000,
      endedAt: 35_000,
      lastActivityAt: 35_000,
      modelLabel: "GPT-5.4",
    }),
    makeItem({
      id: "w1-a-child-active",
      parentId: "w1-a",
      depth: 1,
      label: "Zeta Active Child",
      status: "running",
      startedAt: 13_000,
      lastActivityAt: 89_000,
      branchLabel: "feat/webgl-graph",
    }),
    makeItem({
      id: "w1-a-child-done",
      parentId: "w1-a",
      depth: 1,
      label: "Alpha Done Child",
      status: "done",
      startedAt: 14_000,
      endedAt: 40_000,
      lastActivityAt: 40_000,
    }),
    makeItem({
      id: "w2-a",
      label: "Build Physics Engine",
      status: "running",
      isForked: true,
      startedAt: 45_000,
      lastActivityAt: 89_500,
      modelLabel: "Gemini 3 Pro",
    }),
    makeItem({
      id: "w2-b",
      label: "Verify Remote Adapter",
      status: "failed",
      isRemote: true,
      remoteLabel: "Windows Rig",
      startedAt: 48_000,
      endedAt: 55_000,
      lastActivityAt: 55_000,
      failureText: "Timeout waiting for remote worker",
    }),
    makeItem({
      id: "w2-wf",
      label: "Release Verification Workflow",
      status: "running",
      isWorkflow: true,
      startedAt: 50_000,
      lastActivityAt: 89_800,
      childCount: 2,
    }),
    makeItem({
      id: "w2-wf-m1",
      parentId: "w2-wf",
      depth: 1,
      label: "Workflow Phase Lint",
      status: "done",
      startedAt: 51_000,
      endedAt: 60_000,
      lastActivityAt: 60_000,
      tags: ["Phase 1"],
    }),
    makeItem({
      id: "w2-wf-m2",
      parentId: "w2-wf",
      depth: 1,
      label: "Workflow Phase Bundle",
      status: "running",
      startedAt: 52_000,
      lastActivityAt: 89_900,
      tags: ["Phase 2"],
    }),
  ];
  return { now, items, summary: summarizeItems(items) };
}

function makeSubagentRecord(
  overrides: Omit<Partial<OrchestrationV2Subagent>, "id"> & { readonly id: string },
): OrchestrationV2Subagent {
  const { id, ...rest } = overrides;
  return {
    id: NodeId.make(id),
    threadId: ThreadId.make("thread-main"),
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("node-root"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("codex"),
    providerInstanceId: ProviderInstanceId.make("codex"),
    providerThreadId: null,
    childThreadId: ThreadId.make(`thread-child-${id}`),
    nativeTaskRef: null,
    prompt: `Prompt for ${id}`,
    title: `Worker ${id}`,
    model: "gpt-5.4",
    status: "running",
    result: null,
    startedAt: at("2026-06-20T00:00:00.000Z"),
    completedAt: null,
    updatedAt: at("2026-06-20T00:00:05.000Z"),
    ...rest,
  };
}

function makeThreadShell(overrides: {
  readonly id: ThreadId;
  readonly parentThreadId: ThreadId;
  readonly rootThreadId: ThreadId;
  readonly title: string;
  readonly status?: "idle" | "running" | "queued" | "error";
  readonly activityRunStatus?: "preparing" | "starting" | "running" | "waiting" | null;
  readonly branch?: string | null;
  readonly relationshipToParent?: "subagent" | "fork";
  readonly tags?: ReadonlyArray<string>;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}): OrchestrationV2ThreadShell {
  const created = at(overrides.createdAt ?? "2026-06-20T00:00:00.000Z");
  const updated = at(overrides.updatedAt ?? "2026-06-20T00:00:10.000Z");
  return {
    id: overrides.id,
    projectId: ProjectId.make("project-1"),
    title: overrides.title,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-5.4",
      options: [],
    },
    branch: overrides.branch ?? null,
    worktreePath: null,
    lineage: {
      rootThreadId: overrides.rootThreadId,
      parentThreadId: overrides.parentThreadId,
      relationshipToParent: overrides.relationshipToParent ?? "subagent",
    },
    forkedFrom: null,
    status: overrides.status ?? "idle",
    activityRunStatus: overrides.activityRunStatus ?? null,
    activityRunStartedAt: overrides.activityRunStatus ? created : null,
    latestRunRequestedAt: null,
    latestRunStartedAt: null,
    latestRunCompletedAt: null,
    tags: overrides.tags ?? [],
    createdAt: created,
    updatedAt: updated,
  } as unknown as OrchestrationV2ThreadShell;
}

describe("subagentGraph themes, color parsing & settings sanitization", () => {
  it("exposes all 8 curated palettes with nebula-violet 3D default and t3-adaptive", () => {
    expect(SUBAGENT_GRAPH_THEME_LIST).toHaveLength(8);
    expect(Object.keys(SUBAGENT_GRAPH_THEMES)).toHaveLength(8);
    expect(DEFAULT_SUBAGENT_GRAPH_SETTINGS.themeId).toBe("nebula-violet");
    expect(DEFAULT_SUBAGENT_GRAPH_SETTINGS.is3d).toBe(true);
    expect(SUBAGENT_GRAPH_THEMES["t3-adaptive"]).toBeDefined();
    expect(SUBAGENT_GRAPH_THEME_LIST.some((theme) => theme.id === "t3-adaptive")).toBe(true);

    for (const palette of SUBAGENT_GRAPH_THEME_LIST) {
      expect(SUBAGENT_GRAPH_THEMES[palette.id]).toBe(palette);
      expect(palette.clusterPalette.length).toBeGreaterThanOrEqual(4);
      expect(tryParseColorToRgb(palette.bgTop)).not.toBeNull();
      expect(tryParseColorToRgb(palette.nodeRunning)).not.toBeNull();
      expect(tryParseColorToRgb(palette.nodeDone)).not.toBeNull();
    }

    expect(resolveStaticSubagentGraphTheme("quantum-cyan").id).toBe("quantum-cyan");
    expect(resolveStaticSubagentGraphTheme("t3-adaptive").id).toBe("t3-adaptive");
    expect(resolveStaticSubagentGraphTheme("nonexistent" as SubagentGraphThemeId).id).toBe(
      "nebula-violet",
    );
  });

  it("parses hex, rgb, rgba, oklch, and color(srgb) strings and falls back safely on invalid inputs", () => {
    expect(parseColorToRgb("#0af")).toEqual({ r: 0, g: 170, b: 255 });
    expect(parseColorToRgb("#f08c")).toEqual({ r: 255, g: 0, b: 136 });
    expect(parseColorToRgb("#38bdf8")).toEqual({ r: 56, g: 189, b: 248 });
    expect(parseColorToRgb("#38BDF880")).toEqual({ r: 56, g: 189, b: 248 });

    expect(parseColorToRgb("rgb(56, 189, 248)")).toEqual({ r: 56, g: 189, b: 248 });
    expect(parseColorToRgb("rgba(56, 189, 248, 0.5)")).toEqual({ r: 56, g: 189, b: 248 });
    expect(parseColorToRgb("rgb(100% 50% 0% / 50%)")).toEqual({ r: 255, g: 128, b: 0 });

    expect(parseColorToRgb("oklch(0 0 0)")).toEqual({ r: 0, g: 0, b: 0 });
    expect(parseColorToRgb("oklch(1 0 0)")).toEqual({ r: 255, g: 255, b: 255 });
    const oklchRed = parseColorToRgb("oklch(62.8% 0.258 29.23deg)");
    expect(oklchRed.r).toBeGreaterThan(240);
    expect(oklchRed.g).toBeLessThan(20);
    expect(oklchRed.b).toBeLessThan(20);
    const oklchBlue = tryParseColorToRgb("oklch(0.7 0.15 240 / 0.8)");
    expect(oklchBlue).not.toBeNull();
    expect(oklchBlue!.b).toBeGreaterThan(oklchBlue!.r);
    const oklchNeutral = tryParseColorToRgb("oklch(50% 0 none)");
    expect(oklchNeutral).not.toBeNull();
    expect(oklchNeutral!.r).toBe(oklchNeutral!.g);
    expect(oklchNeutral!.g).toBe(oklchNeutral!.b);
    expect(tryParseColorToRgb("oklch(0.65 0.12 0.5turn)")).not.toBeNull();
    expect(tryParseColorToRgb("oklch(0.65 0.12 200grad)")).not.toBeNull();
    expect(tryParseColorToRgb("oklch(0.65 0.12 1.57rad)")).not.toBeNull();

    expect(parseColorToRgb("color(srgb 0.2 0.4 1)")).toEqual({ r: 51, g: 102, b: 255 });
    expect(parseColorToRgb("color(srgb 50% 100% 0% / 0.5)")).toEqual({ r: 128, g: 255, b: 0 });

    const fallback = { r: 148, g: 163, b: 184 };
    for (const invalid of [
      "",
      "not-a-color",
      "#12",
      "#gggggg",
      "rgb(10, 20)",
      "rgb(NaN, 0, 0)",
      "oklch(0.5 0.1)",
      "oklch(0.5 0.1 20deg / bad)",
      "color(display-p3 1 0 0)",
      "color(srgb 1 0)",
    ]) {
      expect(tryParseColorToRgb(invalid)).toBeNull();
      expect(parseColorToRgb(invalid)).toEqual(fallback);
    }
  });

  it("formats rgba, mixes colors, converts rgb/luminance, and hashes strings deterministically", () => {
    expect(rgba("#38bdf8", 0.5)).toBe("rgba(56, 189, 248, 0.5)");
    expect(rgba("#38bdf8", -1)).toBe("rgba(56, 189, 248, 0)");
    expect(rgba("#38bdf8", 2.5)).toBe("rgba(56, 189, 248, 1)");
    expect(rgba("#38bdf8", Number.NaN)).toBe("rgba(56, 189, 248, 1)");

    expect(mixColors("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(mixColors("#ff0000", "#0000ff", 0)).toBe("#ff0000");
    expect(mixColors("#ff0000", "#0000ff", 1)).toBe("#0000ff");
    expect(mixColors("#ff0000", "#0000ff", -0.5)).toBe("#ff0000");
    expect(mixColors("#ff0000", "#0000ff", 3)).toBe("#0000ff");
    expect(mixColors("#ff0000", "#0000ff", Number.NaN)).toBe("#ff0000");

    expect(rgbToHex({ r: 56, g: 189, b: 248 })).toBe("#38bdf8");
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 6);

    const h1 = hashString("agent:renderer");
    const h2 = hashString("agent:renderer");
    const h3 = hashString("agent:physics");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
    expect(Number.isInteger(h1)).toBe(true);
    expect(h1).toBeGreaterThanOrEqual(0);
    expect(h1).toBeLessThanOrEqual(0xffff_ffff);
  });

  it("sanitizes settings by clamping out-of-range numbers and rejecting invalid enums or types", () => {
    expect(sanitizeSubagentGraphSettings({})).toEqual(DEFAULT_SUBAGENT_GRAPH_SETTINGS);

    const clampedLow = sanitizeSubagentGraphSettings({
      glowIntensity: -5,
      nodeScale: 0.01,
      pulseSpeed: 0,
      pulseDensity: -3,
      linkOpacity: -1,
      repulsionForce: 0,
      linkDistance: 5,
      centerGravity: -2,
      physicsDamping: 0.05,
      clusterStrength: -4,
      fov3d: 50,
      depthFog3d: -0.5,
      labelFadeZoom: 0,
      arrowSize: 0.05,
    });
    expect(clampedLow.glowIntensity).toBe(0);
    expect(clampedLow.nodeScale).toBe(0.4);
    expect(clampedLow.pulseSpeed).toBe(0.1);
    expect(clampedLow.pulseDensity).toBe(0);
    expect(clampedLow.linkOpacity).toBe(0.02);
    expect(clampedLow.repulsionForce).toBe(0.1);
    expect(clampedLow.linkDistance).toBe(40);
    expect(clampedLow.centerGravity).toBe(0);
    expect(clampedLow.physicsDamping).toBe(0.4);
    expect(clampedLow.clusterStrength).toBe(0);
    expect(clampedLow.fov3d).toBe(240);
    expect(clampedLow.depthFog3d).toBe(0);
    expect(clampedLow.labelFadeZoom).toBe(0.05);
    expect(clampedLow.arrowSize).toBe(0.4);

    const clampedHigh = sanitizeSubagentGraphSettings({
      glowIntensity: 99,
      nodeScale: 99,
      pulseSpeed: 99,
      pulseDensity: 99,
      linkOpacity: 99,
      repulsionForce: 99,
      linkDistance: 9999,
      centerGravity: 99,
      physicsDamping: 99,
      clusterStrength: 99,
      fov3d: 9999,
      depthFog3d: 99,
      labelFadeZoom: 99,
      arrowSize: 99,
    });
    expect(clampedHigh.glowIntensity).toBe(3);
    expect(clampedHigh.nodeScale).toBe(2.5);
    expect(clampedHigh.pulseSpeed).toBe(4);
    expect(clampedHigh.pulseDensity).toBe(6);
    expect(clampedHigh.linkOpacity).toBe(1);
    expect(clampedHigh.repulsionForce).toBe(4);
    expect(clampedHigh.linkDistance).toBe(420);
    expect(clampedHigh.centerGravity).toBe(1.5);
    expect(clampedHigh.physicsDamping).toBe(0.99);
    expect(clampedHigh.clusterStrength).toBe(2.5);
    expect(clampedHigh.fov3d).toBe(1600);
    expect(clampedHigh.depthFog3d).toBe(1);
    expect(clampedHigh.labelFadeZoom).toBe(2);
    expect(clampedHigh.arrowSize).toBe(2.5);

    const invalid = sanitizeSubagentGraphSettings({
      is3d: "false",
      showWaveLinks: 0,
      themeId: "invalid-theme",
      layoutMode: "grid",
      colorMode: "rainbow",
      glowIntensity: Number.NaN,
      fov3d: Number.POSITIVE_INFINITY,
      nodeScale: "1.5",
    });
    expect(invalid).toEqual(DEFAULT_SUBAGENT_GRAPH_SETTINGS);

    const custom = sanitizeSubagentGraphSettings({
      is3d: false,
      layoutMode: "helix",
      colorMode: "clusters",
      themeId: "t3-adaptive",
      showWaveLinks: false,
      glowIntensity: 2.25,
    });
    expect(custom.is3d).toBe(false);
    expect(custom.layoutMode).toBe("helix");
    expect(custom.colorMode).toBe("clusters");
    expect(custom.themeId).toBe("t3-adaptive");
    expect(custom.showWaveLinks).toBe(false);
    expect(custom.glowIntensity).toBe(2.25);
  });
});

describe("subagentGraph topology, clustering, hierarchy, workflows & state preservation", () => {
  it("detects multi-wave clusters, builds main and cluster diamond hubs, connects nested children and workflows, and emits wave edges", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("nebula-violet");
    const model = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: "Claude Opus 4.6",
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    expect(model.clusters.map((cluster) => cluster.id)).toEqual(["wave-1", "wave-2"]);
    expect(model.clusters.map((cluster) => cluster.label)).toEqual(["Wave 1", "Wave 2"]);

    const mainNode = model.nodeMap.get("main");
    expect(mainNode).toBeDefined();
    expect(mainNode?.kind).toBe("hub");
    expect(mainNode?.shape).toBe("hex");
    expect(mainNode?.isHub).toBe(true);

    const wave1Hub = model.nodeMap.get("cluster:wave-1");
    const wave2Hub = model.nodeMap.get("cluster:wave-2");
    expect(wave1Hub?.kind).toBe("cluster");
    expect(wave1Hub?.shape).toBe("diamond");
    expect(wave1Hub?.isHub).toBe(true);
    expect(wave2Hub?.kind).toBe("cluster");
    expect(wave2Hub?.shape).toBe("diamond");

    const waveEdges = model.edges.filter((edge) => edge.kind === "wave");
    expect(waveEdges.map((edge) => `${edge.sourceId}->${edge.targetId}`)).toEqual([
      "w1-a->w1-b",
      "w2-a->w2-b",
      "w2-b->w2-wf",
    ]);

    expect(model.nodeMap.get("w1-a")?.shape).toBe("hex");
    expect(model.nodeMap.get("w1-b")?.shape).toBe("orb");
    expect(model.nodeMap.get("w2-a")?.shape).toBe("ring");
    expect(model.nodeMap.get("w2-b")?.shape).toBe("ring");

    const nestedIncoming = model.edges.filter((edge) => edge.targetId === "w1-a-child-active");
    expect(nestedIncoming).toHaveLength(1);
    expect(nestedIncoming[0]?.sourceId).toBe("w1-a");
    expect(nestedIncoming[0]?.kind).toBe("spawn");
    expect(
      model.edges.some((edge) => edge.sourceId === "main" && edge.targetId === "w1-a-child-active"),
    ).toBe(false);
    expect(model.nodeMap.get("w1-a-child-active")?.clusterId).toBe("wave-1");
    expect(model.nodeMap.get("w1-a-child-active")?.waveIndex).toBe(1);

    const workflowNode = model.nodeMap.get("w2-wf");
    expect(workflowNode?.kind).toBe("workflow");
    expect(workflowNode?.shape).toBe("diamond");
    expect(workflowNode?.isHub).toBe(true);

    const workflowEdges = model.edges.filter((edge) => edge.kind === "workflow");
    expect(workflowEdges.map((edge) => `${edge.sourceId}->${edge.targetId}`)).toEqual([
      "w2-wf->w2-wf-m1",
      "w2-wf->w2-wf-m2",
    ]);
  });

  it("preserves coordinates and pinned state across rebuilds, detects newly spawned nodes, and filters search queries", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("nebula-violet");

    const initial = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: "Claude Opus 4.6",
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    const target = initial.nodeMap.get("w1-a");
    expect(target).toBeDefined();
    target!.x = 142.5;
    target!.y = -88.25;
    target!.z = 64.75;
    target!.pinned = true;

    const spawnedItem = makeItem({
      id: "w2-new",
      label: "Analyze Shader Cache",
      status: "running",
      startedAt: 54_000,
      lastActivityAt: 91_000,
      tags: ["shader", "perf"],
    });
    const updatedItems = [...items, spawnedItem];

    const rebuilt = buildSubagentGraphData({
      items: updatedItems,
      summary: summarizeItems(updatedItems),
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: "Claude Opus 4.6",
      now: now + 1_500,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "shader perf",
      previousNodes: initial.nodeMap,
    });

    const preserved = rebuilt.nodeMap.get("w1-a");
    expect(preserved?.x).toBe(142.5);
    expect(preserved?.y).toBe(-88.25);
    expect(preserved?.z).toBe(64.75);
    expect(preserved?.pinned).toBe(true);

    expect(rebuilt.newlySpawnedIds).toEqual(["w2-new"]);
    expect(rebuilt.nodeMap.get("w2-new")?.matchesQuery).toBe(true);
    expect(rebuilt.nodeMap.get("w1-a")?.matchesQuery).toBe(false);
    expect(rebuilt.matchedIds.has("w2-new")).toBe(true);
    expect(rebuilt.matchedIds.has("w1-a")).toBe(false);

    expect(formatGraphDuration(0)).toBe("0s");
    expect(formatGraphDuration(45_000)).toBe("45s");
    expect(formatGraphDuration(120_000)).toBe("2m");
    expect(formatGraphDuration(125_000)).toBe("2m 5s");
    expect(formatGraphDuration(3_720_000)).toBe("1h 02m");
  });
});

describe("subagentGraph BFS shortest path, connected neighbors & local ego-graph", () => {
  it("finds shortest paths from main to nested descendants and between wave siblings", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("quantum-cyan");
    const model = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    const toNested = findShortestSubagentPath(model, "main", "w1-a-child-active");
    expect(toNested).not.toBeNull();
    expect(toNested?.orderedNodeIds).toEqual([
      "main",
      "cluster:wave-1",
      "w1-a",
      "w1-a-child-active",
    ]);
    expect(toNested?.edgeIds.size).toBe(3);
    expect(toNested?.nodeIds).toEqual(new Set(toNested?.orderedNodeIds));

    const siblingPath = findShortestSubagentPath(model, "w1-a", "w1-b");
    expect(siblingPath).not.toBeNull();
    expect(siblingPath?.orderedNodeIds).toEqual(["w1-a", "w1-b"]);
    expect(siblingPath?.edgeIds).toEqual(new Set(["w1-a->w1-b:wave"]));

    const workflowMemberPath = findShortestSubagentPath(model, "main", "w2-wf-m2");
    expect(workflowMemberPath?.orderedNodeIds).toEqual([
      "main",
      "cluster:wave-2",
      "w2-wf",
      "w2-wf-m2",
    ]);

    const selfPath = findShortestSubagentPath(model, "main", "main");
    expect(selfPath).toEqual({
      nodeIds: new Set(["main"]),
      edgeIds: new Set(),
      orderedNodeIds: ["main"],
    });

    expect(findShortestSubagentPath(model, "main", "missing-node")).toBeNull();
  });

  it("sorts connected neighbors with hubs first, then active agents, then alphabetical inactive agents", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("quantum-cyan");
    const model = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    const w1aNeighbors = getConnectedSubagentNodes(model, "w1-a");
    expect(w1aNeighbors.map((entry) => entry.node.id)).toEqual([
      "cluster:wave-1",
      "w1-a-child-active",
      "w1-a-child-done",
      "w1-b",
    ]);
    expect(w1aNeighbors[0]?.direction).toBe("in");
    expect(w1aNeighbors[1]?.direction).toBe("out");

    const flatItems: SubagentGraphItem[] = [
      makeItem({
        id: "wf-done",
        label: "Zeta Done Workflow",
        status: "done",
        isWorkflow: true,
        startedAt: 1_000,
      }),
      makeItem({
        id: "active-worker",
        label: "Zeta Running Agent",
        status: "running",
        startedAt: 2_000,
      }),
      makeItem({
        id: "idle-worker",
        label: "Alpha Done Agent",
        status: "done",
        startedAt: 3_000,
      }),
    ];
    const flatModel = buildSubagentGraphData({
      items: flatItems,
      summary: summarizeItems(flatItems),
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: { ...DEFAULT_SUBAGENT_GRAPH_SETTINGS, showClusterNodes: false },
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    const mainNeighbors = getConnectedSubagentNodes(flatModel, "main");
    expect(mainNeighbors.map((entry) => entry.node.id)).toEqual([
      "wf-done",
      "active-worker",
      "idle-worker",
    ]);
  });

  it("filters local ego-graphs to 1-hop neighborhood plus cluster/workflow bridges and main", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("quantum-cyan");

    const globalModel = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    const localClusterModel = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "local",
      localCenterId: "w2-a",
      searchQuery: "",
    });

    expect(localClusterModel.nodeMap.has("w2-a")).toBe(true);
    expect(localClusterModel.nodeMap.has("cluster:wave-2")).toBe(true);
    expect(localClusterModel.nodeMap.has("w2-b")).toBe(true);
    expect(localClusterModel.nodeMap.has("w2-wf")).toBe(true);
    expect(localClusterModel.nodeMap.has("main")).toBe(true);
    expect(localClusterModel.nodeMap.has("cluster:wave-1")).toBe(false);
    expect(localClusterModel.nodeMap.has("w1-a")).toBe(false);
    expect(localClusterModel.nodeMap.has("w1-a-child-active")).toBe(false);
    expect(localClusterModel.nodes.length).toBeLessThan(globalModel.nodes.length);

    const localWorkflowModel = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "local",
      localCenterId: "w2-wf-m1",
      searchQuery: "",
    });

    expect(localWorkflowModel.nodeMap.has("w2-wf-m1")).toBe(true);
    expect(localWorkflowModel.nodeMap.has("w2-wf")).toBe(true);
    expect(localWorkflowModel.nodeMap.has("w2-wf-m2")).toBe(true);
    expect(localWorkflowModel.nodeMap.has("main")).toBe(true);
    expect(localWorkflowModel.nodeMap.has("w1-a")).toBe(false);
    expect(localWorkflowModel.nodeMap.has("w2-a")).toBe(false);
  });
});

describe("subagentGraph physics layouts, 3D projection & fit camera", () => {
  it("runs all 6 physics layouts over 25 steps in 3D with finite kinetic energy and coordinates", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("nebula-violet");
    const layouts: readonly SubagentGraphLayoutMode[] = [
      "constellation",
      "orbital",
      "galaxy",
      "helix",
      "solar",
      "sphere",
    ];

    for (const layoutMode of layouts) {
      const settings = { ...DEFAULT_SUBAGENT_GRAPH_SETTINGS, layoutMode };
      const model = buildSubagentGraphData({
        items,
        summary,
        mainLabel: "Main thread",
        mainStatus: "running",
        mainModelLabel: "Claude Opus 4.6",
        now,
        settings,
        theme,
        scope: "global",
        localCenterId: null,
        searchQuery: "",
      });

      disperseSubagentNodesZ(model.nodes);
      let energy = 0;
      for (let step = 0; step < 25; step += 1) {
        energy = stepSubagentPhysics(model, settings, true, null, 0.9);
        expect(Number.isFinite(energy)).toBe(true);
        expect(energy).toBeGreaterThanOrEqual(0);
      }

      for (const node of model.nodes) {
        expect(Number.isFinite(node.x)).toBe(true);
        expect(Number.isFinite(node.y)).toBe(true);
        expect(Number.isFinite(node.z)).toBe(true);
        expect(Number.isFinite(node.vx)).toBe(true);
        expect(Number.isFinite(node.vy)).toBe(true);
        expect(Number.isFinite(node.vz)).toBe(true);
      }

      const cam3d = computeFitSubagentCamera(
        model.nodes,
        960,
        640,
        true,
        settings.fov3d,
        createDefaultSubagentCamera(),
        260,
        274,
      );
      expect(cam3d.distance).toBeGreaterThanOrEqual(240);
      expect(cam3d.distance).toBeLessThanOrEqual(1400);
      expect(Number.isFinite(cam3d.targetX)).toBe(true);
      expect(Number.isFinite(cam3d.targetY)).toBe(true);
      expect(Number.isFinite(cam3d.targetZ)).toBe(true);

      const cam2d = computeFitSubagentCamera(
        model.nodes,
        960,
        640,
        false,
        settings.fov3d,
        createDefaultSubagentCamera(),
        260,
        0,
      );
      expect(cam2d.zoom).toBeGreaterThanOrEqual(0.35);
      expect(cam2d.zoom).toBeLessThanOrEqual(1.85);
      expect(Number.isFinite(cam2d.panX)).toBe(true);
      expect(Number.isFinite(cam2d.panY)).toBe(true);
    }
  });

  it("keeps pinned/dragged nodes stationary, flattens z in 2D, and handles empty fit cameras", () => {
    const { now, items, summary } = makeMultiWaveFixture();
    const theme = resolveStaticSubagentGraphTheme("nebula-violet");
    const model = buildSubagentGraphData({
      items,
      summary,
      mainLabel: "Main thread",
      mainStatus: "running",
      mainModelLabel: null,
      now,
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });

    const pinnedNode = model.nodeMap.get("w1-a")!;
    pinnedNode.x = 77;
    pinnedNode.y = -33;
    pinnedNode.z = 55;
    pinnedNode.pinned = true;

    const draggedNode = model.nodeMap.get("w2-a")!;
    draggedNode.x = -120;
    draggedNode.y = 44;
    draggedNode.z = 88;

    const freeNode = model.nodeMap.get("w1-b")!;
    freeNode.z = 120;

    stepSubagentPhysics(model, DEFAULT_SUBAGENT_GRAPH_SETTINGS, false, draggedNode.id, 1);

    expect(pinnedNode.x).toBe(77);
    expect(pinnedNode.y).toBe(-33);
    expect(pinnedNode.z).toBe(55);
    expect(pinnedNode.vx).toBe(0);
    expect(draggedNode.x).toBe(-120);
    expect(draggedNode.y).toBe(44);
    expect(draggedNode.z).toBe(88);
    expect(draggedNode.vx).toBe(0);
    expect(Math.abs(freeNode.z)).toBeLessThan(120);

    const emptyFit = computeFitSubagentCamera(
      [],
      960,
      640,
      true,
      DEFAULT_SUBAGENT_GRAPH_SETTINGS.fov3d,
      createDefaultSubagentCamera(),
    );
    expect(emptyFit.panX).toBe(0);
    expect(emptyFit.panY).toBe(0);
    expect(emptyFit.zoom).toBe(1);
    expect(emptyFit.distance).toBe(520);
  });

  it("round-trips 2D projection, scales 3D projection inversely with depth, and converts 3D screen deltas", () => {
    const camera2d = {
      ...createDefaultSubagentCamera(),
      panX: 42,
      panY: -18,
      zoom: 1.35,
    };
    const worldPoint = { x: 165.5, y: -92.25 };
    const projected2d = projectSubagentWorldPoint(
      worldPoint.x,
      worldPoint.y,
      0,
      camera2d,
      1000,
      700,
      false,
      740,
    );
    expect(projected2d.visible).toBe(true);
    expect(projected2d.scale).toBeCloseTo(1.35, 6);

    const roundTripped = screenToWorld2D(projected2d.sx, projected2d.sy, camera2d, 1000, 700);
    expect(roundTripped.x).toBeCloseTo(worldPoint.x, 6);
    expect(roundTripped.y).toBeCloseTo(worldPoint.y, 6);

    const fov = 740;
    const camera3d = {
      ...createDefaultSubagentCamera(),
      yaw: 0,
      pitch: 0,
      distance: 540,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
    };
    const near = projectSubagentWorldPoint(50, -30, -100, camera3d, 1000, 700, true, fov);
    const mid = projectSubagentWorldPoint(50, -30, 0, camera3d, 1000, 700, true, fov);
    const far = projectSubagentWorldPoint(50, -30, 200, camera3d, 1000, 700, true, fov);
    const behindNearPlane = projectSubagentWorldPoint(0, 0, -520, camera3d, 1000, 700, true, fov);

    expect(near.visible).toBe(true);
    expect(mid.visible).toBe(true);
    expect(far.visible).toBe(true);
    expect(near.depth).toBeLessThan(mid.depth);
    expect(mid.depth).toBeLessThan(far.depth);
    expect(near.scale).toBeGreaterThan(mid.scale);
    expect(mid.scale).toBeGreaterThan(far.scale);
    expect(near.scale * near.depth).toBeCloseTo(fov, 6);
    expect(mid.scale * mid.depth).toBeCloseTo(fov, 6);
    expect(far.scale * far.depth).toBeCloseTo(fov, 6);
    expect(behindNearPlane.visible).toBe(false);
    expect(behindNearPlane.scale).toBe(0);

    const tiltedCamera = {
      ...createDefaultSubagentCamera(),
      yaw: 0.45,
      pitch: 0.3,
      distance: 560,
    };
    const startWorld = { x: 40, y: -25, z: 30 };
    const startScreen = projectSubagentWorldPoint(
      startWorld.x,
      startWorld.y,
      startWorld.z,
      tiltedCamera,
      1000,
      700,
      true,
      fov,
    );
    const worldDelta = screenDeltaToWorld3D(24, -16, startScreen.depth, tiltedCamera, fov);
    const movedScreen = projectSubagentWorldPoint(
      startWorld.x + worldDelta.dx,
      startWorld.y + worldDelta.dy,
      startWorld.z + worldDelta.dz,
      tiltedCamera,
      1000,
      700,
      true,
      fov,
    );
    expect(movedScreen.depth).toBeCloseTo(startScreen.depth, 6);
    expect(movedScreen.sx - startScreen.sx).toBeCloseTo(24, 5);
    expect(movedScreen.sy - startScreen.sy).toBeCloseTo(-16, 5);
  });
});

describe("subagentGraph T3 Code adapter", () => {
  it("maps orchestration statuses to graph statuses", () => {
    const cases: ReadonlyArray<readonly [string | null | undefined, SubagentGraphStatus]> = [
      ["pending", "running"],
      ["running", "running"],
      ["waiting", "running"],
      ["in_progress", "running"],
      ["failed", "failed"],
      ["error", "failed"],
      ["cancelled", "stopped"],
      ["interrupted", "stopped"],
      ["completed", "done"],
      ["idle", "done"],
      [null, "done"],
      [undefined, "done"],
    ];
    for (const [raw, expected] of cases) {
      expect(mapOrchestrationStatusToGraphStatus(raw)).toBe(expected);
    }
  });

  it("adapts a ThreadSubagentsOverview with running/done/failed/stopped rows, nested children, remote children, and phased workflow members", () => {
    const mainThreadId = ThreadId.make("thread-main");
    const runningThreadId = ThreadId.make("thread-running");
    const nestedChildThreadId = ThreadId.make("thread-nested");
    const doneThreadId = ThreadId.make("thread-done");
    const failedThreadId = ThreadId.make("thread-failed");
    const stoppedThreadId = ThreadId.make("thread-stopped");
    const remoteEnvId = EnvironmentId.make("env-win-gpu");
    const remoteThreadId = ThreadId.make("thread-remote-1");
    const wfMember0ThreadId = ThreadId.make("thread-wf-m0");
    const wfMember1ThreadId = ThreadId.make("thread-wf-m1");
    const wfMember2ThreadId = ThreadId.make("thread-wf-m2");
    const wfMember1DescendantId = ThreadId.make("thread-wf-m1-child");

    const runs = [
      {
        id: RunId.make("run-1"),
        status: "running",
        ordinal: 1,
        startedAt: at("2026-06-20T00:00:00.000Z"),
      },
    ] as never;

    const subagents: OrchestrationV2Subagent[] = [
      makeSubagentRecord({
        id: "sa-running",
        childThreadId: runningThreadId,
        title: "Subagent: Inspect Graph Canvas",
        status: "running",
        progress: "Benchmarking 3D projection",
        startedAt: at("2026-06-20T00:00:10.000Z"),
        updatedAt: at("2026-06-20T00:00:25.000Z"),
      }),
      makeSubagentRecord({
        id: "sa-done",
        childThreadId: doneThreadId,
        title: "Audit Theme Palettes",
        status: "completed",
        result: "Verified all 8 color themes",
        startedAt: at("2026-06-20T00:00:01.000Z"),
        completedAt: at("2026-06-20T00:00:06.000Z"),
        updatedAt: at("2026-06-20T00:00:06.000Z"),
      }),
      makeSubagentRecord({
        id: "sa-failed",
        childThreadId: failedThreadId,
        title: "Verify Shader Build",
        status: "failed",
        result: "WebGL shader compilation failed",
        startedAt: at("2026-06-20T00:00:02.000Z"),
        completedAt: at("2026-06-20T00:00:07.000Z"),
        updatedAt: at("2026-06-20T00:00:07.000Z"),
      }),
      makeSubagentRecord({
        id: "sa-stopped",
        childThreadId: stoppedThreadId,
        title: "Draft Release Notes",
        status: "cancelled",
        startedAt: at("2026-06-20T00:00:03.000Z"),
        completedAt: at("2026-06-20T00:00:04.000Z"),
        updatedAt: at("2026-06-20T00:00:04.000Z"),
      }),
      makeSubagentRecord({
        id: "sa-remote",
        childThreadId: null,
        remoteChild: {
          environmentId: remoteEnvId,
          threadId: remoteThreadId,
          label: "Windows TUF",
        },
        title: "Run Remote Test Suite",
        status: "running",
        progress: "Running Vitest on Windows",
        startedAt: at("2026-06-20T00:00:12.000Z"),
        updatedAt: at("2026-06-20T00:00:26.000Z"),
      }),
      makeSubagentRecord({
        id: "sa-workflow",
        childThreadId: null,
        origin: "provider_native",
        driver: ProviderDriverKind.make("claudeAgent"),
        providerInstanceId: ProviderInstanceId.make("claudeAgent"),
        nativeTaskRef: {
          driver: ProviderDriverKind.make("claudeAgent"),
          strength: "strong",
          nativeId: "wf-native-1",
        },
        title: "Release Pipeline Fallback",
        status: "running",
        startedAt: at("2026-06-20T00:00:05.000Z"),
        updatedAt: at("2026-06-20T00:00:28.000Z"),
        workflow: {
          name: "Release Pipeline",
          phases: [
            { index: 0, title: "Plan" },
            { index: 1, title: "Execute" },
          ],
          agents: [
            {
              index: 0,
              label: "Scan Contracts",
              childThreadId: wfMember0ThreadId,
              state: "completed",
              cached: true,
              phaseIndex: 0,
              phaseTitle: "Plan",
              model: "claude-sonnet-4-6",
              startedAt: Date.parse("2026-06-20T00:00:05.000Z"),
              completedAt: Date.parse("2026-06-20T00:00:09.000Z"),
              result: "Contracts verified",
            },
            {
              index: 1,
              label: "Build Client Runtime",
              childThreadId: wfMember1ThreadId,
              state: "running",
              phaseIndex: 1,
              phaseTitle: "Execute",
              model: "gpt-5.4",
              startedAt: Date.parse("2026-06-20T00:00:10.000Z"),
              prompt: "Compiling TypeScript targets",
            },
            {
              index: 2,
              label: "Check Bundle Budget",
              childThreadId: wfMember2ThreadId,
              state: "failed",
              phaseIndex: 1,
              phaseTitle: "Execute",
              startedAt: Date.parse("2026-06-20T00:00:11.000Z"),
              completedAt: Date.parse("2026-06-20T00:00:15.000Z"),
              result: "Exceeded wire budget",
            },
          ],
        },
      }),
    ];

    const shells: OrchestrationV2ThreadShell[] = [
      makeThreadShell({
        id: runningThreadId,
        parentThreadId: mainThreadId,
        rootThreadId: mainThreadId,
        title: "Subagent: Inspect Graph Canvas",
        status: "running",
        activityRunStatus: "running",
        createdAt: "2026-06-20T00:00:10.000Z",
        updatedAt: "2026-06-20T00:00:25.000Z",
      }),
      makeThreadShell({
        id: nestedChildThreadId,
        parentThreadId: runningThreadId,
        rootThreadId: mainThreadId,
        title: "Profile Frame Pacing",
        status: "running",
        activityRunStatus: "running",
        branch: "feat/subagent-graph",
        tags: ["profiler"],
        createdAt: "2026-06-20T00:00:14.000Z",
        updatedAt: "2026-06-20T00:00:27.000Z",
      }),
      makeThreadShell({
        id: doneThreadId,
        parentThreadId: mainThreadId,
        rootThreadId: mainThreadId,
        title: "Audit Theme Palettes",
        status: "idle",
        createdAt: "2026-06-20T00:00:01.000Z",
        updatedAt: "2026-06-20T00:00:06.000Z",
      }),
      makeThreadShell({
        id: failedThreadId,
        parentThreadId: mainThreadId,
        rootThreadId: mainThreadId,
        title: "Verify Shader Build",
        status: "idle",
        createdAt: "2026-06-20T00:00:02.000Z",
        updatedAt: "2026-06-20T00:00:07.000Z",
      }),
      makeThreadShell({
        id: stoppedThreadId,
        parentThreadId: mainThreadId,
        rootThreadId: mainThreadId,
        title: "Draft Release Notes",
        status: "idle",
        createdAt: "2026-06-20T00:00:03.000Z",
        updatedAt: "2026-06-20T00:00:04.000Z",
      }),
      makeThreadShell({
        id: wfMember1DescendantId,
        parentThreadId: wfMember1ThreadId,
        rootThreadId: mainThreadId,
        title: "Verify Type Exports",
        status: "idle",
        createdAt: "2026-06-20T00:00:16.000Z",
        updatedAt: "2026-06-20T00:00:20.000Z",
      }),
    ];

    const overview = deriveThreadSubagentsOverview({
      currentThreadId: mainThreadId,
      projection: { runs, subagents },
      shells,
      childShellsComplete: true,
    });

    const adapted = adaptThreadSubagentsToGraphInput({
      overview,
      currentThreadId: mainThreadId,
      mainThreadTitle: "Build Subagent Graph",
      mainThreadActive: true,
      mainModelLabel: "Claude Opus 4.6",
      currentThread: {
        projectId: ProjectId.make("project-1"),
        worktreePath: null,
        branch: "main",
      },
      nowMs: Date.parse("2026-06-20T00:00:30.000Z"),
    });

    expect(adapted.mainLabel).toBe("Build Subagent Graph");
    expect(adapted.mainStatus).toBe("running");
    expect(adapted.mainModelLabel).toBe("Claude Opus 4.6");

    const byId = new Map(adapted.items.map((item) => [item.id, item]));

    const runningItem = byId.get(`thread:${runningThreadId}`);
    expect(runningItem?.parentId).toBeNull();
    expect(runningItem?.label).toBe("Inspect Graph Canvas");
    expect(runningItem?.depth).toBe(0);
    expect(runningItem?.status).toBe("running");
    expect(runningItem?.childCount).toBe(1);
    expect(runningItem?.canStop).toBe(true);

    const nestedItem = byId.get(`thread:${nestedChildThreadId}`);
    expect(nestedItem?.parentId).toBe(`thread:${runningThreadId}`);
    expect(nestedItem?.depth).toBe(1);
    expect(nestedItem?.status).toBe("running");
    expect(nestedItem?.branchLabel).toBe("feat/subagent-graph");
    expect(nestedItem?.tags).toContain("profiler");

    const doneItem = byId.get(`thread:${doneThreadId}`);
    expect(doneItem?.parentId).toBeNull();
    expect(doneItem?.status).toBe("done");
    expect(doneItem?.previewText).toBe("Verified all 8 color themes");

    const failedItem = byId.get(`thread:${failedThreadId}`);
    expect(failedItem?.parentId).toBeNull();
    expect(failedItem?.status).toBe("failed");
    expect(failedItem?.failureText).toBe("WebGL shader compilation failed");

    const stoppedItem = byId.get(`thread:${stoppedThreadId}`);
    expect(stoppedItem?.parentId).toBeNull();
    expect(stoppedItem?.status).toBe("stopped");

    const remoteNodeId = `remote:${remoteEnvId}:${remoteThreadId}`;
    const remoteItem = byId.get(remoteNodeId);
    expect(remoteItem?.parentId).toBeNull();
    expect(remoteItem?.status).toBe("running");
    expect(remoteItem?.isRemote).toBe(true);
    expect(remoteItem?.remoteLabel).toBe("Windows TUF");
    expect(remoteItem?.remoteChild).toEqual({
      environmentId: remoteEnvId,
      threadId: remoteThreadId,
      label: "Windows TUF",
    });

    const workflowNodeId = "subagent:sa-workflow";
    const workflowItem = byId.get(workflowNodeId);
    expect(workflowItem?.parentId).toBeNull();
    expect(workflowItem?.isWorkflow).toBe(true);
    expect(workflowItem?.label).toBe("Release Pipeline");
    expect(workflowItem?.childCount).toBe(3);
    expect(workflowItem?.canStop).toBe(true);

    const wfMember0Id = `${workflowNodeId}:member:sa-workflow:agent:0`;
    const wfMember1Id = `${workflowNodeId}:member:sa-workflow:agent:1`;
    const wfMember2Id = `${workflowNodeId}:member:sa-workflow:agent:2`;

    expect(byId.get(wfMember0Id)?.parentId).toBe(workflowNodeId);
    expect(byId.get(wfMember0Id)?.depth).toBe(1);
    expect(byId.get(wfMember0Id)?.status).toBe("done");
    expect(byId.get(wfMember0Id)?.shortStepLabel).toBe("Cached");
    expect(byId.get(wfMember0Id)?.modelLabel).not.toBeNull();
    expect(byId.get(wfMember0Id)?.tags).toEqual(expect.arrayContaining(["Plan", "Cached"]));

    expect(byId.get(wfMember1Id)?.parentId).toBe(workflowNodeId);
    expect(byId.get(wfMember1Id)?.depth).toBe(1);
    expect(byId.get(wfMember1Id)?.status).toBe("running");
    expect(byId.get(wfMember1Id)?.childCount).toBe(1);
    expect(byId.get(wfMember1Id)?.tags).toContain("Execute");

    expect(byId.get(wfMember2Id)?.parentId).toBe(workflowNodeId);
    expect(byId.get(wfMember2Id)?.depth).toBe(1);
    expect(byId.get(wfMember2Id)?.status).toBe("failed");
    expect(byId.get(wfMember2Id)?.failureText).toBe("Exceeded wire budget");

    const wfDescendantId = `thread:${wfMember1DescendantId}`;
    expect(byId.get(wfDescendantId)?.parentId).toBe(wfMember1Id);
    expect(byId.get(wfDescendantId)?.depth).toBe(2);
    expect(byId.get(wfDescendantId)?.status).toBe("done");

    expect(adapted.summary).toEqual({
      total: 11,
      running: 5,
      done: 3,
      failed: 2,
      stopped: 1,
      earliestStartAt: Date.parse("2026-06-20T00:00:01.000Z"),
    });

    expect(adapted.rowByNodeId.get(`thread:${runningThreadId}`)?.key).toBe(
      `thread:${runningThreadId}`,
    );
    expect(adapted.rowByNodeId.get(`thread:${nestedChildThreadId}`)?.depth).toBe(1);
    expect(adapted.rowByNodeId.get(remoteNodeId)?.key).toBe(remoteNodeId);
    expect(adapted.rowByNodeId.get(workflowNodeId)?.workflowGroup).not.toBeNull();
    expect(adapted.rowByNodeId.get(wfDescendantId)?.key).toBe(wfDescendantId);

    expect(adapted.workflowMemberThreadIdByNodeId.get(wfMember0Id)).toBe(wfMember0ThreadId);
    expect(adapted.workflowMemberThreadIdByNodeId.get(wfMember1Id)).toBe(wfMember1ThreadId);
    expect(adapted.workflowMemberThreadIdByNodeId.get(wfMember2Id)).toBe(wfMember2ThreadId);
    expect(adapted.workflowMemberThreadIdByNodeId.size).toBe(3);

    const graphModel = buildSubagentGraphData({
      items: adapted.items,
      summary: adapted.summary,
      mainLabel: adapted.mainLabel,
      mainStatus: adapted.mainStatus,
      mainModelLabel: adapted.mainModelLabel,
      now: Date.parse("2026-06-20T00:00:30.000Z"),
      settings: DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      theme: resolveStaticSubagentGraphTheme("t3-adaptive"),
      scope: "global",
      localCenterId: null,
      searchQuery: "",
    });
    expect(graphModel.nodeMap.get(workflowNodeId)?.kind).toBe("workflow");
    expect(graphModel.nodeMap.get(workflowNodeId)?.shape).toBe("diamond");
    expect(graphModel.nodeMap.get(remoteNodeId)?.shape).toBe("ring");
    expect(
      graphModel.edges.some(
        (edge) =>
          edge.sourceId === workflowNodeId &&
          edge.targetId === wfMember1Id &&
          edge.kind === "workflow",
      ),
    ).toBe(true);
    expect(
      graphModel.edges.some(
        (edge) =>
          edge.sourceId === `thread:${runningThreadId}` &&
          edge.targetId === `thread:${nestedChildThreadId}` &&
          edge.kind === "spawn",
      ),
    ).toBe(true);
  });
});
