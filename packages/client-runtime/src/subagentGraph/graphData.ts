import { type M, mSource, msg, part, plural } from "gt-i18n";

import {
  type SubagentGraphSettings,
  type SubagentGraphThemePalette,
  hashString,
  mixColors,
} from "./themes.ts";
import type {
  SubagentGraphCluster,
  SubagentGraphEdge,
  SubagentGraphEdgeKind,
  SubagentGraphItem,
  SubagentGraphModel,
  SubagentGraphNeighbor,
  SubagentGraphNode,
  SubagentGraphNodeKind,
  SubagentGraphNodeShape,
  SubagentGraphPathResult,
  SubagentGraphStatus,
  SubagentGraphSummary,
} from "./types.ts";

export interface BuildSubagentGraphInput {
  readonly items: readonly SubagentGraphItem[];
  readonly summary: SubagentGraphSummary;
  readonly mainLabel: string;
  readonly mainStatus: SubagentGraphStatus;
  readonly mainModelLabel: string | null;
  readonly now: number;
  readonly settings: SubagentGraphSettings;
  readonly theme: SubagentGraphThemePalette;
  readonly scope: "global" | "local";
  readonly localCenterId: string | null;
  readonly searchQuery: string;
  readonly previousNodes?: ReadonlyMap<string, SubagentGraphNode> | undefined;
  readonly resolve?: M | undefined;
}

const WAVE_GAP_MS = 8_000;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function formatGraphDuration(ms: number): string {
  const safe = Number.isFinite(ms) ? Math.max(0, Math.floor(ms)) : 0;
  const totalSeconds = Math.floor(safe / 1000);
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, "0")}m`;
  }
  return seconds === 0 ? `${minutes}m` : `${minutes}m ${seconds}s`;
}

function statusLabel(status: SubagentGraphStatus, resolve: M): string {
  switch (status) {
    case "running":
      return resolve(msg("Running"));
    case "done":
      return resolve(msg("Completed"));
    case "failed":
      return resolve(msg("Failed"));
    case "stopped":
      return resolve(msg("Stopped"));
  }
}

function extractRolePrefix(name: string): string {
  const trimmed = name.trim().toLowerCase();
  const sep = trimmed.search(/[-_\s/:]/);
  if (sep >= 2) return trimmed.slice(0, sep);
  return trimmed.slice(0, Math.min(trimmed.length, 10)) || "agent";
}

function titleCaseWord(word: string): string {
  if (word.length === 0) return word;
  return `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
}

function computeActivityScore(item: SubagentGraphItem): number {
  return 1 + item.childCount * 2 + (item.status === "running" ? 2 : 0);
}

function resolveLineage(
  item: SubagentGraphItem,
  itemById: ReadonlyMap<string, SubagentGraphItem>,
): { readonly rootId: string; readonly depth: number } {
  const visited = new Set<string>([item.id]);
  let current = item;
  let depth = 0;
  while (current.parentId !== null && current.parentId !== current.id) {
    const parent = itemById.get(current.parentId);
    if (parent === undefined || visited.has(parent.id)) {
      break;
    }
    visited.add(parent.id);
    current = parent;
    depth += 1;
  }
  return { rootId: current.id, depth };
}

function computeWaveAssignments(topLevelItems: readonly SubagentGraphItem[]): Map<string, number> {
  const sorted = [...topLevelItems].sort((a, b) => {
    if (a.startedAt !== b.startedAt) return a.startedAt - b.startedAt;
    return a.id.localeCompare(b.id);
  });
  const waves = new Map<string, number>();
  let wave = 1;
  let prevStart: number | null = null;
  for (const item of sorted) {
    if (prevStart !== null && item.startedAt - prevStart > WAVE_GAP_MS) {
      wave += 1;
    }
    waves.set(item.id, wave);
    prevStart = item.startedAt;
  }
  return waves;
}

interface ClusterMeta {
  readonly id: string;
  readonly label: string;
}

