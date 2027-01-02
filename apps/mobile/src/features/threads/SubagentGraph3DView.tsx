import { secondTick } from "@t3tools/client-runtime/clock";
import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import type {
  ThreadSubagentOverviewRow,
  ThreadSubagentsOverview,
} from "@t3tools/client-runtime/state/thread-subagents";
import { adaptThreadSubagentsToGraphInput } from "@t3tools/client-runtime/subagent-graph/adapter";
import {
  buildSubagentGraphData,
  formatGraphDuration,
} from "@t3tools/client-runtime/subagent-graph/graph-data";
import {
  computeFitSubagentCamera,
  createDefaultSubagentCamera,
  disperseSubagentNodesZ,
  projectSubagentWorldPoint,
  stepSubagentPhysics,
} from "@t3tools/client-runtime/subagent-graph/physics";
import {
  DEFAULT_SUBAGENT_GRAPH_SETTINGS,
  mixColors,
  resolveStaticSubagentGraphTheme,
  rgba,
  type SubagentGraphLayoutMode,
  type SubagentGraphSettings,
  type SubagentGraphThemePalette,
} from "@t3tools/client-runtime/subagent-graph/themes";
import type {
  SubagentGraphCameraState,
  SubagentGraphEdge,
  SubagentGraphNode,
  SubagentGraphProjectedPoint,
  SubagentGraphStatus,
} from "@t3tools/client-runtime/subagent-graph/types";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { truncate } from "@t3tools/shared/String";
import { BlurView } from "expo-blur";
import * as Haptics from "expo-haptics";
import { msg, part, plural, T, useGT, useMessages, Var } from "gt-react-native";
import { useLayoutEffect, useMemo, useState } from "react";
import {
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  RadialGradient,
  Rect,
  Stop,
  Text as SvgText,
} from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { MessageResolver } from "../../i18n/messages";

export interface SubagentGraph3DViewProps {
  readonly overview: ThreadSubagentsOverview;
  readonly currentThreadId: ThreadId;
  readonly mainThreadTitle?: string | null | undefined;
  readonly mainThreadActive?: boolean | undefined;
  readonly parentShell: OrchestrationV2ThreadShell | null;
  readonly projectsById: ReadonlyMap<ProjectId, OrchestrationProjectShell>;
  readonly providersByInstanceId: ReadonlyMap<
    string,
    Pick<ServerProvider, "instanceId" | "driver" | "models">
  >;
  readonly onOpenRow: (row: ThreadSubagentOverviewRow) => void;
  readonly onOpenWorkflowMember: (childThreadId: ThreadId) => void;
  readonly bottomInset?: number | undefined;
}

const LAYOUT_CYCLE: readonly SubagentGraphLayoutMode[] = [
  "constellation",
  "orbital",
  "sphere",
  "helix",
  "solar",
  "galaxy",
];

const PHYSICS_SETTLE_ITERATIONS = 44;
const RING_SEGMENTS = 40;
const HORIZON_RADII = [130, 225, 320] as const;
const TAP_SLOP_PX = 8;
const ORBIT_SENSITIVITY = 0.0085;
const MIN_PITCH = -1.35;
const MAX_PITCH = 1.35;
const MIN_ZOOM_2D = 0.28;
const MAX_ZOOM_2D = 3.2;
const MIN_DISTANCE_3D = 180;
const MAX_DISTANCE_3D = 1550;
const ZOOM_STEP_FACTOR = 1.24;

interface StarSpec {
  readonly id: string;
  readonly u: number;
  readonly v: number;
  readonly radius: number;
  readonly opacity: number;
  readonly color: string;
  readonly parallax: number;
}

const STAR_COLORS = ["#f3e8ff", "#bae6fd", "#ddd6fe", "#fde68a", "#c4b5fd"] as const;

const STARFIELD: readonly StarSpec[] = (() => {
  let seed = 0x9e3779b9;
  const nextRand = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const stars: StarSpec[] = [];
  for (let i = 0; i < 64; i += 1) {
    const colorIndex = Math.floor(nextRand() * STAR_COLORS.length);
    stars.push({
      id: `star-${i}`,
      u: nextRand(),
      v: nextRand(),
      radius: 0.55 + nextRand() * nextRand() * 1.15,
      opacity: 0.16 + nextRand() * 0.42,
      color: STAR_COLORS[colorIndex] ?? "#f3e8ff",
      parallax: 0.2 + nextRand() * 0.75,
    });
  }
  return stars;
})();

interface ProjectedNodeEntry {
  readonly node: SubagentGraphNode;
  readonly projected: SubagentGraphProjectedPoint;
  readonly screenRadius: number;
  readonly depthFactor: number;
}

interface ProjectedEdgeEntry {
  readonly edge: SubagentGraphEdge;
  readonly path: string;
  readonly pulseX: number;
  readonly pulseY: number;
  readonly avgDepth: number;
  readonly depthFactor: number;
  readonly baseColor: string;
}

interface GestureContextSnapshot {
  readonly camera: SubagentGraphCameraState;
  readonly is3d: boolean;
  readonly scopeKey: string;
  readonly projectedNodes: readonly ProjectedNodeEntry[];
}

interface DragTracker {
  startCamera: SubagentGraphCameraState;
  anchorDx: number;
  anchorDy: number;
  maxMove: number;
  hasDragged: boolean;
  pinchStartDistance: number | null;
  pinchStartZoom: number;
  pinchStartCameraDistance: number;
  wasPinching: boolean;
}

interface GraphPanController {
  readonly panResponder: ReturnType<typeof PanResponder.create>;
  readonly updateContext: (next: GestureContextSnapshot) => void;
}