function assignTopLevelClusters(
  topLevelItems: readonly SubagentGraphItem[],
  waveMap: ReadonlyMap<string, number>,
  resolve: M,
): Map<string, ClusterMeta> {
  const result = new Map<string, ClusterMeta>();
  if (topLevelItems.length === 0) return result;

  let maxWave = 1;
  for (const wave of waveMap.values()) {
    if (wave > maxWave) maxWave = wave;
  }

  if (maxWave >= 2) {
    for (const item of topLevelItems) {
      const wave = waveMap.get(item.id) ?? 1;
      result.set(item.id, {
        id: `wave-${wave}`,
        label: resolve(msg`Wave ${{ number: wave }}`),
      });
    }
    return result;
  }

  const prefixCounts = new Map<string, number>();
  for (const item of topLevelItems) {
    const prefix = extractRolePrefix(item.label);
    prefixCounts.set(prefix, (prefixCounts.get(prefix) ?? 0) + 1);
  }
  let hasMultiPrefix = false;
  for (const count of prefixCounts.values()) {
    if (count >= 2) {
      hasMultiPrefix = true;
      break;
    }
  }
  if (prefixCounts.size >= 2 && hasMultiPrefix) {
    for (const item of topLevelItems) {
      const prefix = extractRolePrefix(item.label);
      result.set(item.id, {
        id: `role:${prefix}`,
        label: titleCaseWord(prefix),
      });
    }
    return result;
  }

  for (const item of topLevelItems) {
    result.set(item.id, {
      id: `status:${item.status}`,
      label: statusLabel(item.status, resolve),
    });
  }
  return result;
}

function matchesSearchQuery(
  words: readonly string[],
  label: string,
  stepLabel: string,
  modelLabel: string | null,
  branchLabel: string | null,
  status: SubagentGraphStatus,
  clusterLabel: string | null,
  tags: readonly string[],
): boolean {
  if (words.length === 0) return true;
  const haystack = [
    label,
    stepLabel,
    modelLabel ?? "",
    branchLabel ?? "",
    status,
    clusterLabel ?? "",
    ...tags,
  ]
    .join(" ")
    .toLowerCase();
  for (const word of words) {
    if (!haystack.includes(word)) return false;
  }
  return true;
}

function seedNodeCoords(
  id: string,
  index: number,
  total: number,
  is3d: boolean,
  clusterId: string | null,
  parentNode: SubagentGraphNode | undefined,
  siblingIndex: number,
  siblingCount: number,
  previous: SubagentGraphNode | undefined,
): { x: number; y: number; z: number; vx: number; vy: number; vz: number; pinned: boolean } {
  if (previous !== undefined) {
    return {
      x: previous.x,
      y: previous.y,
      z: previous.z,
      vx: previous.vx,
      vy: previous.vy,
      vz: previous.vz,
      pinned: previous.pinned,
    };
  }

  const h = hashString(id);
  if (parentNode !== undefined) {
    const parentDist = Math.hypot(parentNode.x, parentNode.y);
    const baseAngle =
      parentDist > 1e-3
        ? Math.atan2(parentNode.y, parentNode.x)
        : (hashString(parentNode.id) % 360) * (Math.PI / 180);
    const spread = Math.min(Math.PI * 0.75, Math.max(0.45, (siblingCount - 1) * 0.38));
    const jitter = ((h % 100) / 100 - 0.5) * 0.14;
    const offset =
      siblingCount <= 1
        ? jitter * 2
        : -spread * 0.5 + (siblingIndex / (siblingCount - 1)) * spread + jitter;
    const angle = baseAngle + offset;
    const radialStep = 95 + ((h >>> 4) % 45);
    const childLocalZ = (((h >>> 8) % 90) - 45) * 0.85;
    return {
      x: parentNode.x + Math.cos(angle) * radialStep,
      y: parentNode.y + Math.sin(angle) * radialStep,
      z: is3d ? parentNode.z + childLocalZ : 0,
      vx: 0,
      vy: 0,
      vz: 0,
      pinned: false,
    };
  }

  const angle = index * GOLDEN_ANGLE + ((h % 100) / 100) * 0.32;
  const radius = 165 + Math.sqrt((index + 1) / Math.max(1, total)) * 135;
  const clusterZ = clusterId !== null ? (hashString(clusterId) % 180) - 90 : 0;
  const localZ = (((h >>> 6) % 140) - 70) * 0.85;
  return {
    x: Math.cos(angle) * radius,
    y: Math.sin(angle) * radius,
    z: is3d ? clusterZ + localZ : 0,
    vx: 0,
    vy: 0,
    vz: 0,
    pinned: false,
  };
}

function colorForStatus(status: SubagentGraphStatus, theme: SubagentGraphThemePalette): string {
  switch (status) {
    case "running":
      return theme.nodeRunning;
    case "done":
      return theme.nodeDone;
    case "failed":
      return theme.nodeFailed;
    case "stopped":
      return theme.nodeStopped;
  }
}

function colorForItemStatus(item: SubagentGraphItem, theme: SubagentGraphThemePalette): string {
  if (item.isWorkflow) {
    if (item.status === "running") return theme.nodeRunning;
    if (item.status === "failed") return theme.nodeFailed;
    return theme.nodeWorkflow;
  }
  return colorForStatus(item.status, theme);
}

function computeClusterBounds(
  memberNodes: readonly SubagentGraphNode[],
  is3d: boolean,
): { readonly cx: number; readonly cy: number; readonly cz: number; readonly radius: number } {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (const member of memberNodes) {
    cx += member.x;
    cy += member.y;
    cz += member.z;
  }
  const count = Math.max(1, memberNodes.length);
  cx /= count;
  cy /= count;
  cz /= count;

  let radius = 44;
  for (const member of memberNodes) {
    const distance =
      Math.hypot(member.x - cx, member.y - cy, is3d ? member.z - cz : 0) + member.radius + 28;
    if (distance > radius) radius = distance;
  }
  return { cx, cy, cz, radius };
}

function deduplicateStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    if (value.length === 0 || seen.has(value)) continue;
    seen.add(value);
    result.push(value);
  }
  return result;
}

function isExpandableHubKind(kind: SubagentGraphNodeKind): boolean {
  return kind === "cluster" || kind === "workflow";
}