function createGraphPanController(callbacks: {
  readonly onCameraChange: (scopeKey: string, camera: SubagentGraphCameraState) => void;
  readonly onSelectNode: (nodeId: string | null) => void;
}): GraphPanController {
  let ctx: GestureContextSnapshot = {
    camera: createDefaultSubagentCamera(),
    is3d: DEFAULT_SUBAGENT_GRAPH_SETTINGS.is3d,
    scopeKey: `${DEFAULT_SUBAGENT_GRAPH_SETTINGS.is3d ? "3d" : "2d"}:${DEFAULT_SUBAGENT_GRAPH_SETTINGS.layoutMode}`,
    projectedNodes: [],
  };
  let drag: DragTracker = {
    startCamera: createDefaultSubagentCamera(),
    anchorDx: 0,
    anchorDy: 0,
    maxMove: 0,
    hasDragged: false,
    pinchStartDistance: null,
    pinchStartZoom: 1,
    pinchStartCameraDistance: 540,
    wasPinching: false,
  };

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      drag = {
        startCamera: { ...ctx.camera },
        anchorDx: 0,
        anchorDy: 0,
        maxMove: 0,
        hasDragged: false,
        pinchStartDistance: null,
        pinchStartZoom: ctx.camera.zoom,
        pinchStartCameraDistance: ctx.camera.distance,
        wasPinching: false,
      };
    },
    onPanResponderMove: (evt, gestureState) => {
      const touches = evt.nativeEvent.touches;

      if (touches.length >= 2) {
        const first = touches[0];
        const second = touches[1];
        if (first !== undefined && second !== undefined) {
          const dist = Math.hypot(second.pageX - first.pageX, second.pageY - first.pageY);
          if (drag.pinchStartDistance === null || drag.pinchStartDistance < 1) {
            drag.pinchStartDistance = Math.max(1, dist);
            drag.pinchStartZoom = ctx.camera.zoom;
            drag.pinchStartCameraDistance = ctx.camera.distance;
            drag.wasPinching = true;
            drag.hasDragged = true;
            drag.maxMove = TAP_SLOP_PX + 1;
            return;
          }
          const ratio = clamp(dist / drag.pinchStartDistance, 0.25, 4);
          const nextCamera: SubagentGraphCameraState = ctx.is3d
            ? {
                ...ctx.camera,
                distance: clamp(
                  drag.pinchStartCameraDistance / ratio,
                  MIN_DISTANCE_3D,
                  MAX_DISTANCE_3D,
                ),
              }
            : {
                ...ctx.camera,
                zoom: clamp(drag.pinchStartZoom * ratio, MIN_ZOOM_2D, MAX_ZOOM_2D),
              };
          callbacks.onCameraChange(ctx.scopeKey, nextCamera);
          return;
        }
      }

      if (drag.wasPinching) {
        drag.wasPinching = false;
        drag.pinchStartDistance = null;
        drag.startCamera = { ...ctx.camera };
        drag.anchorDx = gestureState.dx;
        drag.anchorDy = gestureState.dy;
      }

      const moveDist = Math.hypot(gestureState.dx, gestureState.dy);
      if (moveDist > drag.maxMove) {
        drag.maxMove = moveDist;
      }
      if (!drag.hasDragged) {
        if (moveDist <= 4) return;
        drag.hasDragged = true;
        drag.startCamera = { ...ctx.camera };
        drag.anchorDx = gestureState.dx;
        drag.anchorDy = gestureState.dy;
        return;
      }

      const dx = gestureState.dx - drag.anchorDx;
      const dy = gestureState.dy - drag.anchorDy;

      if (ctx.is3d) {
        const nextCamera: SubagentGraphCameraState = {
          ...drag.startCamera,
          yaw: drag.startCamera.yaw + dx * ORBIT_SENSITIVITY,
          pitch: clamp(drag.startCamera.pitch + dy * ORBIT_SENSITIVITY, MIN_PITCH, MAX_PITCH),
        };
        callbacks.onCameraChange(ctx.scopeKey, nextCamera);
      } else {
        const zoom = Math.max(0.1, drag.startCamera.zoom);
        const nextCamera: SubagentGraphCameraState = {
          ...drag.startCamera,
          panX: drag.startCamera.panX - dx / zoom,
          panY: drag.startCamera.panY - dy / zoom,
        };
        callbacks.onCameraChange(ctx.scopeKey, nextCamera);
      }
    },
    onPanResponderRelease: (evt) => {
      if (drag.wasPinching || drag.maxMove > TAP_SLOP_PX) return;

      const tapX = evt.nativeEvent.locationX;
      const tapY = evt.nativeEvent.locationY;
      const hit = hitTestProjectedNode(tapX, tapY, ctx.projectedNodes, ctx.is3d);
      callbacks.onSelectNode(hit?.id ?? null);
    },
  });

  return {
    panResponder,
    updateContext(next) {
      ctx = next;
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function wrapUnit(value: number): number {
  const mod = value % 1;
  return mod < 0 ? mod + 1 : mod;
}

function buildHexagonPoints(cx: number, cy: number, radius: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 3;
    const x = cx + Math.cos(angle) * radius;
    const y = cy + Math.sin(angle) * radius;
    pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
  }
  return pts.join(" ");
}

function buildDiamondPoints(cx: number, cy: number, radius: number): string {
  return [
    `${cx.toFixed(1)},${(cy - radius).toFixed(1)}`,
    `${(cx + radius).toFixed(1)},${cy.toFixed(1)}`,
    `${cx.toFixed(1)},${(cy + radius).toFixed(1)}`,
    `${(cx - radius).toFixed(1)},${cy.toFixed(1)}`,
  ].join(" ");
}

function buildHorizonRingPath3D(
  radius: number,
  camera: SubagentGraphCameraState,
  width: number,
  height: number,
  fov: number,
): string | null {
  const segments: string[] = [];
  let penDown = false;
  let allVisible = true;
  for (let i = 0; i <= RING_SEGMENTS; i += 1) {
    const angle = (i / RING_SEGMENTS) * Math.PI * 2;
    const point = projectSubagentWorldPoint(
      Math.cos(angle) * radius,
      0,
      Math.sin(angle) * radius,
      camera,
      width,
      height,
      true,
      fov,
    );
    if (!point.visible) {
      penDown = false;
      allVisible = false;
      continue;
    }
    segments.push(`${penDown ? "L" : "M"} ${point.sx.toFixed(1)} ${point.sy.toFixed(1)}`);
    penDown = true;
  }
  if (segments.length < 2) return null;
  return allVisible ? `${segments.join(" ")} Z` : segments.join(" ");
}

function resolveLayoutLabel(mode: SubagentGraphLayoutMode, resolve: MessageResolver): string {
  switch (mode) {
    case "constellation":
      return resolve(msg({ context: "subagent graph layout mode" })`Constellation`);
    case "orbital":
      return resolve(msg({ context: "subagent graph layout mode" })`Orbital`);
    case "sphere":
      return resolve(msg({ context: "subagent graph layout mode" })`Sphere`);
    case "helix":
      return resolve(msg({ context: "subagent graph layout mode" })`Helix`);
    case "solar":
      return resolve(msg({ context: "subagent graph layout mode" })`Solar`);
    case "galaxy":
      return resolve(msg({ context: "subagent graph layout mode" })`Galaxy`);
  }
}

function resolveStatusLabel(status: SubagentGraphStatus, resolve: MessageResolver): string {
  switch (status) {
    case "running":
      return resolve(msg({ context: "agent status" })`Running`);
    case "done":
      return resolve(msg({ context: "agent status" })`Completed`);
    case "failed":
      return resolve(msg({ context: "agent status" })`Failed`);
    case "stopped":
      return resolve(msg({ context: "agent status" })`Stopped`);
  }
}

function resolveKindBadgeLabel(
  kind: SubagentGraphNode["kind"],
  resolve: MessageResolver,
): string | null {
  switch (kind) {
    case "hub":
      return resolve(msg({ context: "graph central hub node" })`Hub`);
    case "workflow":
      return resolve(msg({ context: "subagent workflow group" })`Workflow`);
    case "cluster":
      return resolve(msg({ context: "subagent graph cluster node" })`Cluster`);
    case "agent":
      return null;
  }
}

function node2DLayerPriority(node: SubagentGraphNode, selectedNodeId: string | null): number {
  if (node.id === selectedNodeId) return 4;
  if (node.kind === "hub") return 3;
  if (node.isActive) return 2;
  if (node.kind === "workflow" || node.kind === "cluster") return 1;
  return 0;
}

function hitTestProjectedNode(
  tapX: number,
  tapY: number,
  projectedNodes: readonly ProjectedNodeEntry[],
  is3d: boolean,
): SubagentGraphNode | null {
  let best: ProjectedNodeEntry | null = null;
  let bestDist = Infinity;
  for (const entry of projectedNodes) {
    const hitRadius = Math.max(28, entry.screenRadius + 16);
    const dist = Math.hypot(entry.projected.sx - tapX, entry.projected.sy - tapY);
    if (dist > hitRadius) continue;
    if (
      best === null ||
      dist < bestDist - 4 ||
      (Math.abs(dist - bestDist) <= 4 && is3d && entry.projected.depth < best.projected.depth)
    ) {
      best = entry;
      bestDist = dist;
    }
  }
  return best?.node ?? null;
}

export function SubagentGraph3DView(props: SubagentGraph3DViewProps) {
  const {
    overview,
    currentThreadId,
    mainThreadTitle,
    mainThreadActive,
    parentShell,
    projectsById,
    providersByInstanceId,
    onOpenRow,
    onOpenWorkflowMember,
    bottomInset = 0,
  } = props;

  const gt = useGT();
  const messages = useMessages();
  const [mountNowMs] = useState(() => secondTick.getSnapshot());
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const [is3d, setIs3d] = useState(DEFAULT_SUBAGENT_GRAPH_SETTINGS.is3d);
  const [layoutIndex, setLayoutIndex] = useState(0);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [userCamera, setUserCamera] = useState<{
    readonly scopeKey: string;
    readonly camera: SubagentGraphCameraState;
  } | null>(null);

  const layoutMode = LAYOUT_CYCLE[layoutIndex] ?? "constellation";
  const scopeKey = `${is3d ? "3d" : "2d"}:${layoutMode}`;

  const settings: SubagentGraphSettings = useMemo(
    () => ({
      ...DEFAULT_SUBAGENT_GRAPH_SETTINGS,
      is3d,
      layoutMode,
    }),
    [is3d, layoutMode],
  );
  const theme: SubagentGraphThemePalette = resolveStaticSubagentGraphTheme(settings.themeId);

  const currentProject =
    parentShell !== null ? (projectsById.get(parentShell.projectId) ?? null) : null;

  const mainModelLabel = useMemo(() => {
    if (parentShell === null) return null;
    const provider = providersByInstanceId.get(parentShell.providerInstanceId);
    const meta = resolveSubagentMetadata(
      {
        model: parentShell.modelSelection.model,
        modelSelection: parentShell.modelSelection,
        provider,
      },
      messages,
    );
    return meta.modelSlug !== null ? meta.modelLabel : null;
  }, [parentShell, providersByInstanceId, messages]);

  const adapted = useMemo(
    () =>
      adaptThreadSubagentsToGraphInput({
        overview,
        currentThreadId,
        mainThreadTitle,
        mainThreadActive,
        mainModelLabel,
        currentThread: parentShell,
        currentProject,
        projectsById,
        providersByInstanceId,
        nowMs: mountNowMs,
        resolve: messages,
      }),
    [
      overview,
      currentThreadId,
      mainThreadTitle,
      mainThreadActive,
      mainModelLabel,
      parentShell,
      currentProject,
      projectsById,
      providersByInstanceId,
      mountNowMs,
      messages,
    ],
  );

  const model = useMemo(() => {
    const built = buildSubagentGraphData({
      items: adapted.items,
      summary: adapted.summary,
      mainLabel: adapted.mainLabel,
      mainStatus: adapted.mainStatus,
      mainModelLabel: adapted.mainModelLabel,
      now: mountNowMs,
      settings,
      theme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
      resolve: messages,
    });
    if (settings.is3d) {
      disperseSubagentNodesZ(built.nodes);
    }
    for (let i = 0; i < PHYSICS_SETTLE_ITERATIONS; i += 1) {
      const cooling =
        i < 20
          ? 1
          : Math.max(0.22, 1 - ((i - 20) / Math.max(1, PHYSICS_SETTLE_ITERATIONS - 20)) * 0.78);
      const kinetic = stepSubagentPhysics(built, settings, settings.is3d, null, cooling);
      if (i >= 18 && kinetic < 0.004) break;
    }
    return built;
  }, [adapted, mountNowMs, settings, theme, messages]);

  const baseCamera = useMemo(
    () =>
      computeFitSubagentCamera(
        model.nodes,
        viewport.width,
        viewport.height,
        is3d,
        settings.fov3d,
        createDefaultSubagentCamera(),
      ),
    [model.nodes, viewport.width, viewport.height, is3d, settings.fov3d],
  );

  const activeCamera =
    userCamera !== null && userCamera.scopeKey === scopeKey ? userCamera.camera : baseCamera;

  const selectedNode = selectedNodeId !== null ? (model.nodeMap.get(selectedNodeId) ?? null) : null;

  const highlighted = useMemo(() => {
    if (selectedNode === null) return null;
    const nodeIds = new Set<string>([selectedNode.id]);
    const edgeIds = new Set<string>();
    for (const edge of model.edges) {
      if (edge.sourceId === selectedNode.id || edge.targetId === selectedNode.id) {
        edgeIds.add(edge.id);
        nodeIds.add(edge.sourceId);
        nodeIds.add(edge.targetId);
      }
    }
    return { nodeIds, edgeIds };
  }, [model.edges, selectedNode]);

  const projectedData = useMemo(() => {
    if (viewport.width <= 0 || viewport.height <= 0) {
      return {
        nodes: [] as ProjectedNodeEntry[],
        edges: [] as ProjectedEdgeEntry[],
        haloGradientByColor: new Map<string, string>(),
        haloColors: [] as Array<{ readonly id: string; readonly color: string }>,
      };
    }

    const byId = new Map<string, ProjectedNodeEntry>();
    const projectedNodes: ProjectedNodeEntry[] = [];
    const haloGradientByColor = new Map<string, string>();
    const haloColors: Array<{ readonly id: string; readonly color: string }> = [];

    for (const node of model.nodes) {
      const projected = projectSubagentWorldPoint(
        node.x,
        node.y,
        node.z,
        activeCamera,
        viewport.width,
        viewport.height,
        is3d,
        settings.fov3d,
      );
      if (!projected.visible) continue;
      const screenRadius = clamp(node.radius * projected.scale, 5.5, 28);
      const depthFactor = is3d
        ? clamp(
            1 -
              ((projected.depth - activeCamera.distance) /
                Math.max(120, activeCamera.distance * 1.4)) *
                settings.depthFog3d,
            0.36,
            1,
          )
        : 1;
      const entry: ProjectedNodeEntry = {
        node,
        projected,
        screenRadius,
        depthFactor,
      };
      byId.set(node.id, entry);
      projectedNodes.push(entry);

      if (!haloGradientByColor.has(node.color)) {
        const gradId = `node-halo-${haloColors.length}`;
        haloGradientByColor.set(node.color, gradId);
        haloColors.push({ id: gradId, color: node.color });
      }
    }

    if (is3d) {
      projectedNodes.sort((a, b) => b.projected.depth - a.projected.depth);
    } else {
      projectedNodes.sort(
        (a, b) =>
          node2DLayerPriority(a.node, selectedNode?.id ?? null) -
          node2DLayerPriority(b.node, selectedNode?.id ?? null),
      );
    }

    const projectedEdges: ProjectedEdgeEntry[] = [];
    for (const edge of model.edges) {
      const src = byId.get(edge.sourceId);
      const dst = byId.get(edge.targetId);
      if (src === undefined || dst === undefined) continue;
      const dx = dst.projected.sx - src.projected.sx;
      const dy = dst.projected.sy - src.projected.sy;
      const len = Math.hypot(dx, dy);
      if (len < 1) continue;

      const mx = (src.projected.sx + dst.projected.sx) * 0.5;
      const my = (src.projected.sy + dst.projected.sy) * 0.5;
      const curveFactor = edge.kind === "wave" ? 0.22 : 0.17;
      const curveMag = Math.min(44, len * curveFactor) * edge.curveOffset;
      const cpx = mx + (-dy / len) * curveMag;
      const cpy = my + (dx / len) * curveMag;

      const path = `M ${src.projected.sx.toFixed(1)} ${src.projected.sy.toFixed(1)} Q ${cpx.toFixed(1)} ${cpy.toFixed(1)} ${dst.projected.sx.toFixed(1)} ${dst.projected.sy.toFixed(1)}`;
      const t = 0.34 + edge.phase * 0.32;
      const invT = 1 - t;
      const pulseX = invT * invT * src.projected.sx + 2 * invT * t * cpx + t * t * dst.projected.sx;
      const pulseY = invT * invT * src.projected.sy + 2 * invT * t * cpy + t * t * dst.projected.sy;
      const avgDepth = (src.projected.depth + dst.projected.depth) * 0.5;
      const depthFactor = (src.depthFactor + dst.depthFactor) * 0.5;
      const baseColor = mixColors(edge.source.color, edge.target.color, 0.5);

      projectedEdges.push({
        edge,
        path,
        pulseX,
        pulseY,
        avgDepth,
        depthFactor,
        baseColor,
      });
    }

    projectedEdges.sort((a, b) => {
      if (is3d && Math.abs(b.avgDepth - a.avgDepth) > 1) {
        return b.avgDepth - a.avgDepth;
      }
      return Number(a.edge.isRunning) - Number(b.edge.isRunning);
    });

    return {
      nodes: projectedNodes,
      edges: projectedEdges,
      haloGradientByColor,
      haloColors,
    };
  }, [
    activeCamera,
    is3d,
    model.edges,
    model.nodes,
    selectedNode?.id,
    settings.depthFog3d,
    settings.fov3d,
    viewport.height,
    viewport.width,
  ]);

  const [panController] = useState(() =>
    createGraphPanController({
      onCameraChange: (nextScopeKey, camera) => {
        setUserCamera({ scopeKey: nextScopeKey, camera });
      },
      onSelectNode: (nodeId) => {
        if (nodeId !== null) {
          void Haptics.selectionAsync();
        }
        setSelectedNodeId(nodeId);
      },
    }),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps stable PanResponder controller synced with latest camera and projected nodes without resetting active touch gestures.
  useLayoutEffect(() => {
    panController.updateContext({
      camera: activeCamera,
      is3d,
      scopeKey,
      projectedNodes: projectedData.nodes,
    });
  }, [panController, activeCamera, is3d, scopeKey, projectedData.nodes]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width <= 0 || height <= 0) return;
    setViewport((prev) =>
      Math.abs(prev.width - width) < 0.5 && Math.abs(prev.height - height) < 0.5
        ? prev
        : { width, height },
    );
  };

  const handleSetMode = (next3d: boolean) => {
    if (next3d === is3d) return;
    void Haptics.selectionAsync();
    setIs3d(next3d);
    setUserCamera(null);
  };

  const handleCycleLayout = () => {
    void Haptics.selectionAsync();
    setLayoutIndex((current) => (current + 1) % LAYOUT_CYCLE.length);
    setUserCamera(null);
  };

  const handleFitCamera = () => {
    void Haptics.selectionAsync();
    setUserCamera(null);
  };

  const handleZoomBy = (direction: "in" | "out") => {
    void Haptics.selectionAsync();
    const factor = direction === "in" ? ZOOM_STEP_FACTOR : 1 / ZOOM_STEP_FACTOR;
    const nextCamera: SubagentGraphCameraState = is3d
      ? {
          ...activeCamera,
          distance: clamp(activeCamera.distance / factor, MIN_DISTANCE_3D, MAX_DISTANCE_3D),
        }
      : {
          ...activeCamera,
          zoom: clamp(activeCamera.zoom * factor, MIN_ZOOM_2D, MAX_ZOOM_2D),
        };
    setUserCamera({ scopeKey, camera: nextCamera });
  };

  const selectedRow =
    selectedNode !== null ? (adapted.rowByNodeId.get(selectedNode.id) ?? null) : null;
  const selectedWorkflowMemberThreadId =
    selectedNode !== null
      ? (adapted.workflowMemberThreadIdByNodeId.get(selectedNode.id) ?? null)
      : null;
  const canOpenSelectedRow =
    selectedRow !== null &&
    (selectedRow.childThreadId !== null ||
      selectedRow.subagent?.remoteChild !== undefined ||
      selectedRow.rawSubagent?.remoteChild !== undefined);
  const canOpenSelected = canOpenSelectedRow || selectedWorkflowMemberThreadId !== null;

  const handleOpenSelected = () => {
    if (selectedWorkflowMemberThreadId !== null) {
      void Haptics.selectionAsync();
      onOpenWorkflowMember(selectedWorkflowMemberThreadId);
      return;
    }
    if (canOpenSelectedRow && selectedRow !== null) {
      void Haptics.selectionAsync();
      onOpenRow(selectedRow);
    }
  };

  const horizonVisuals = useMemo(() => {
    if (viewport.width <= 0 || viewport.height <= 0) {
      return {
        rings3d: [] as Array<{ readonly id: string; readonly d: string }>,
        axes3d: [] as Array<{
          readonly id: string;
          readonly x1: number;
          readonly y1: number;
          readonly x2: number;
          readonly y2: number;
        }>,
        origin2d: null as SubagentGraphProjectedPoint | null,
      };
    }

    if (!is3d) {
      const origin2d = projectSubagentWorldPoint(
        0,
        0,
        0,
        activeCamera,
        viewport.width,
        viewport.height,
        false,
        settings.fov3d,
      );
      return {
        rings3d: [],
        axes3d: [],
        origin2d,
      };
    }

    const rings3d: Array<{ readonly id: string; readonly d: string }> = [];
    for (const radius of HORIZON_RADII) {
      const d = buildHorizonRingPath3D(
        radius,
        activeCamera,
        viewport.width,
        viewport.height,
        settings.fov3d,
      );
      if (d !== null) {
        rings3d.push({ id: `horizon-${radius}`, d });
      }
    }

    const axisSpan = HORIZON_RADII[HORIZON_RADII.length - 1] ?? 320;
    const axes3d: Array<{
      readonly id: string;
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
    }> = [];
    const xStart = projectSubagentWorldPoint(
      -axisSpan,
      0,
      0,
      activeCamera,
      viewport.width,
      viewport.height,
      true,
      settings.fov3d,
    );
    const xEnd = projectSubagentWorldPoint(
      axisSpan,
      0,
      0,
      activeCamera,
      viewport.width,
      viewport.height,
      true,
      settings.fov3d,
    );
    if (xStart.visible && xEnd.visible) {
      axes3d.push({ id: "axis-x", x1: xStart.sx, y1: xStart.sy, x2: xEnd.sx, y2: xEnd.sy });
    }
    const zStart = projectSubagentWorldPoint(
      0,
      0,
      -axisSpan,
      activeCamera,
      viewport.width,
      viewport.height,
      true,
      settings.fov3d,
    );
    const zEnd = projectSubagentWorldPoint(
      0,
      0,
      axisSpan,
      activeCamera,
      viewport.width,
      viewport.height,
      true,
      settings.fov3d,
    );
    if (zStart.visible && zEnd.visible) {
      axes3d.push({ id: "axis-z", x1: zStart.sx, y1: zStart.sy, x2: zEnd.sx, y2: zEnd.sy });
    }

    return {
      rings3d,
      axes3d,
      origin2d: null,
    };
  }, [activeCamera, is3d, settings.fov3d, viewport.height, viewport.width]);

  const clusterNebulae = useMemo(() => {
    if (viewport.width <= 0 || viewport.height <= 0 || model.clusters.length === 0) {
      return [];
    }
    const results: Array<{
      readonly id: string;
      readonly cx: number;
      readonly cy: number;
      readonly r: number;
      readonly color: string;
    }> = [];
    for (const cluster of model.clusters) {
      if (cluster.nodeIds.length < 2) continue;
      const center = projectSubagentWorldPoint(
        cluster.cx,
        cluster.cy,
        cluster.cz,
        activeCamera,
        viewport.width,
        viewport.height,
        is3d,
        settings.fov3d,
      );
      if (!center.visible) continue;
      const radius = clamp(cluster.radius * center.scale * 0.85, 28, 180);
      results.push({
        id: `cluster-nebula-${cluster.id}`,
        cx: center.sx,
        cy: center.sy,
        r: radius,
        color: cluster.color,
      });
    }
    return results;
  }, [activeCamera, is3d, model.clusters, settings.fov3d, viewport.height, viewport.width]);

  const layoutLabel = resolveLayoutLabel(layoutMode, messages);
  const mode2dLabel = gt({ context: "graph dimension mode" })`2D`;
  const mode3dLabel = gt({ context: "graph dimension mode" })`3D`;
  const fitLabel = gt({ context: "verb, resets graph camera to fit all nodes" })`Fit`;
  const openLabel = gt({ context: "verb, opens a thread" })`Open`;

  const totalCount = adapted.summary.total;
  const runningCount = adapted.summary.running;
  const summaryLabel =
    runningCount > 0
      ? gt`${{ running: runningCount }}/${{ total: totalCount }} running`
      : gt`${plural({ count: totalCount }, { one: part`${{ count: totalCount }} agent`, other: part`${{ count: totalCount }} agents` })}`;

  const selectedStatusLabel =
    selectedNode !== null ? resolveStatusLabel(selectedNode.status, messages) : null;
  const selectedKindLabel =
    selectedNode !== null ? resolveKindBadgeLabel(selectedNode.kind, messages) : null;
  const selectedDurationLabel =
    selectedNode?.item != null
      ? (() => {
          const endMs = selectedNode.item.endedAt ?? mountNowMs;
          const durationMs = endMs - selectedNode.item.startedAt;
          return durationMs >= 1000 ? formatGraphDuration(durationMs) : null;
        })()
      : null;
  const selectedPreviewText =
    selectedNode !== null
      ? (selectedNode.item?.failureText ??
        selectedNode.item?.previewText ??
        (selectedNode.stepLabel && selectedNode.stepLabel !== selectedStatusLabel
          ? selectedNode.stepLabel
          : null))
      : null;
  const showSelectedStepChip =
    selectedNode !== null &&
    selectedNode.shortStepLabel.length > 0 &&
    selectedNode.shortStepLabel !== selectedStatusLabel &&
    selectedNode.shortStepLabel !== selectedPreviewText;

  const starOffsetX = is3d ? -activeCamera.yaw * 0.12 : -activeCamera.panX * 0.00035;
  const starOffsetY = is3d ? -activeCamera.pitch * 0.12 : -activeCamera.panY * 0.00035;
  const cardBottomOffset = Math.max(bottomInset, 12);

  return (
    <View
      className="relative flex-1 overflow-hidden"
      style={{ backgroundColor: theme.bgTop }}
      onLayout={handleLayout}
    >
      {/* PanResponder sits on the viewport View while SVG ignores touches so tap locationX/Y stay exact. */}
      <View style={StyleSheet.absoluteFill} {...panController.panResponder.panHandlers}>
        {viewport.width > 0 && viewport.height > 0 ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width={viewport.width} height={viewport.height}>
              <Defs>
                <LinearGradient id="cosmic-bg" x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0%" stopColor={theme.bgTop} />
                  <Stop offset="55%" stopColor="#0c0618" />
                  <Stop offset="100%" stopColor={theme.bgBottom} />
                </LinearGradient>
                <RadialGradient id="nebula-glow" cx="50%" cy="44%" r="62%">
                  <Stop offset="0%" stopColor={theme.nodeDefault} stopOpacity="0.16" />
                  <Stop offset="50%" stopColor={theme.accent} stopOpacity="0.06" />
                  <Stop offset="100%" stopColor={theme.bgBottom} stopOpacity="0" />
                </RadialGradient>
                <RadialGradient id="core-aura" cx="50%" cy="48%" r="34%">
                  <Stop offset="0%" stopColor={theme.nodeActive} stopOpacity="0.1" />
                  <Stop offset="100%" stopColor={theme.bgTop} stopOpacity="0" />
                </RadialGradient>
                {projectedData.haloColors.map((entry) => (
                  <RadialGradient key={entry.id} id={entry.id} cx="50%" cy="50%" r="50%">
                    <Stop offset="0%" stopColor={entry.color} stopOpacity="0.52" />
                    <Stop offset="44%" stopColor={entry.color} stopOpacity="0.16" />
                    <Stop offset="100%" stopColor={entry.color} stopOpacity="0" />
                  </RadialGradient>
                ))}
              </Defs>

              <Rect
                x={0}
                y={0}
                width={viewport.width}
                height={viewport.height}
                fill="url(#cosmic-bg)"
              />
              <Rect
                x={0}
                y={0}
                width={viewport.width}
                height={viewport.height}
                fill="url(#nebula-glow)"
              />
              <Rect
                x={0}
                y={0}
                width={viewport.width}
                height={viewport.height}
                fill="url(#core-aura)"
              />

              <G>
                {STARFIELD.map((star) => {
                  const sx = wrapUnit(star.u + starOffsetX * star.parallax) * viewport.width;
                  const sy = wrapUnit(star.v + starOffsetY * star.parallax) * viewport.height;
                  return (
                    <Circle
                      key={star.id}
                      cx={sx}
                      cy={sy}
                      r={star.radius}
                      fill={star.color}
                      fillOpacity={star.opacity}
                    />
                  );
                })}
              </G>

              <G>
                {is3d ? (
                  <>
                    {horizonVisuals.axes3d.map((axis) => (
                      <Line
                        key={axis.id}
                        x1={axis.x1}
                        y1={axis.y1}
                        x2={axis.x2}
                        y2={axis.y2}
                        stroke={theme.nodeDefault}
                        strokeOpacity={0.11}
                        strokeWidth={1}
                        strokeDasharray="3 6"
                      />
                    ))}
                    {horizonVisuals.rings3d.map((ring, idx) => (
                      <Path
                        key={ring.id}
                        d={ring.d}
                        fill="none"
                        stroke={theme.nodeDefault}
                        strokeOpacity={idx === 0 ? 0.16 : 0.1}
                        strokeWidth={idx === 0 ? 1.1 : 0.9}
                        strokeDasharray={idx === 1 ? "4 6" : undefined}
                      />
                    ))}
                  </>
                ) : horizonVisuals.origin2d !== null ? (
                  <>
                    <Line
                      x1={horizonVisuals.origin2d.sx - 340 * activeCamera.zoom}
                      y1={horizonVisuals.origin2d.sy}
                      x2={horizonVisuals.origin2d.sx + 340 * activeCamera.zoom}
                      y2={horizonVisuals.origin2d.sy}
                      stroke={theme.nodeDefault}
                      strokeOpacity={0.09}
                      strokeWidth={1}
                      strokeDasharray="3 6"
                    />
                    <Line
                      x1={horizonVisuals.origin2d.sx}
                      y1={horizonVisuals.origin2d.sy - 340 * activeCamera.zoom}
                      x2={horizonVisuals.origin2d.sx}
                      y2={horizonVisuals.origin2d.sy + 340 * activeCamera.zoom}
                      stroke={theme.nodeDefault}
                      strokeOpacity={0.09}
                      strokeWidth={1}
                      strokeDasharray="3 6"
                    />
                    {HORIZON_RADII.map((radius, idx) => (
                      <Circle
                        key={`orbit-2d-${radius}`}
                        cx={horizonVisuals.origin2d!.sx}
                        cy={horizonVisuals.origin2d!.sy}
                        r={Math.max(12, radius * activeCamera.zoom)}
                        fill="none"
                        stroke={theme.nodeDefault}
                        strokeOpacity={idx === 0 ? 0.15 : 0.095}
                        strokeWidth={1}
                        strokeDasharray={idx === 1 ? "4 6" : undefined}
                      />
                    ))}
                  </>
                ) : null}
              </G>

              <G>
                {clusterNebulae.map((nebula) => (
                  <Circle
                    key={nebula.id}
                    cx={nebula.cx}
                    cy={nebula.cy}
                    r={nebula.r}
                    fill={nebula.color}
                    fillOpacity={0.045}
                    stroke={nebula.color}
                    strokeOpacity={0.14}
                    strokeWidth={1}
                    strokeDasharray="3 5"
                  />
                ))}
              </G>

              <G>
                {projectedData.edges.map((item) => {
                  const { edge, path, pulseX, pulseY, depthFactor, baseColor } = item;
                  const isEdgeHighlighted =
                    highlighted === null || highlighted.edgeIds.has(edge.id);
                  const focusMul = highlighted === null ? 1 : isEdgeHighlighted ? 1.35 : 0.25;
                  const isWave = edge.kind === "wave";
                  const strokeColor =
                    highlighted !== null && isEdgeHighlighted
                      ? mixColors(baseColor, theme.linkHighlight, 0.45)
                      : baseColor;
                  const baseOpacity = clamp(
                    (edge.isRunning ? 0.72 : isWave ? 0.28 : settings.linkOpacity) *
                      depthFactor *
                      focusMul,
                    0.08,
                    0.95,
                  );
                  const baseWidth = clamp(
                    (edge.isRunning ? 1.85 : isWave ? 1.0 : 1.3) *
                      (highlighted !== null && isEdgeHighlighted ? 1.25 : 1),
                    0.8,
                    2.8,
                  );

                  return (
                    <G key={edge.id}>
                      {edge.isRunning || (highlighted !== null && isEdgeHighlighted) ? (
                        <Path
                          d={path}
                          fill="none"
                          stroke={edge.isRunning ? theme.linkHighlight : strokeColor}
                          strokeWidth={baseWidth * 3.1}
                          strokeOpacity={clamp(baseOpacity * 0.3, 0.05, 0.34)}
                          strokeLinecap="round"
                        />
                      ) : null}
                      <Path
                        d={path}
                        fill="none"
                        stroke={strokeColor}
                        strokeWidth={baseWidth}
                        strokeOpacity={baseOpacity}
                        strokeLinecap="round"
                        strokeDasharray={isWave ? "4 5" : undefined}
                      />
                      {edge.isRunning ? (
                        <>
                          <Circle
                            cx={pulseX}
                            cy={pulseY}
                            r={4.2}
                            fill={theme.linkHighlight}
                            fillOpacity={clamp(0.32 * depthFactor * focusMul, 0.08, 0.4)}
                          />
                          <Circle
                            cx={pulseX}
                            cy={pulseY}
                            r={1.9}
                            fill={theme.pulseColor}
                            fillOpacity={clamp(0.92 * depthFactor * focusMul, 0.25, 0.96)}
                          />
                        </>
                      ) : null}
                    </G>
                  );
                })}
              </G>

              <G>
                {projectedData.nodes.map((entry) => {
                  const { node, projected, screenRadius, depthFactor } = entry;
                  const { sx, sy, scale } = projected;
                  const isSelected = selectedNode?.id === node.id;
                  const isConnected = highlighted === null || highlighted.nodeIds.has(node.id);
                  const alpha = depthFactor * (isConnected ? 1 : 0.38);
                  const haloId = projectedData.haloGradientByColor.get(node.color);
                  const haloRadius =
                    screenRadius *
                    (isSelected ? 3.2 : node.isActive ? 2.8 : node.kind === "hub" ? 2.7 : 2.2);
                  const showLabel =
                    isSelected ||
                    node.kind === "hub" ||
                    node.isActive ||
                    scale >= settings.labelFadeZoom;
                  const fontSize = clamp(
                    Math.round(
                      (node.kind === "hub" || isSelected ? 11.5 : 10.2) *
                        Math.pow(Math.max(0.35, scale), 0.32) *
                        10,
                    ) / 10,
                    8.5,
                    13.5,
                  );
                  const displayLabel = truncate(
                    node.label,
                    isSelected || node.kind === "hub" ? 24 : 18,
                  );
                  const labelY = sy + screenRadius + fontSize + 5;
                  const hitRadius = Math.max(24, screenRadius + 14);

                  return (
                    <G key={node.id}>
                      {haloId !== undefined ? (
                        <Circle
                          cx={sx}
                          cy={sy}
                          r={haloRadius}
                          fill={`url(#${haloId})`}
                          opacity={clamp(
                            alpha * (isSelected ? 1 : node.isActive ? 0.9 : 0.68),
                            0.12,
                            1,
                          )}
                        />
                      ) : null}

                      {isSelected ? (
                        <>
                          <Circle
                            cx={sx}
                            cy={sy}
                            r={screenRadius + 9}
                            fill="none"
                            stroke={node.color}
                            strokeWidth={1}
                            strokeOpacity={0.62}
                            strokeDasharray="3 4"
                          />
                          <Circle
                            cx={sx}
                            cy={sy}
                            r={screenRadius + 4.8}
                            fill="none"
                            stroke={theme.pulseColor}
                            strokeWidth={1.6}
                            strokeOpacity={0.94}
                          />
                        </>
                      ) : node.isActive || node.kind === "hub" ? (
                        <Circle
                          cx={sx}
                          cy={sy}
                          r={screenRadius + 3.6}
                          fill="none"
                          stroke={node.color}
                          strokeWidth={1.1}
                          strokeOpacity={clamp(0.55 * alpha, 0.12, 0.7)}
                        />
                      ) : null}

                      {node.kind === "hub" || node.shape === "hex" ? (
                        <>
                          <Polygon
                            points={buildHexagonPoints(sx, sy, screenRadius * 1.12)}
                            fill={node.color}
                            fillOpacity={clamp(0.92 * alpha, 0.25, 0.96)}
                            stroke={theme.pulseColor}
                            strokeWidth={isSelected ? 1.8 : 1.15}
                            strokeOpacity={clamp(0.84 * alpha, 0.2, 0.95)}
                          />
                          <Polygon
                            points={buildHexagonPoints(sx, sy, screenRadius * 0.48)}
                            fill={theme.pulseColor}
                            fillOpacity={clamp(0.55 * alpha, 0.15, 0.75)}
                          />
                        </>
                      ) : node.kind === "cluster" ||
                        node.kind === "workflow" ||
                        node.shape === "diamond" ? (
                        <>
                          <Polygon
                            points={buildDiamondPoints(sx, sy, screenRadius * 1.18)}
                            fill={node.color}
                            fillOpacity={clamp(0.9 * alpha, 0.25, 0.95)}
                            stroke={theme.pulseColor}
                            strokeWidth={isSelected ? 1.7 : 1}
                            strokeOpacity={clamp(0.78 * alpha, 0.2, 0.92)}
                          />
                          <Circle
                            cx={sx}
                            cy={sy}
                            r={Math.max(1.8, screenRadius * 0.28)}
                            fill={theme.pulseColor}
                            fillOpacity={clamp(0.65 * alpha, 0.18, 0.85)}
                          />
                        </>
                      ) : node.shape === "ring" ? (
                        <>
                          <Circle
                            cx={sx}
                            cy={sy}
                            r={screenRadius * 0.94}
                            fill={theme.bgTop}
                            fillOpacity={clamp(0.86 * alpha, 0.25, 0.95)}
                            stroke={node.color}
                            strokeWidth={Math.max(2.2, screenRadius * 0.34)}
                            strokeOpacity={clamp(0.95 * alpha, 0.25, 1)}
                          />
                          <Circle
                            cx={sx}
                            cy={sy}
                            r={Math.max(1.8, screenRadius * 0.28)}
                            fill={node.color}
                            fillOpacity={clamp(0.9 * alpha, 0.25, 0.96)}
                          />
                        </>
                      ) : (
                        <>
                          <Circle
                            cx={sx}
                            cy={sy}
                            r={screenRadius}
                            fill={node.color}
                            fillOpacity={clamp(0.94 * alpha, 0.25, 0.98)}
                            stroke={theme.pulseColor}
                            strokeWidth={isSelected ? 1.6 : 0.9}
                            strokeOpacity={clamp(0.74 * alpha, 0.18, 0.92)}
                          />
                          <Circle
                            cx={sx - screenRadius * 0.28}
                            cy={sy - screenRadius * 0.28}
                            r={Math.max(1.4, screenRadius * 0.27)}
                            fill="#ffffff"
                            fillOpacity={clamp(0.45 * alpha, 0.12, 0.6)}
                          />
                        </>
                      )}

                      {showLabel ? (
                        <>
                          <SvgText
                            x={sx}
                            y={labelY}
                            fontSize={fontSize}
                            fontWeight={isSelected || node.kind === "hub" ? "700" : "500"}
                            textAnchor="middle"
                            fill={theme.bgTop}
                            stroke={theme.bgTop}
                            strokeWidth={3.2}
                            strokeOpacity={clamp(0.88 * alpha, 0.2, 0.92)}
                            strokeLinejoin="round"
                          >
                            {displayLabel}
                          </SvgText>
                          <SvgText
                            x={sx}
                            y={labelY}
                            fontSize={fontSize}
                            fontWeight={isSelected || node.kind === "hub" ? "700" : "500"}
                            textAnchor="middle"
                            fill={
                              isSelected || node.kind === "hub"
                                ? theme.pulseColor
                                : theme.labelColor
                            }
                            fillOpacity={clamp(alpha * (isSelected ? 1 : 0.92), 0.25, 1)}
                          >
                            {displayLabel}
                          </SvgText>
                        </>
                      ) : null}

                      <Circle cx={sx} cy={sy} r={hitRadius} fill="transparent" />
                    </G>
                  );
                })}
              </G>
            </Svg>
          </View>
        ) : null}
      </View>

      <View
        pointerEvents="box-none"
        className="absolute inset-x-3 top-3 flex-row items-start justify-between gap-2"
      >
        {totalCount > 0 ? (
          <View
            pointerEvents="none"
            className="h-8 flex-row items-center gap-1.5 rounded-full border px-2.5"
            style={{
              backgroundColor: theme.hudBg,
              borderColor: theme.hudBorder,
            }}
          >
            <View
              className="size-2 rounded-full"
              style={{
                backgroundColor:
                  runningCount > 0
                    ? theme.nodeRunning
                    : adapted.summary.failed > 0
                      ? theme.nodeFailed
                      : theme.nodeDone,
              }}
            />
            <Text
              numberOfLines={1}
              className="font-t3-medium text-xs tabular-nums"
              style={{ color: theme.labelColor }}
            >
              {summaryLabel}
            </Text>
          </View>
        ) : (
          <View pointerEvents="none" />
        )}

        <View
          pointerEvents="box-none"
          className="shrink flex-row flex-wrap items-center justify-end gap-1.5"
        >
          <View
            className="h-8 flex-row items-center rounded-full border p-0.5"
            style={{
              backgroundColor: theme.hudBg,
              borderColor: theme.hudBorder,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: !is3d }}
              accessibilityLabel={gt`Switch to 2D view`}
              onPress={() => handleSetMode(false)}
              className="h-7 items-center justify-center rounded-full px-2.5"
              style={!is3d ? { backgroundColor: rgba(theme.nodeActive, 0.24) } : undefined}
            >
              <Text
                className="font-t3-semibold text-xs"
                style={{ color: !is3d ? theme.pulseColor : theme.labelDimColor }}
              >
                {mode2dLabel}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ selected: is3d }}
              accessibilityLabel={gt`Switch to 3D view`}
              onPress={() => handleSetMode(true)}
              className="h-7 items-center justify-center rounded-full px-2.5"
              style={is3d ? { backgroundColor: rgba(theme.nodeActive, 0.24) } : undefined}
            >
              <Text
                className="font-t3-semibold text-xs"
                style={{ color: is3d ? theme.pulseColor : theme.labelDimColor }}
              >
                {mode3dLabel}
              </Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cycle graph layout, currently ${{ layout: layoutLabel }}`}
            onPress={handleCycleLayout}
            className="h-8 flex-row items-center gap-1.5 rounded-full border px-2.5"
            style={({ pressed }) => ({
              backgroundColor: pressed ? rgba(theme.nodeDefault, 0.24) : theme.hudBg,
              borderColor: theme.hudBorder,
            })}
          >
            <SymbolView
              name="point.3.connected.trianglepath.dotted"
              size={13}
              tintColor={theme.nodeDefault}
            />
            <Text
              numberOfLines={1}
              className="font-t3-medium text-xs"
              style={{ color: theme.labelColor }}
            >
              {layoutLabel}
            </Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Fit graph to screen`}
            onPress={handleFitCamera}
            className="h-8 flex-row items-center gap-1 rounded-full border px-2.5"
            style={({ pressed }) => ({
              backgroundColor: pressed ? rgba(theme.nodeDefault, 0.24) : theme.hudBg,
              borderColor: theme.hudBorder,
            })}
          >
            <SymbolView name="target" size={13} tintColor={theme.nodeActive} />
            <Text className="font-t3-medium text-xs" style={{ color: theme.labelColor }}>
              {fitLabel}
            </Text>
          </Pressable>

          <View
            className="h-8 flex-row items-center rounded-full border p-0.5"
            style={{
              backgroundColor: theme.hudBg,
              borderColor: theme.hudBorder,
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Zoom out`}
              onPress={() => handleZoomBy("out")}
              className="size-7 items-center justify-center rounded-full"
              style={({ pressed }) =>
                pressed ? { backgroundColor: rgba(theme.nodeDefault, 0.22) } : undefined
              }
            >
              <SymbolView name="minus" size={13} tintColor={theme.labelColor} />
            </Pressable>
            <View
              className="h-3.5"
              style={{ width: StyleSheet.hairlineWidth, backgroundColor: theme.hudBorder }}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Zoom in`}
              onPress={() => handleZoomBy("in")}
              className="size-7 items-center justify-center rounded-full"
              style={({ pressed }) =>
                pressed ? { backgroundColor: rgba(theme.nodeDefault, 0.22) } : undefined
              }
            >
              <SymbolView name="plus" size={13} tintColor={theme.labelColor} />
            </Pressable>
          </View>
        </View>
      </View>

      {selectedNode !== null ? (
        <View
          pointerEvents="box-none"
          className="absolute inset-x-3 items-center"
          style={{ bottom: cardBottomOffset }}
        >
          <View
            className="w-full overflow-hidden rounded-2xl border"
            style={{
              maxWidth: 480,
              borderColor: theme.hudBorder,
              backgroundColor:
                Platform.OS === "ios" ? "rgba(13, 8, 26, 0.76)" : "rgba(13, 8, 26, 0.94)",
            }}
          >
            {Platform.OS === "ios" ? (
              <BlurView
                pointerEvents="none"
                intensity={44}
                tint="dark"
                style={StyleSheet.absoluteFill}
              />
            ) : null}

            <View className="gap-2 p-3.5">
              <View className="flex-row items-center justify-between gap-2">
                <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
                  <View
                    className="size-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: selectedNode.color }}
                  />
                  {selectedStatusLabel !== null ? (
                    <Text
                      className="font-t3-semibold text-[11px] tracking-wider"
                      style={{ color: selectedNode.color }}
                    >
                      {selectedStatusLabel.toUpperCase()}
                    </Text>
                  ) : null}
                  {selectedKindLabel !== null ? (
                    <View
                      className="rounded-full px-2 py-0.5"
                      style={{ backgroundColor: rgba(theme.nodeDefault, 0.16) }}
                    >
                      <Text
                        className="font-t3-medium text-[11px]"
                        style={{ color: theme.labelColor }}
                      >
                        {selectedKindLabel}
                      </Text>
                    </View>
                  ) : null}
                  {selectedDurationLabel !== null ? (
                    <Text
                      className="text-[11px] tabular-nums"
                      style={{ color: theme.labelDimColor }}
                    >
                      {selectedDurationLabel}
                    </Text>
                  ) : null}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Dismiss node details`}
                  onPress={() => setSelectedNodeId(null)}
                  hitSlop={8}
                  className="size-6 items-center justify-center rounded-full"
                  style={({ pressed }) => ({
                    backgroundColor: pressed
                      ? rgba(theme.nodeDefault, 0.24)
                      : rgba(theme.nodeDefault, 0.12),
                  })}
                >
                  <SymbolView name="xmark" size={11} tintColor={theme.labelDimColor} />
                </Pressable>
              </View>

              <Text
                numberOfLines={2}
                className="font-t3-semibold text-sm leading-5"
                style={{ color: theme.pulseColor }}
              >
                {selectedNode.label}
              </Text>

              {selectedNode.modelLabel !== null ||
              showSelectedStepChip ||
              selectedNode.branchLabel !== null ||
              selectedNode.item?.remoteLabel != null ? (
                <View className="flex-row flex-wrap items-center gap-1.5">
                  {selectedNode.modelLabel !== null ? (
                    <View
                      className="rounded-full border px-2 py-0.5"
                      style={{
                        backgroundColor: rgba(theme.nodeDefault, 0.12),
                        borderColor: rgba(theme.nodeDefault, 0.22),
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        className="font-t3-medium text-[11px]"
                        style={{ color: theme.labelColor }}
                      >
                        {selectedNode.modelLabel}
                      </Text>
                    </View>
                  ) : null}
                  {showSelectedStepChip ? (
                    <View
                      className="rounded-full border px-2 py-0.5"
                      style={{
                        backgroundColor: rgba(theme.nodeActive, 0.12),
                        borderColor: rgba(theme.nodeActive, 0.24),
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        className="font-t3-medium text-[11px]"
                        style={{ color: theme.pulseColor }}
                      >
                        {selectedNode.shortStepLabel}
                      </Text>
                    </View>
                  ) : null}
                  {selectedNode.branchLabel !== null ? (
                    <View
                      className="flex-row items-center gap-1 rounded-full border px-2 py-0.5"
                      style={{
                        backgroundColor: rgba(theme.nodeDefault, 0.1),
                        borderColor: rgba(theme.nodeDefault, 0.2),
                      }}
                    >
                      <SymbolView
                        name="arrow.triangle.branch"
                        size={10}
                        tintColor={theme.labelDimColor}
                      />
                      <Text
                        numberOfLines={1}
                        className="font-t3-medium text-[11px]"
                        style={{ color: theme.labelDimColor }}
                      >
                        {selectedNode.branchLabel}
                      </Text>
                    </View>
                  ) : null}
                  {selectedNode.item?.remoteLabel != null ? (
                    <View
                      className="rounded-full border px-2 py-0.5"
                      style={{
                        backgroundColor: rgba(theme.nodeDefault, 0.1),
                        borderColor: rgba(theme.nodeDefault, 0.2),
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        className="font-t3-medium text-[11px]"
                        style={{ color: theme.labelDimColor }}
                      >
                        <T>
                          on <Var>{selectedNode.item.remoteLabel}</Var>
                        </T>
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}

              {selectedPreviewText !== null ? (
                <Text
                  numberOfLines={2}
                  className="text-xs leading-4"
                  style={{
                    color:
                      selectedNode.status === "failed" ? theme.nodeFailed : theme.labelDimColor,
                  }}
                >
                  {selectedPreviewText}
                </Text>
              ) : null}

              {canOpenSelected ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Open ${{ name: selectedNode.label }}`}
                  onPress={handleOpenSelected}
                  className="mt-0.5 h-9 flex-row items-center justify-center gap-1.5 rounded-xl border px-3"
                  style={({ pressed }) => ({
                    backgroundColor: pressed
                      ? rgba(theme.nodeActive, 0.32)
                      : rgba(theme.nodeActive, 0.2),
                    borderColor: rgba(theme.nodeActive, 0.45),
                  })}
                >
                  <Text className="font-t3-semibold text-xs" style={{ color: theme.pulseColor }}>
                    {openLabel}
                  </Text>
                  <SymbolView name="arrow.up.right" size={13} tintColor={theme.pulseColor} />
                </Pressable>
              ) : null}
            </View>
          </View>
        </View>
      ) : (
        <View
          pointerEvents="none"
          className="absolute inset-x-4 items-center"
          style={{ bottom: cardBottomOffset }}
        >
          <View
            className="rounded-full border px-3 py-1.5"
            style={{
              backgroundColor: theme.hudBg,
              borderColor: theme.hudBorder,
            }}
          >
            <Text className="text-xs" style={{ color: theme.labelDimColor }}>
              {totalCount === 0 ? (
                <T>No agents yet</T>
              ) : is3d ? (
                <T>Drag to orbit · Tap a node to inspect</T>
              ) : (
                <T>Drag to pan · Tap a node to inspect</T>
              )}
            </Text>
          </View>
        </View>
      )}
    </View>
  );
}