export function buildSubagentGraphData(input: BuildSubagentGraphInput): SubagentGraphModel {
  const {
    items,
    summary,
    mainLabel,
    mainStatus,
    mainModelLabel,
    now,
    settings,
    theme,
    scope,
    localCenterId,
    searchQuery,
    previousNodes,
  } = input;
  const resolve: M = input.resolve ?? mSource;

  const queryWords = searchQuery
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => word.length > 0);

  const itemById = new Map<string, SubagentGraphItem>();
  for (const item of items) {
    itemById.set(item.id, item);
  }

  const lineageById = new Map<string, { readonly rootId: string; readonly depth: number }>();
  const topLevelItems: SubagentGraphItem[] = [];
  const topLevelIdSet = new Set<string>();
  const childCountByParent = new Map<string, number>();

  for (const item of items) {
    const lineage = resolveLineage(item, itemById);
    lineageById.set(item.id, lineage);
    if (lineage.depth === 0) {
      topLevelItems.push(item);
      topLevelIdSet.add(item.id);
    } else if (item.parentId !== null && item.parentId !== item.id && itemById.has(item.parentId)) {
      childCountByParent.set(item.parentId, (childCountByParent.get(item.parentId) ?? 0) + 1);
    }
  }

  const topLevelWaveMap = computeWaveAssignments(topLevelItems);
  const topLevelClusterMap = assignTopLevelClusters(topLevelItems, topLevelWaveMap, resolve);

  const waveMap = new Map<string, number>();
  const clusterAssignments = new Map<string, ClusterMeta>();
  const clusterMembers = new Map<
    string,
    {
      readonly label: string;
      readonly topLevelIds: string[];
      readonly allIds: string[];
    }
  >();

  for (const item of items) {
    const rootId = lineageById.get(item.id)?.rootId ?? item.id;
    const wave = topLevelWaveMap.get(rootId) ?? 1;
    waveMap.set(item.id, wave);

    const meta = topLevelClusterMap.get(rootId);
    if (meta === undefined) continue;
    clusterAssignments.set(item.id, meta);

    let bucket = clusterMembers.get(meta.id);
    if (bucket === undefined) {
      bucket = { label: meta.label, topLevelIds: [], allIds: [] };
      clusterMembers.set(meta.id, bucket);
    }
    bucket.allIds.push(item.id);
    if (topLevelIdSet.has(item.id)) {
      bucket.topLevelIds.push(item.id);
    }
  }

  const clusterEntries = Array.from(clusterMembers.entries());
  const clusterColorMap = new Map<string, string>();
  const palette = theme.clusterPalette;
  clusterEntries.forEach(([clusterId], idx) => {
    const color = palette[idx % palette.length] ?? theme.nodeCluster;
    clusterColorMap.set(clusterId, color);
  });

  let minActivityAt = Infinity;
  let maxActivityAt = -Infinity;
  let maxActivityScore = 1;
  for (const item of items) {
    if (item.lastActivityAt < minActivityAt) minActivityAt = item.lastActivityAt;
    if (item.lastActivityAt > maxActivityAt) maxActivityAt = item.lastActivityAt;
    const score = computeActivityScore(item);
    if (score > maxActivityScore) maxActivityScore = score;
  }
  const activitySpan = maxActivityAt > minActivityAt ? maxActivityAt - minActivityAt : 1;

  const nodes: SubagentGraphNode[] = [];
  const nodeMap = new Map<string, SubagentGraphNode>();
  const newlySpawnedIds: string[] = [];
  const matchedIds = new Set<string>();

  const prevMain = previousNodes?.get("main");
  const mainActive = mainStatus === "running" || summary.running > 0;
  const mainStepLabel =
    mainStatus === "running"
      ? resolve(msg("Orchestrating"))
      : summary.running > 0
        ? resolve(msg`Coordinating ${{ running: summary.running }}/${{ total: summary.total }}`)
        : summary.total > 0
          ? resolve(
              msg`${plural(
                { count: summary.total },
                {
                  one: part`${{ count: summary.total }} subagent`,
                  other: part`${{ count: summary.total }} subagents`,
                },
              )}`,
            )
          : resolve(msg("Idle"));
  const mainShortStepLabel =
    mainStatus === "running"
      ? resolve(msg("Orchestrating"))
      : summary.running > 0
        ? resolve(msg("Coordinating"))
        : summary.total > 0
          ? resolve(msg({ context: "graph central hub node" })`Hub`)
          : resolve(msg("Idle"));
  const mainTags = deduplicateStrings([
    resolve(msg({ context: "graph central hub node" })`Hub`),
    ...(mainModelLabel !== null ? [mainModelLabel] : []),
  ]);
  const mainMatches = matchesSearchQuery(
    queryWords,
    mainLabel,
    mainStepLabel,
    mainModelLabel,
    null,
    mainStatus,
    null,
    mainTags,
  );
  if (mainMatches) matchedIds.add("main");

  const mainSettledStatus: SubagentGraphStatus = mainActive
    ? "running"
    : mainStatus === "failed" || (summary.total > 0 && summary.failed > 0 && summary.done === 0)
      ? "failed"
      : mainStatus === "stopped"
        ? "stopped"
        : "done";

  const mainNode: SubagentGraphNode = {
    id: "main",
    label: mainLabel,
    kind: "hub",
    shape: "hex",
    status: mainSettledStatus,
    isActive: mainActive,
    isHub: true,
    item: null,
    clusterId: null,
    clusterLabel: null,
    waveIndex: 0,
    startedAt: summary.earliestStartAt ?? now,
    lastActivityAt: now,
    activityScore: summary.total,
    modelLabel: mainModelLabel,
    branchLabel: null,
    stepLabel: mainStepLabel,
    shortStepLabel: mainShortStepLabel,
    tags: mainTags,
    matchesQuery: mainMatches,
    degree: 0,
    inDegree: 0,
    outDegree: 0,
    radius: 13.5 * settings.nodeScale,
    color: mainActive ? theme.nodeActive : theme.accent,
    x: prevMain?.x ?? 0,
    y: prevMain?.y ?? 0,
    z: prevMain?.z ?? 0,
    vx: prevMain?.vx ?? 0,
    vy: prevMain?.vy ?? 0,
    vz: prevMain?.vz ?? 0,
    pinned: prevMain?.pinned ?? false,
  };
  nodes.push(mainNode);
  nodeMap.set(mainNode.id, mainNode);

  const clusterHubIds = new Map<string, string>();
  if (settings.showClusterNodes && topLevelItems.length >= 3) {
    clusterEntries.forEach(([clusterId, info], idx) => {
      if (info.topLevelIds.length < 2) return;
      const hubId = `cluster:${clusterId}`;
      clusterHubIds.set(clusterId, hubId);
      const prevCluster = previousNodes?.get(hubId);
      const clusterColor = clusterColorMap.get(clusterId) ?? theme.nodeCluster;
      const angle = (idx / Math.max(1, clusterEntries.length)) * Math.PI * 2 - Math.PI * 0.5;
      const ringR = 132;

      let isAnyRunning = false;
      let isAnyFailed = false;
      let isAnyStopped = false;
      let earliestStart = Infinity;
      let latestActivity = -Infinity;
      for (const memberId of info.allIds) {
        const member = itemById.get(memberId);
        if (member === undefined) continue;
        if (member.status === "running") isAnyRunning = true;
        if (member.status === "failed") isAnyFailed = true;
        if (member.status === "stopped") isAnyStopped = true;
        if (member.startedAt < earliestStart) earliestStart = member.startedAt;
        if (member.lastActivityAt > latestActivity) latestActivity = member.lastActivityAt;
      }

      const clusterStatus: SubagentGraphStatus = isAnyRunning
        ? "running"
        : isAnyFailed
          ? "failed"
          : isAnyStopped
            ? "stopped"
            : "done";
      const clusterNodeColor =
        settings.colorMode === "status" ? colorForStatus(clusterStatus, theme) : clusterColor;
      const memberCount = info.allIds.length;
      const clusterStepLabel = resolve(
        msg`${plural(
          { count: memberCount },
          {
            one: part`${{ count: memberCount }} subagent`,
            other: part`${{ count: memberCount }} subagents`,
          },
        )}`,
      );
      const clusterShortStepLabel = resolve(
        msg`${plural(
          { count: memberCount },
          {
            one: part`${{ count: memberCount }} agent`,
            other: part`${{ count: memberCount }} agents`,
          },
        )}`,
      );
      const clusterTags = deduplicateStrings([info.label, resolve(msg("Cluster"))]);
      const clusterMatches = matchesSearchQuery(
        queryWords,
        info.label,
        clusterStepLabel,
        null,
        null,
        clusterStatus,
        info.label,
        clusterTags,
      );
      if (clusterMatches) matchedIds.add(hubId);

      const clusterNode: SubagentGraphNode = {
        id: hubId,
        label: info.label,
        kind: "cluster",
        shape: "diamond",
        status: clusterStatus,
        isActive: isAnyRunning,
        isHub: true,
        item: null,
        clusterId,
        clusterLabel: info.label,
        waveIndex: idx + 1,
        startedAt: Number.isFinite(earliestStart) ? earliestStart : now,
        lastActivityAt: Number.isFinite(latestActivity) ? latestActivity : now,
        activityScore: memberCount,
        modelLabel: null,
        branchLabel: null,
        stepLabel: clusterStepLabel,
        shortStepLabel: clusterShortStepLabel,
        tags: clusterTags,
        matchesQuery: clusterMatches,
        degree: 0,
        inDegree: 0,
        outDegree: 0,
        radius: 8.6 * settings.nodeScale,
        color: clusterNodeColor,
        x: prevCluster?.x ?? Math.cos(angle) * ringR,
        y: prevCluster?.y ?? Math.sin(angle) * ringR,
        z: prevCluster?.z ?? (settings.is3d ? Math.sin(angle * 2) * 34 : 0),
        vx: prevCluster?.vx ?? 0,
        vy: prevCluster?.vy ?? 0,
        vz: prevCluster?.vz ?? 0,
        pinned: prevCluster?.pinned ?? false,
      };
      nodes.push(clusterNode);
      nodeMap.set(clusterNode.id, clusterNode);
    });
  }

  // Build parent nodes before children so nested children can seed radially from their parent.
  const orderedItems = items
    .map((item, originalIndex) => ({
      item,
      originalIndex,
      resolvedDepth: lineageById.get(item.id)?.depth ?? 0,
    }))
    .sort((a, b) => a.resolvedDepth - b.resolvedDepth || a.originalIndex - b.originalIndex);

  const siblingCursorByParent = new Map<string, number>();
  let topLevelCursor = 0;

  for (const { item } of orderedItems) {
    const id = item.id;
    const prev = previousNodes?.get(id);
    if (previousNodes !== undefined && prev === undefined) {
      newlySpawnedIds.push(id);
    }

    const waveIndex = waveMap.get(id) ?? 1;
    const clusterMeta = clusterAssignments.get(id) ?? null;
    const clusterColor =
      clusterMeta !== null
        ? (clusterColorMap.get(clusterMeta.id) ?? theme.nodeDefault)
        : theme.nodeDefault;
    const activityScore = computeActivityScore(item);

    let nodeColor: string;
    if (settings.colorMode === "clusters") {
      nodeColor = clusterColor;
    } else if (settings.colorMode === "recency") {
      const recencyNorm = clamp01((item.lastActivityAt - minActivityAt) / activitySpan);
      nodeColor =
        recencyNorm < 0.5
          ? mixColors(theme.nodeIncoming, theme.nodeDefault, recencyNorm * 2)
          : mixColors(theme.nodeDefault, theme.nodeActive, (recencyNorm - 0.5) * 2);
    } else if (settings.colorMode === "activity") {
      const activityNorm =
        maxActivityScore <= 1 ? 0 : clamp01((activityScore - 1) / (maxActivityScore - 1));
      nodeColor = mixColors(theme.nodeDefault, theme.accent, activityNorm);
    } else {
      nodeColor = colorForItemStatus(item, theme);
    }

    const kind: SubagentGraphNodeKind = item.isWorkflow ? "workflow" : "agent";
    const shape: SubagentGraphNodeShape = item.isWorkflow
      ? "diamond"
      : item.isForked || item.isRemote || item.status === "stopped"
        ? "ring"
        : item.childCount >= 2
          ? "hex"
          : "orb";

    const baseR = Math.min(
      13.2,
      7.0 +
        Math.min(4.2, Math.sqrt(Math.max(1, activityScore)) * 1.25) +
        (item.status === "running" ? 1.2 : 0) +
        (item.isWorkflow ? 0.8 : 0),
    );

    const tagParts: string[] = [...item.tags];
    if (clusterMeta !== null) tagParts.push(clusterMeta.label);
    if (item.branchLabel !== null) tagParts.push(item.branchLabel);
    if (item.remoteLabel !== null) tagParts.push(item.remoteLabel);
    if (item.isWorkflow) tagParts.push(resolve(msg("Workflow")));
    if (item.isForked) tagParts.push(resolve(msg("Forked")));
    if (item.isRemote) tagParts.push(resolve(msg("Remote")));
    const tags = deduplicateStrings(tagParts);

    const matches = matchesSearchQuery(
      queryWords,
      item.label,
      item.stepLabel,
      item.modelLabel,
      item.branchLabel,
      item.status,
      clusterMeta?.label ?? null,
      tags,
    );
    if (matches) matchedIds.add(id);

    const parentNode =
      item.parentId !== null && item.parentId !== id ? nodeMap.get(item.parentId) : undefined;
    let seedIndex = 0;
    let seedTotal = Math.max(1, topLevelItems.length);
    let siblingIndex = 0;
    let siblingCount = 1;
    if (parentNode !== undefined) {
      siblingIndex = siblingCursorByParent.get(parentNode.id) ?? 0;
      siblingCursorByParent.set(parentNode.id, siblingIndex + 1);
      siblingCount = childCountByParent.get(parentNode.id) ?? 1;
    } else {
      seedIndex = topLevelCursor;
      topLevelCursor += 1;
      seedTotal = Math.max(1, topLevelItems.length);
    }

    const coords = seedNodeCoords(
      id,
      seedIndex,
      seedTotal,
      settings.is3d,
      clusterMeta?.id ?? null,
      parentNode,
      siblingIndex,
      siblingCount,
      prev,
    );

    const node: SubagentGraphNode = {
      id,
      label: item.label,
      kind,
      shape,
      status: item.status,
      isActive: item.status === "running",
      isHub: item.isWorkflow || item.childCount >= 2,
      item,
      clusterId: clusterMeta?.id ?? null,
      clusterLabel: clusterMeta?.label ?? null,
      waveIndex,
      startedAt: item.startedAt,
      lastActivityAt: item.lastActivityAt,
      activityScore,
      modelLabel: item.modelLabel,
      branchLabel: item.branchLabel,
      stepLabel: item.stepLabel,
      shortStepLabel: item.shortStepLabel,
      tags,
      matchesQuery: matches,
      degree: 0,
      inDegree: 0,
      outDegree: 0,
      radius: baseR * settings.nodeScale,
      color: nodeColor,
      ...coords,
    };
    nodes.push(node);
    nodeMap.set(id, node);
  }

  const edges: SubagentGraphEdge[] = [];
  const edgeKeySet = new Set<string>();

  const addEdge = (
    source: SubagentGraphNode,
    target: SubagentGraphNode,
    kind: SubagentGraphEdgeKind,
    isRunning: boolean,
    weight: number,
  ) => {
    if (source.id === target.id) return;
    const id = `${source.id}->${target.id}:${kind}`;
    if (edgeKeySet.has(id)) return;
    edgeKeySet.add(id);
    const h = hashString(id);
    const sign = h % 2 === 0 ? 1 : -1;
    const mag = 0.65 + ((h >>> 4) % 50) / 100;
    edges.push({
      id,
      sourceId: source.id,
      targetId: target.id,
      source,
      target,
      kind,
      isRunning,
      bidirectional: false,
      curveOffset: sign * mag,
      phase: ((h >>> 8) % 1000) / 1000,
      weight,
    });
    source.outDegree += 1;
    source.degree += 1;
    target.inDegree += 1;
    target.degree += 1;
  };

  for (const [clusterId, hubId] of clusterHubIds.entries()) {
    const clusterNode = nodeMap.get(hubId);
    if (clusterNode === undefined) continue;
    const info = clusterMembers.get(clusterId);
    const memberCount = info?.topLevelIds.length ?? 2;
    addEdge(
      mainNode,
      clusterNode,
      "spawn",
      clusterNode.isActive,
      1.2 + Math.min(1, memberCount * 0.15),
    );
  }

  for (const item of items) {
    const target = nodeMap.get(item.id);
    if (target === undefined) continue;
    const parentNode =
      item.parentId !== null && item.parentId !== item.id ? nodeMap.get(item.parentId) : undefined;
    if (parentNode !== undefined) {
      const edgeKind: SubagentGraphEdgeKind = parentNode.kind === "workflow" ? "workflow" : "spawn";
      addEdge(
        parentNode,
        target,
        edgeKind,
        item.status === "running",
        item.status === "running" ? 1.4 : 1.0,
      );
      continue;
    }

    const hubId = target.clusterId !== null ? clusterHubIds.get(target.clusterId) : undefined;
    const parent = hubId !== undefined ? (nodeMap.get(hubId) ?? mainNode) : mainNode;
    const edgeKind: SubagentGraphEdgeKind = hubId !== undefined ? "cluster" : "spawn";
    addEdge(
      parent,
      target,
      edgeKind,
      item.status === "running",
      item.status === "running" ? 1.4 : 1.0,
    );
  }

  if (settings.showWaveLinks) {
    const byWave = new Map<number, SubagentGraphNode[]>();
    for (const node of nodes) {
      if ((node.kind !== "agent" && node.kind !== "workflow") || !topLevelIdSet.has(node.id)) {
        continue;
      }
      const bucket = byWave.get(node.waveIndex);
      if (bucket === undefined) {
        byWave.set(node.waveIndex, [node]);
      } else {
        bucket.push(node);
      }
    }
    for (const group of byWave.values()) {
      if (group.length < 2) continue;
      group.sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
      for (let i = 0; i < group.length - 1; i += 1) {
        const current = group[i];
        const next = group[i + 1];
        if (current !== undefined && next !== undefined) {
          addEdge(current, next, "wave", current.isActive && next.isActive, 0.55);
        }
      }
    }
  }

  const clusters: SubagentGraphCluster[] = [];
  for (const [clusterId, info] of clusterEntries) {
    const memberNodes = info.allIds
      .map((id) => nodeMap.get(id))
      .filter((node): node is SubagentGraphNode => node !== undefined);
    if (memberNodes.length === 0) continue;
    const bounds = computeClusterBounds(memberNodes, settings.is3d);
    clusters.push({
      id: clusterId,
      label: info.label,
      color: clusterColorMap.get(clusterId) ?? theme.nodeCluster,
      nodeIds: [...info.allIds],
      cx: bounds.cx,
      cy: bounds.cy,
      cz: bounds.cz,
      radius: bounds.radius,
    });
  }

  if (scope === "local" && localCenterId !== null && nodeMap.has(localCenterId)) {
    const keepIds = new Set<string>([localCenterId]);
    const hop1 = new Set<string>([localCenterId]);
    for (const edge of edges) {
      if (edge.sourceId === localCenterId) hop1.add(edge.targetId);
      if (edge.targetId === localCenterId) hop1.add(edge.sourceId);
    }
    for (const id of hop1) keepIds.add(id);

    for (const edge of edges) {
      const src = edge.source;
      const dst = edge.target;
      if (hop1.has(src.id) && isExpandableHubKind(src.kind)) keepIds.add(dst.id);
      if (hop1.has(dst.id) && isExpandableHubKind(dst.kind)) keepIds.add(src.id);
    }
    keepIds.add("main");

    const filteredNodes = nodes.filter((node) => keepIds.has(node.id));
    const filteredMap = new Map<string, SubagentGraphNode>();
    for (const node of filteredNodes) {
      node.degree = 0;
      node.inDegree = 0;
      node.outDegree = 0;
      filteredMap.set(node.id, node);
    }
    const filteredEdges = edges.filter(
      (edge) => keepIds.has(edge.sourceId) && keepIds.has(edge.targetId),
    );
    for (const edge of filteredEdges) {
      edge.source.outDegree += 1;
      edge.source.degree += 1;
      edge.target.inDegree += 1;
      edge.target.degree += 1;
    }

    const filteredClusters: SubagentGraphCluster[] = [];
    for (const cluster of clusters) {
      const keptMemberIds = cluster.nodeIds.filter((id) => keepIds.has(id));
      if (keptMemberIds.length === 0) continue;
      const keptMemberNodes = keptMemberIds
        .map((id) => filteredMap.get(id))
        .filter((node): node is SubagentGraphNode => node !== undefined);
      if (keptMemberNodes.length === 0) continue;
      const bounds = computeClusterBounds(keptMemberNodes, settings.is3d);
      filteredClusters.push({
        id: cluster.id,
        label: cluster.label,
        color: cluster.color,
        nodeIds: keptMemberIds,
        cx: bounds.cx,
        cy: bounds.cy,
        cz: bounds.cz,
        radius: bounds.radius,
      });
    }

    const filteredMatched = new Set<string>();
    for (const id of matchedIds) {
      if (keepIds.has(id)) filteredMatched.add(id);
    }

    return {
      nodes: filteredNodes,
      edges: filteredEdges,
      clusters: filteredClusters,
      nodeMap: filteredMap,
      newlySpawnedIds: newlySpawnedIds.filter((id) => keepIds.has(id)),
      matchedIds: filteredMatched,
    };
  }

  return {
    nodes,
    edges,
    clusters,
    nodeMap,
    newlySpawnedIds,
    matchedIds,
  };
}

export function findShortestSubagentPath(
  model: SubagentGraphModel,
  startId: string,
  endId: string,
): SubagentGraphPathResult | null {
  if (!model.nodeMap.has(startId) || !model.nodeMap.has(endId)) return null;
  if (startId === endId) {
    return {
      nodeIds: new Set([startId]),
      edgeIds: new Set(),
      orderedNodeIds: [startId],
    };
  }

  const adj = new Map<string, { readonly neighborId: string; readonly edgeId: string }[]>();
  for (const edge of model.edges) {
    let srcList = adj.get(edge.sourceId);
    if (srcList === undefined) {
      srcList = [];
      adj.set(edge.sourceId, srcList);
    }
    srcList.push({ neighborId: edge.targetId, edgeId: edge.id });

    let dstList = adj.get(edge.targetId);
    if (dstList === undefined) {
      dstList = [];
      adj.set(edge.targetId, dstList);
    }
    dstList.push({ neighborId: edge.sourceId, edgeId: edge.id });
  }

  const visited = new Set<string>([startId]);
  const parent = new Map<string, { readonly prevId: string; readonly edgeId: string }>();
  const queue: string[] = [startId];
  let head = 0;

  while (head < queue.length) {
    const current = queue[head];
    head += 1;
    if (current === undefined) break;
    if (current === endId) break;
    const neighbors = adj.get(current);
    if (neighbors === undefined) continue;
    for (const step of neighbors) {
      if (visited.has(step.neighborId)) continue;
      visited.add(step.neighborId);
      parent.set(step.neighborId, { prevId: current, edgeId: step.edgeId });
      queue.push(step.neighborId);
    }
  }

  if (!visited.has(endId)) return null;

  const orderedNodeIds: string[] = [];
  const edgeIds = new Set<string>();
  let cursor: string | undefined = endId;
  while (cursor !== undefined) {
    orderedNodeIds.push(cursor);
    const step = parent.get(cursor);
    if (step === undefined) break;
    edgeIds.add(step.edgeId);
    cursor = step.prevId;
  }
  orderedNodeIds.reverse();
  return {
    nodeIds: new Set(orderedNodeIds),
    edgeIds,
    orderedNodeIds,
  };
}

export function getConnectedSubagentNodes(
  model: SubagentGraphModel,
  nodeId: string,
): readonly SubagentGraphNeighbor[] {
  const map = new Map<
    string,
    {
      readonly node: SubagentGraphNode;
      direction: "in" | "out" | "both";
      edgeKind: SubagentGraphEdgeKind;
    }
  >();

  for (const edge of model.edges) {
    let neighbor: SubagentGraphNode | null = null;
    let direction: "in" | "out" = "out";
    if (edge.sourceId === nodeId) {
      neighbor = edge.target;
      direction = "out";
    } else if (edge.targetId === nodeId) {
      neighbor = edge.source;
      direction = "in";
    }
    if (neighbor === null || neighbor.id === nodeId) continue;

    const existing = map.get(neighbor.id);
    if (existing === undefined) {
      map.set(neighbor.id, { node: neighbor, direction, edgeKind: edge.kind });
    } else if (existing.direction !== direction) {
      existing.direction = "both";
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.node.isHub !== b.node.isHub) return a.node.isHub ? -1 : 1;
    if (a.node.isActive !== b.node.isActive) return a.node.isActive ? -1 : 1;
    return a.node.label.localeCompare(b.node.label);
  });
}
