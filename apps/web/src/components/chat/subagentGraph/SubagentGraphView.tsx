/* oxlint-disable shadcn/no-unknown-classes -- the subagent graph viewport owns its stylesheet in subagentGraph.css */
import "./subagentGraph.css";

import {
  buildSubagentGraphData,
  findShortestSubagentPath,
} from "@t3tools/client-runtime/subagent-graph/graph-data";
import {
  computeFitSubagentCamera,
  createDefaultSubagentCamera,
  disperseSubagentNodesZ,
  screenDeltaToWorld3D,
  screenToWorld2D,
  stepSubagentPhysics,
} from "@t3tools/client-runtime/subagent-graph/physics";
import type {
  SubagentGraphSettings,
  SubagentGraphThemeId,
  SubagentGraphThemePalette,
} from "@t3tools/client-runtime/subagent-graph/themes";
import type {
  SubagentGraphCameraState,
  SubagentGraphCluster,
  SubagentGraphEdge,
  SubagentGraphFilter,
  SubagentGraphItem,
  SubagentGraphModel,
  SubagentGraphNode,
  SubagentGraphPathResult,
  SubagentGraphStatus,
  SubagentGraphSummary,
} from "@t3tools/client-runtime/subagent-graph/types";
import { useGT, useMessages } from "gt-react";
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { useTheme } from "~/hooks/useTheme";
import { observeResize } from "~/lib/observeResize";
import { isElementOfAnyWindow, useOwnerWindow } from "~/lib/ownerWindow";

import { SubagentGraphHud, type SubagentGraphTooltipState } from "./SubagentGraphHud";
import { SubagentGraphRenderer } from "./SubagentGraphRenderer";
import {
  loadSubagentGraphSettings,
  resolveWebSubagentGraphTheme,
  saveSubagentGraphSettings,
} from "./subagentGraphSettings";

export interface SubagentGraphViewProps {
  readonly items: readonly SubagentGraphItem[];
  readonly summary: SubagentGraphSummary;
  readonly mainLabel: string;
  readonly mainStatus: SubagentGraphStatus;
  readonly mainModelLabel: string | null;
  readonly stoppingId: string | null;
  readonly onOpenNode: (node: SubagentGraphNode) => void;
  readonly onOpenNodeInMain: (node: SubagentGraphNode) => void;
  readonly onStopNode: (node: SubagentGraphNode) => void;
}

type DragState =
  | {
      readonly kind: "node";
      readonly nodeId: string;
      readonly startX: number;
      readonly startY: number;
      lastX: number;
      lastY: number;
      moved: boolean;
    }
  | {
      readonly kind: "orbit" | "pan";
      readonly startX: number;
      readonly startY: number;
      lastX: number;
      lastY: number;
      moved: boolean;
    };

interface SavedNodeMotion {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly vx: number;
  readonly vy: number;
  readonly vz: number;
}

interface StageSizeState {
  readonly width: number;
  readonly height: number;
  readonly measured: boolean;
}

interface LiveGraphState {
  model: SubagentGraphModel;
  settings: SubagentGraphSettings;
  theme: SubagentGraphThemePalette;
  paused: boolean;
  hoveredNodeId: string | null;
  hoveredClusterId: string | null;
  selectedNodeId: string | null;
  pathStartNodeId: string | null;
  pathResult: SubagentGraphPathResult | null;
  hasSearchQuery: boolean;
  stageSize: StageSizeState;
  inspectorOpen: boolean;
  drawerOpen: boolean;
}

interface SyncSnapshotInput {
  readonly sourceModel: SubagentGraphModel;
  readonly items: readonly SubagentGraphItem[];
  readonly settings: SubagentGraphSettings;
  readonly theme: SubagentGraphThemePalette;
  readonly paused: boolean;
  readonly hoveredNodeId: string | null;
  readonly hoveredClusterId: string | null;
  readonly selectedNodeId: string | null;
  readonly pathStartNodeId: string | null;
  readonly pathResult: SubagentGraphPathResult | null;
  readonly hasSearchQuery: boolean;
  readonly stageSize: StageSizeState;
  readonly inspectorOpen: boolean;
  readonly drawerOpen: boolean;
  readonly pinnedNodeIds: ReadonlySet<string>;
  readonly ownerWindow: Window;
}

const MAX_SAVED_NODE_MOTION = 1500;
const INITIAL_PREWARM_STEPS = 36;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function getFrameNowMs(view: Window): number {
  return typeof view.performance?.now === "function" ? view.performance.now() : Date.now();
}

function computeStageInsets(
  width: number,
  inspectorOpen: boolean,
  drawerOpen: boolean,
): { readonly left: number; readonly right: number } {
  return {
    left: inspectorOpen && width >= 720 ? 276 : 0,
    right: drawerOpen && width >= 720 ? 286 : 0,
  };
}

// Passing revisionKey forces React Compiler to recompute adaptive CSS tokens when app themes change.
function resolveGraphThemeForRevision(
  themeId: SubagentGraphThemeId,
  view: Window,
  _revisionKey: string,
): SubagentGraphThemePalette {
  return resolveWebSubagentGraphTheme(themeId, view);
}

function useSubagentGraphTheme(
  themeId: SubagentGraphThemeId,
  ownerWindow: Window,
  themeRev: number,
): SubagentGraphThemePalette {
  const { resolvedTheme, theme: appTheme, themeHalves } = useTheme();
  const revisionKey = `${resolvedTheme}:${appTheme}:${themeHalves?.light ?? ""}:${themeHalves?.dark ?? ""}:${themeRev}`;
  return resolveGraphThemeForRevision(themeId, ownerWindow, revisionKey);
}

function useSubagentGraphModel(
  items: readonly SubagentGraphItem[],
  filter: SubagentGraphFilter,
  summary: SubagentGraphSummary,
  mainLabel: string,
  mainStatus: SubagentGraphStatus,
  mainModelLabel: string | null,
  referenceNow: number,
  settings: SubagentGraphSettings,
  theme: SubagentGraphThemePalette,
  scope: "global" | "local",
  localCenterId: string | null,
  searchQuery: string,
): SubagentGraphModel {
  const m = useMessages();
  const filteredItems = filter === "all" ? items : items.filter((item) => item.status === filter);
  return buildSubagentGraphData({
    items: filteredItems,
    summary,
    mainLabel,
    mainStatus,
    mainModelLabel,
    now: referenceNow,
    settings,
    theme,
    scope,
    localCenterId,
    searchQuery,
    previousNodes: undefined,
    resolve: m,
  });
}

function recomputeClusterBounds(model: SubagentGraphModel, is3d: boolean): void {
  for (const cluster of model.clusters) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let count = 0;
    for (const id of cluster.nodeIds) {
      const node = model.nodeMap.get(id);
      if (node === undefined) continue;
      cx += node.x;
      cy += node.y;
      cz += node.z;
      count += 1;
    }
    if (count === 0) continue;
    cx /= count;
    cy /= count;
    cz /= count;

    let radius = 44;
    for (const id of cluster.nodeIds) {
      const node = model.nodeMap.get(id);
      if (node === undefined) continue;
      const distance =
        Math.hypot(node.x - cx, node.y - cy, is3d ? node.z - cz : 0) + node.radius + 28;
      if (distance > radius) radius = distance;
    }
    cluster.cx = cx;
    cluster.cy = cy;
    cluster.cz = cz;
    cluster.radius = radius;
  }
}

// Clones render-built graph data so imperative physics never mutates React render values.
function cloneSimulationModel(
  sourceModel: SubagentGraphModel,
  savedMotion: ReadonlyMap<string, SavedNodeMotion>,
  pinnedNodeIds: ReadonlySet<string>,
  is3d: boolean,
  disperseZ: boolean,
): SubagentGraphModel {
  const seededParents = new Map<
    string,
    { readonly x: number; readonly y: number; readonly z: number }
  >();
  for (const node of sourceModel.nodes) {
    if (savedMotion.has(node.id)) {
      seededParents.set(node.id, { x: node.x, y: node.y, z: node.z });
    }
  }

  const simNodes: SubagentGraphNode[] = [];
  const simNodeMap = new Map<string, SubagentGraphNode>();
  for (const node of sourceModel.nodes) {
    const saved = savedMotion.get(node.id);
    let x = node.x;
    let y = node.y;
    let z = node.z;
    let vx = node.vx;
    let vy = node.vy;
    let vz = node.vz;

    if (saved !== undefined) {
      x = saved.x;
      y = saved.y;
      z = saved.z;
      vx = saved.vx;
      vy = saved.vy;
      vz = saved.vz;
    } else {
      const parentId = node.item?.parentId ?? null;
      const parentSaved = parentId !== null ? savedMotion.get(parentId) : undefined;
      const parentSeeded = parentId !== null ? seededParents.get(parentId) : undefined;
      if (parentSaved !== undefined && parentSeeded !== undefined) {
        x = parentSaved.x + (node.x - parentSeeded.x);
        y = parentSaved.y + (node.y - parentSeeded.y);
        z = is3d ? parentSaved.z + (node.z - parentSeeded.z) : 0;
      }
    }

    const simNode: SubagentGraphNode = {
      ...node,
      x,
      y,
      z,
      vx,
      vy,
      vz,
      pinned: pinnedNodeIds.has(node.id),
    };
    simNodes.push(simNode);
    simNodeMap.set(simNode.id, simNode);
  }

  if (disperseZ && is3d) {
    disperseSubagentNodesZ(simNodes);
  }

  const simEdges: SubagentGraphEdge[] = [];
  for (const edge of sourceModel.edges) {
    const simSource = simNodeMap.get(edge.sourceId);
    const simTarget = simNodeMap.get(edge.targetId);
    if (simSource === undefined || simTarget === undefined) continue;
    simEdges.push({
      ...edge,
      source: simSource,
      target: simTarget,
    });
  }

  const simClusters: SubagentGraphCluster[] = sourceModel.clusters.map((cluster) => ({
    ...cluster,
  }));

  const simModel: SubagentGraphModel = {
    nodes: simNodes,
    edges: simEdges,
    clusters: simClusters,
    nodeMap: simNodeMap,
    newlySpawnedIds: sourceModel.newlySpawnedIds,
    matchedIds: sourceModel.matchedIds,
  };
  recomputeClusterBounds(simModel, is3d);
  return simModel;
}

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!isElementOfAnyWindow(target)) return false;
  const tagName = target.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT") {
    return true;
  }
  return "isContentEditable" in target && Boolean((target as HTMLElement).isContentEditable);
}

class SubagentGraphEngine {
  private readonly renderer = new SubagentGraphRenderer();
  private camera: SubagentGraphCameraState = createDefaultSubagentCamera();
  private cameraTarget: SubagentGraphCameraState | null = null;
  private drag: DragState | null = null;
  private physicsEnergy = 1.0;
  private readonly simState = new Map<string, SavedNodeMotion>();
  private seenItemIds: Set<string> | null = null;
  private hasAutoFitted = false;
  private disperseZPending = false;
  private dirty = true;
  private lastTopologyKey: string | null = null;
  private lastTheme: SubagentGraphThemePalette | null = null;
  private lastSourceModel: SubagentGraphModel | null = null;
  private live: LiveGraphState | null = null;
  private readonly anchors = new Map<string, HTMLButtonElement>();
  private suppressAnchorClick = false;
  private searchFocusTimer: number | null = null;

  markDirty(): void {
    this.dirty = true;
  }

  getIs3d(fallback: boolean): boolean {
    return this.live?.settings.is3d ?? fallback;
  }

  syncSnapshot(input: SyncSnapshotInput): void {
    const previousLive = this.live;
    let simModel: SubagentGraphModel;

    if (previousLive !== null && this.lastSourceModel === input.sourceModel) {
      simModel = previousLive.model;
      for (const simNode of simModel.nodes) {
        simNode.pinned = input.pinnedNodeIds.has(simNode.id);
      }
    } else {
      if (previousLive !== null) {
        for (const prevNode of previousLive.model.nodes) {
          this.simState.set(prevNode.id, {
            x: prevNode.x,
            y: prevNode.y,
            z: prevNode.z,
            vx: prevNode.vx,
            vy: prevNode.vy,
            vz: prevNode.vz,
          });
        }
        if (this.simState.size > MAX_SAVED_NODE_MOTION) {
          for (const id of this.simState.keys()) {
            if (!input.sourceModel.nodeMap.has(id)) {
              this.simState.delete(id);
              if (this.simState.size <= MAX_SAVED_NODE_MOTION) break;
            }
          }
        }
      }

      const shouldDisperseZ = this.disperseZPending;
      if (shouldDisperseZ && input.settings.is3d) {
        this.disperseZPending = false;
      }
      simModel = cloneSimulationModel(
        input.sourceModel,
        this.simState,
        input.pinnedNodeIds,
        input.settings.is3d,
        shouldDisperseZ,
      );
      this.lastSourceModel = input.sourceModel;
    }

    if (this.seenItemIds === null) {
      this.seenItemIds = new Set(input.items.map((item) => item.id));
    } else {
      const rippleNowMs = getFrameNowMs(input.ownerWindow);
      for (const item of input.items) {
        if (this.seenItemIds.has(item.id)) continue;
        this.seenItemIds.add(item.id);
        const node = simModel.nodeMap.get(item.id);
        if (node !== undefined) {
          this.renderer.triggerRipple(item.id, node.color, 900, rippleNowMs);
        }
      }
    }

    this.live = {
      model: simModel,
      settings: input.settings,
      theme: input.theme,
      paused: input.paused,
      hoveredNodeId: input.hoveredNodeId,
      hoveredClusterId: input.hoveredClusterId,
      selectedNodeId: input.selectedNodeId,
      pathStartNodeId: input.pathStartNodeId,
      pathResult: input.pathResult,
      hasSearchQuery: input.hasSearchQuery,
      stageSize: input.stageSize,
      inspectorOpen: input.inspectorOpen,
      drawerOpen: input.drawerOpen,
    };
    this.dirty = true;
  }

  onThemeChanged(theme: SubagentGraphThemePalette): void {
    if (this.lastTheme === theme) return;
    this.lastTheme = theme;
    this.renderer.clearCache();
    this.dirty = true;
  }

  onTopologyChanged(topologyKey: string): void {
    if (this.lastTopologyKey === topologyKey) return;
    this.lastTopologyKey = topologyKey;
    this.physicsEnergy = Math.max(this.physicsEnergy, 0.85);
    this.dirty = true;
  }

  prewarmAndAutoFit(width: number, height: number, measured: boolean): void {
    if (this.hasAutoFitted || !measured || this.live === null) return;
    this.hasAutoFitted = true;

    for (let i = 0; i < INITIAL_PREWARM_STEPS; i += 1) {
      stepSubagentPhysics(this.live.model, this.live.settings, this.live.settings.is3d, null, 0.9);
    }
    const { left, right } = computeStageInsets(
      width,
      this.live.inspectorOpen,
      this.live.drawerOpen,
    );
    this.camera = computeFitSubagentCamera(
      this.live.model.nodes,
      width,
      height,
      this.live.settings.is3d,
      this.live.settings.fov3d,
      this.camera,
      left,
      right,
    );
    this.dirty = true;
  }

  handleWheel(event: WheelEvent, canvas: HTMLCanvasElement | null): void {
    event.preventDefault();
    this.cameraTarget = null;
    if (this.live === null || canvas === null) return;

    const cam = this.camera;
    const factor = event.deltaY > 0 ? 0.91 : 1.1;

    if (!this.live.settings.is3d) {
      const rect = canvas.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      const { width, height } = this.live.stageSize;
      const beforeX = cam.panX + (sx - width * 0.5) / cam.zoom;
      const beforeY = cam.panY + (sy - height * 0.5) / cam.zoom;
      const nextZoom = Math.max(0.28, Math.min(2.8, cam.zoom * factor));
      cam.zoom = nextZoom;
      cam.panX = beforeX - (sx - width * 0.5) / nextZoom;
      cam.panY = beforeY - (sy - height * 0.5) / nextZoom;
    } else {
      cam.distance = Math.max(150, Math.min(1650, cam.distance / factor));
    }
    this.dirty = true;
  }

  startLoop(ownerWindow: Window, getCanvas: () => HTMLCanvasElement | null): () => void {
    let rafId = 0;
    let disposed = false;
    let prevHadActiveRipples = false;
    let prevHadMotion = false;

    const doc = ownerWindow.document;
    const reducedMotionQuery =
      typeof ownerWindow.matchMedia === "function"
        ? ownerWindow.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const markDirty = () => {
      this.dirty = true;
    };

    const handleVisibilityChange = () => {
      if (!doc.hidden) {
        this.dirty = true;
      }
    };

    doc.addEventListener("visibilitychange", handleVisibilityChange);
    reducedMotionQuery?.addEventListener("change", markDirty);

    const tick = (timeMs: number) => {
      if (disposed) return;
      rafId = ownerWindow.requestAnimationFrame(tick);

      if (doc.hidden) return;
      const canvas = getCanvas();
      const live = this.live;
      if (canvas === null || live === null) return;

      const { width, height } = live.stageSize;
      if (width <= 0 || height <= 0) return;

      const dpr = Math.min(ownerWindow.devicePixelRatio || 1, 2);
      const pixelW = Math.round(width * dpr);
      const pixelH = Math.round(height * dpr);
      if (canvas.width !== pixelW || canvas.height !== pixelH) {
        canvas.width = pixelW;
        canvas.height = pixelH;
        this.dirty = true;
      }

      const curSettings = live.settings;
      const curModel = live.model;
      const curCam = this.camera;
      const drag = this.drag;
      const reducedMotion = reducedMotionQuery?.matches ?? false;

      const hasRipples = this.renderer.hasActiveRipples(timeMs);
      if (prevHadActiveRipples && !hasRipples) {
        this.dirty = true;
      }
      prevHadActiveRipples = hasRipples;

      const draggedNodeId = drag?.kind === "node" ? drag.nodeId : null;
      let steppedPhysics = false;
      if (!live.paused && (draggedNodeId !== null || this.physicsEnergy > 0)) {
        const cooling =
          draggedNodeId !== null ? Math.max(0.72, this.physicsEnergy) : this.physicsEnergy;
        const kinetic = stepSubagentPhysics(
          curModel,
          curSettings,
          curSettings.is3d,
          draggedNodeId,
          cooling,
        );
        steppedPhysics = true;
        if (draggedNodeId !== null) {
          this.physicsEnergy = Math.max(this.physicsEnergy, 0.72);
        } else if (kinetic < 0.0025) {
          const nextEnergy = this.physicsEnergy * 0.92;
          this.physicsEnergy = nextEnergy < 0.015 ? 0 : nextEnergy;
        } else if (kinetic < 0.04) {
          this.physicsEnergy = Math.max(0.05, this.physicsEnergy * 0.975);
        } else {
          this.physicsEnergy = Math.max(0.18, this.physicsEnergy * 0.992);
        }
      }

      const hasActiveNodes = curModel.nodes.some((node) => node.isActive);
      const target = this.cameraTarget;
      let movedCamera = false;
      if (target !== null) {
        const t = 0.14;
        curCam.panX = lerp(curCam.panX, target.panX, t);
        curCam.panY = lerp(curCam.panY, target.panY, t);
        curCam.zoom = lerp(curCam.zoom, target.zoom, t);
        curCam.targetX = lerp(curCam.targetX, target.targetX, t);
        curCam.targetY = lerp(curCam.targetY, target.targetY, t);
        curCam.targetZ = lerp(curCam.targetZ, target.targetZ, t);
        curCam.distance = lerp(curCam.distance, target.distance, t);
        movedCamera = true;

        const done2d =
          !curSettings.is3d &&
          Math.abs(curCam.panX - target.panX) < 0.6 &&
          Math.abs(curCam.panY - target.panY) < 0.6 &&
          Math.abs(curCam.zoom - target.zoom) < 0.004;
        const done3d =
          curSettings.is3d &&
          Math.abs(curCam.targetX - target.targetX) < 0.6 &&
          Math.abs(curCam.targetY - target.targetY) < 0.6 &&
          Math.abs(curCam.targetZ - target.targetZ) < 0.6 &&
          Math.abs(curCam.distance - target.distance) < 1.0;

        if (done2d || done3d) {
          this.cameraTarget = null;
        }
      } else if (
        curSettings.is3d &&
        curSettings.autoOrbit3d &&
        !live.paused &&
        drag === null &&
        !reducedMotion
      ) {
        curCam.yaw += 0.0022;
        movedCamera = true;
      }

      const curPath = live.pathResult;
      const hasPathPulse =
        curPath !== null && curPath.edgeIds.size > 0 && curSettings.animatePulses && !reducedMotion;
      const hasLiveVisualMotion =
        !live.paused &&
        !reducedMotion &&
        (hasActiveNodes || live.pathStartNodeId !== null || hasPathPulse);

      if (prevHadMotion && !hasLiveVisualMotion) {
        this.dirty = true;
      }
      prevHadMotion = hasLiveVisualMotion;

      if (!this.dirty && !steppedPhysics && !movedCamera && !hasRipples && !hasLiveVisualMotion) {
        return;
      }

      const ctx = canvas.getContext("2d");
      if (ctx === null) return;

      this.dirty = false;
      this.renderer.render(ctx, curModel, curCam, curSettings, live.theme, {
        width,
        height,
        dpr,
        timeMs,
        is3d: curSettings.is3d,
        hoveredNodeId: live.hoveredNodeId,
        hoveredClusterId: live.hoveredClusterId,
        selectedNodeId: live.selectedNodeId,
        pathStartNodeId: live.pathStartNodeId,
        pathNodeIds: curPath?.nodeIds ?? null,
        pathEdgeIds: curPath?.edgeIds ?? null,
        hasSearchQuery: live.hasSearchQuery,
        reducedMotion,
        ownerDocument: doc,
      });

      for (const [id, button] of this.anchors.entries()) {
        const proj = this.renderer.getProjectedNode(id);
        if (proj === undefined || !proj.visible) {
          button.style.transform = "translate3d(-9999px, -9999px, 0)";
          continue;
        }
        button.style.transform = `translate3d(${Math.round(proj.sx)}px, ${Math.round(proj.sy)}px, 0)`;
      }
    };

    rafId = ownerWindow.requestAnimationFrame(tick);
    return () => {
      disposed = true;
      ownerWindow.cancelAnimationFrame(rafId);
      doc.removeEventListener("visibilitychange", handleVisibilityChange);
      reducedMotionQuery?.removeEventListener("change", markDirty);
      if (this.searchFocusTimer !== null) {
        ownerWindow.clearTimeout(this.searchFocusTimer);
        this.searchFocusTimer = null;
      }
    };
  }

  applySettingsPatch(
    patch: Partial<SubagentGraphSettings>,
    fallbackSettings: SubagentGraphSettings,
    ownerWindow: Window,
  ): SubagentGraphSettings {
    const base = this.live?.settings ?? fallbackSettings;
    const next: SubagentGraphSettings = { ...base, ...patch };
    if (this.live !== null) {
      this.live.settings = next;
    }
    saveSubagentGraphSettings(next, ownerWindow);

    if (
      patch.layoutMode !== undefined ||
      patch.is3d !== undefined ||
      patch.repulsionForce !== undefined ||
      patch.linkDistance !== undefined ||
      patch.centerGravity !== undefined ||
      patch.clusterStrength !== undefined ||
      patch.showClusterNodes !== undefined
    ) {
      this.physicsEnergy = 1.0;
      if (next.is3d) {
        this.disperseZPending = true;
        if (this.live !== null) {
          disperseSubagentNodesZ(this.live.model.nodes);
        }
      }
    }
    if (patch.themeId !== undefined) {
      this.renderer.clearCache();
    }
    this.dirty = true;
    return next;
  }

  fitView(): void {
    const live = this.live;
    if (live === null) return;
    const { width, height } = live.stageSize;
    const { left, right } = computeStageInsets(width, live.inspectorOpen, live.drawerOpen);
    this.cameraTarget = computeFitSubagentCamera(
      live.model.nodes,
      width,
      height,
      live.settings.is3d,
      live.settings.fov3d,
      this.camera,
      left,
      right,
    );
    this.dirty = true;
  }

  flyToNode(nodeId: string, ownerWindow: Window): boolean {
    const live = this.live;
    if (live === null) return false;
    const node = live.model.nodeMap.get(nodeId);
    if (node === undefined) return false;

    this.renderer.triggerRipple(nodeId, node.color, 760, getFrameNowMs(ownerWindow));

    const cur = this.camera;
    const { left, right } = computeStageInsets(live.stageSize.width, true, live.drawerOpen);
    const panelBiasPx = (left - right) * 0.42;

    if (!live.settings.is3d) {
      const targetZoom = Math.max(cur.zoom, 1.18);
      this.cameraTarget = {
        ...cur,
        panX: node.x - panelBiasPx / targetZoom,
        panY: node.y,
        zoom: Math.min(1.8, targetZoom),
      };
    } else {
      const targetDist = Math.min(cur.distance, 420);
      this.cameraTarget = {
        ...cur,
        targetX: node.x - (panelBiasPx * targetDist) / Math.max(200, live.settings.fov3d),
        targetY: node.y,
        targetZ: node.z,
        distance: Math.max(240, targetDist),
      };
    }
    this.dirty = true;
    return true;
  }

  tracePathFromMain(targetNodeId: string): {
    readonly toggledOff: boolean;
    readonly pathResult: SubagentGraphPathResult | null;
  } {
    const live = this.live;
    if (live === null) return { toggledOff: false, pathResult: null };
    if (live.pathResult?.orderedNodeIds.includes(targetNodeId)) {
      this.dirty = true;
      return { toggledOff: true, pathResult: null };
    }
    const traced = findShortestSubagentPath(live.model, "main", targetNodeId);
    this.dirty = true;
    return { toggledOff: false, pathResult: traced };
  }

  selectOrTraceNode(
    node: SubagentGraphNode,
    shiftKey: boolean,
    ownerWindow: Window,
  ):
    | { readonly kind: "select" }
    | {
        readonly kind: "trace";
        readonly pathStartNodeId: string | null;
        readonly pathResult: SubagentGraphPathResult | null;
      } {
    const live = this.live;
    if (live === null) return { kind: "select" };
    const nowFrameMs = getFrameNowMs(ownerWindow);

    if (shiftKey) {
      if (live.pathStartNodeId === null) {
        this.renderer.triggerRipple(node.id, live.theme.accent, 760, nowFrameMs);
        this.dirty = true;
        return { kind: "trace", pathStartNodeId: node.id, pathResult: null };
      }
      const traced = findShortestSubagentPath(live.model, live.pathStartNodeId, node.id);
      if (traced !== null) {
        this.renderer.triggerRipple(node.id, live.theme.nodeActive, 840, nowFrameMs);
      }
      this.dirty = true;
      return { kind: "trace", pathStartNodeId: null, pathResult: traced };
    }

    this.renderer.triggerRipple(node.id, node.color, 720, nowFrameMs);
    this.dirty = true;
    return { kind: "select" };
  }

  findFirstSearchMatchId(): string | null {
    const curModel = this.live?.model;
    if (curModel === undefined) return null;
    const firstMatch =
      curModel.nodes.find(
        (node) => (node.kind === "agent" || node.kind === "workflow") && node.matchesQuery,
      ) ?? curModel.nodes.find((node) => node.matchesQuery);
    return firstMatch?.id ?? null;
  }

  pointerDown(
    sx: number,
    sy: number,
    button: number,
    shiftKey: boolean,
    fallbackIs3d: boolean,
  ): { readonly hitNode: boolean } {
    this.cameraTarget = null;
    this.suppressAnchorClick = false;
    const hit = this.renderer.hitTestNode(sx, sy);
    const is3d = this.live?.settings.is3d ?? fallbackIs3d;

    if (hit !== null && button === 0 && !shiftKey) {
      this.drag = {
        kind: "node",
        nodeId: hit.id,
        startX: sx,
        startY: sy,
        lastX: sx,
        lastY: sy,
        moved: false,
      };
    } else if (is3d && button === 0 && !shiftKey) {
      this.drag = {
        kind: "orbit",
        startX: sx,
        startY: sy,
        lastX: sx,
        lastY: sy,
        moved: false,
      };
    } else {
      this.drag = {
        kind: "pan",
        startX: sx,
        startY: sy,
        lastX: sx,
        lastY: sy,
        moved: false,
      };
    }

    return { hitNode: hit !== null };
  }

  pointerMove(
    sx: number,
    sy: number,
  ):
    | { readonly kind: "dragging" }
    | {
        readonly kind: "hover";
        readonly hoveredChanged: boolean;
        readonly hoveredNodeId: string | null;
        readonly hitNode: SubagentGraphNode | null;
      } {
    const drag = this.drag;
    const live = this.live;
    const cam = this.camera;

    if (drag !== null && live !== null) {
      const dx = sx - drag.lastX;
      const dy = sy - drag.lastY;
      drag.lastX = sx;
      drag.lastY = sy;
      if (Math.hypot(sx - drag.startX, sy - drag.startY) > 4) {
        drag.moved = true;
      }

      if (drag.kind === "node" && drag.moved) {
        const node = live.model.nodeMap.get(drag.nodeId);
        if (node !== undefined) {
          if (!live.settings.is3d) {
            const world = screenToWorld2D(sx, sy, cam, live.stageSize.width, live.stageSize.height);
            node.x = world.x;
            node.y = world.y;
          } else {
            const proj = this.renderer.getProjectedNode(node.id);
            const delta = screenDeltaToWorld3D(
              dx,
              dy,
              proj?.depth ?? cam.distance,
              cam,
              live.settings.fov3d,
            );
            node.x += delta.dx;
            node.y += delta.dy;
            node.z += delta.dz;
          }
          node.vx = 0;
          node.vy = 0;
          node.vz = 0;
          if (live.paused) {
            recomputeClusterBounds(live.model, live.settings.is3d);
          }
          this.physicsEnergy = Math.max(this.physicsEnergy, 0.72);
          this.dirty = true;
        }
        return { kind: "dragging" };
      }

      if (drag.kind === "orbit") {
        cam.yaw -= dx * 0.0065;
        cam.pitch = Math.max(-1.35, Math.min(1.35, cam.pitch + dy * 0.0065));
        this.dirty = true;
        return { kind: "dragging" };
      }

      if (drag.kind === "pan") {
        if (!live.settings.is3d) {
          cam.panX -= dx / cam.zoom;
          cam.panY -= dy / cam.zoom;
        } else {
          const delta = screenDeltaToWorld3D(dx, dy, cam.distance, cam, live.settings.fov3d);
          cam.targetX -= delta.dx;
          cam.targetY -= delta.dy;
          cam.targetZ -= delta.dz;
        }
        this.dirty = true;
        return { kind: "dragging" };
      }
    }

    const hit = this.renderer.hitTestNode(sx, sy);
    const nextId = hit?.id ?? null;
    let hoveredChanged = false;
    if (live !== null && nextId !== live.hoveredNodeId) {
      live.hoveredNodeId = nextId;
      this.dirty = true;
      hoveredChanged = true;
    }
    return {
      kind: "hover",
      hoveredChanged,
      hoveredNodeId: nextId,
      hitNode: hit,
    };
  }

  pointerUp(
    sx: number,
    sy: number,
    button: number,
  ):
    | { readonly action: "none" }
    | { readonly action: "select"; readonly node: SubagentGraphNode }
    | { readonly action: "clear" } {
    const drag = this.drag;
    this.drag = null;
    if (drag === null) return { action: "none" };
    if (drag.moved) {
      this.suppressAnchorClick = true;
      return { action: "none" };
    }
    if (button !== 0) return { action: "none" };

    const hit = this.renderer.hitTestNode(sx, sy);
    if (hit !== null) {
      this.suppressAnchorClick = true;
      return { action: "select", node: hit };
    }
    this.dirty = true;
    return { action: "clear" };
  }

  pointerCancel(): void {
    this.drag = null;
  }

  pointerLeave(): boolean {
    if (this.drag !== null) return false;
    if (this.live !== null && this.live.hoveredNodeId !== null) {
      this.live.hoveredNodeId = null;
      this.dirty = true;
    }
    return true;
  }

  hitTest(sx: number, sy: number): SubagentGraphNode | null {
    return this.renderer.hitTestNode(sx, sy);
  }

  consumeSuppressedAnchorClick(): boolean {
    if (!this.suppressAnchorClick) return false;
    this.suppressAnchorClick = false;
    return true;
  }

  bindAnchor(id: string, element: HTMLButtonElement | null): void {
    if (element === null) {
      this.anchors.delete(id);
      return;
    }
    this.anchors.set(id, element);
    const proj = this.renderer.getProjectedNode(id);
    if (proj === undefined || !proj.visible) {
      element.style.transform = "translate3d(-9999px, -9999px, 0)";
    } else {
      element.style.transform = `translate3d(${Math.round(proj.sx)}px, ${Math.round(proj.sy)}px, 0)`;
    }
    this.dirty = true;
  }

  scheduleSearchFocus(ownerWindow: Window, focusInput: () => void): void {
    if (this.searchFocusTimer !== null) {
      ownerWindow.clearTimeout(this.searchFocusTimer);
    }
    this.searchFocusTimer = ownerWindow.setTimeout(() => {
      this.searchFocusTimer = null;
      focusInput();
    }, 40);
  }
}

export function SubagentGraphView(props: SubagentGraphViewProps) {
  const {
    items,
    summary,
    mainLabel,
    mainStatus,
    mainModelLabel,
    stoppingId,
    onOpenNode,
    onOpenNodeInMain,
    onStopNode,
  } = props;

  const ownerWindow = useOwnerWindow();
  const gt = useGT();

  const containerRef = useRef<HTMLDivElement>(null);
  const stageInputRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [engine] = useState(() => new SubagentGraphEngine());
  const [mountNow] = useState(() => Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [stageSize, setStageSize] = useState<StageSizeState>({
    width: 760,
    height: 520,
    measured: false,
  });
  const [filter, setFilter] = useState<SubagentGraphFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [scope, setScope] = useState<"global" | "local">("global");
  const [localCenterId, setLocalCenterId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(() => items[0]?.id ?? "main");
  const [lastFollowedId, setLastFollowedId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [hotkeysOpen, setHotkeysOpen] = useState(false);
  const [tooltip, setTooltip] = useState<SubagentGraphTooltipState | null>(null);
  const [pathStartNodeId, setPathStartNodeId] = useState<string | null>(null);
  const [pathResult, setPathResult] = useState<SubagentGraphPathResult | null>(null);
  const [isDraggingCanvas, setIsDraggingCanvas] = useState(false);
  const [pinnedNodeIds, setPinnedNodeIds] = useState<ReadonlySet<string>>(() => new Set());
  const [themeRev, setThemeRev] = useState(0);
  const [drawerOpen, setDrawerOpen] = useState(() => ownerWindow.innerWidth >= 1120);
  const [settings, setSettings] = useState<SubagentGraphSettings>(() =>
    loadSubagentGraphSettings(ownerWindow),
  );

  const theme = useSubagentGraphTheme(settings.themeId, ownerWindow, themeRev);
  const graphReferenceNow = summary.earliestStartAt ?? mountNow;
  const model = useSubagentGraphModel(
    items,
    filter,
    summary,
    mainLabel,
    mainStatus,
    mainModelLabel,
    graphReferenceNow,
    settings,
    theme,
    scope,
    localCenterId,
    searchQuery,
  );

  const activeAgentId = settings.followActive
    ? (model.nodes.find(
        (node) => (node.kind === "agent" || node.kind === "workflow") && node.isActive,
      )?.id ?? null)
    : null;
  if (activeAgentId !== null && activeAgentId !== lastFollowedId) {
    setLastFollowedId(activeAgentId);
    if (selectedNodeId === null || selectedNodeId === "main") {
      setSelectedNodeId(activeAgentId);
    }
  }

  const rawSelectedNode =
    (selectedNodeId !== null ? model.nodeMap.get(selectedNodeId) : undefined) ??
    model.nodes.find((node) => node.kind === "agent" || node.kind === "workflow") ??
    model.nodeMap.get("main") ??
    null;
  const selectedNodePinned =
    rawSelectedNode !== null ? pinnedNodeIds.has(rawSelectedNode.id) : false;
  const selectedNode: SubagentGraphNode | null =
    rawSelectedNode !== null ? { ...rawSelectedNode, pinned: selectedNodePinned } : null;

  const activePathResult =
    pathResult !== null && pathResult.orderedNodeIds.every((id) => model.nodeMap.has(id))
      ? pathResult
      : null;

  const freshTooltipNode = tooltip !== null ? model.nodeMap.get(tooltip.node.id) : undefined;
  const resolvedTooltip: SubagentGraphTooltipState | null =
    tooltip !== null && freshTooltipNode !== undefined
      ? { node: freshTooltipNode, sx: tooltip.sx, sy: tooltip.sy }
      : null;

  let latestItemTimestamp = nowMs;
  for (const item of items) {
    if (item.startedAt > latestItemTimestamp) latestItemTimestamp = item.startedAt;
    if (item.lastActivityAt > latestItemTimestamp) latestItemTimestamp = item.lastActivityAt;
  }
  const effectiveNow = latestItemTimestamp;

  const topologyKey = `${model.nodes.map((node) => node.id).join(",")}|${model.edges.length}|${scope}|${localCenterId ?? ""}`;
  const hasSearchQuery = searchQuery.trim().length > 0;
  const resolvedSelectedNodeId = selectedNode?.id ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles imperative simulation coordinates, spawn ripples, and latest RAF snapshot before paint
  useLayoutEffect(() => {
    engine.syncSnapshot({
      sourceModel: model,
      items,
      settings,
      theme,
      paused,
      hoveredNodeId,
      hoveredClusterId,
      selectedNodeId: resolvedSelectedNodeId,
      pathStartNodeId,
      pathResult: activePathResult,
      hasSearchQuery,
      stageSize,
      inspectorOpen,
      drawerOpen,
      pinnedNodeIds,
      ownerWindow,
    });
  }, [
    activePathResult,
    drawerOpen,
    engine,
    hasSearchQuery,
    hoveredClusterId,
    hoveredNodeId,
    inspectorOpen,
    items,
    model,
    ownerWindow,
    pathStartNodeId,
    paused,
    pinnedNodeIds,
    resolvedSelectedNodeId,
    settings,
    stageSize,
    theme,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes root CSS attributes and system color-scheme changes on the owner window for adaptive graph themes
  useEffect(() => {
    if (settings.themeId !== "t3-adaptive") return;
    const root = ownerWindow.document.documentElement;
    const bump = () => setThemeRev((value) => value + 1);
    const observer = typeof MutationObserver === "function" ? new MutationObserver(bump) : null;
    observer?.observe(root, {
      attributes: true,
      attributeFilter: ["class", "style", "data-theme-id", "data-color-scheme"],
    });
    const media =
      typeof ownerWindow.matchMedia === "function"
        ? ownerWindow.matchMedia("(prefers-color-scheme: dark)")
        : null;
    media?.addEventListener("change", bump);
    return () => {
      observer?.disconnect();
      media?.removeEventListener("change", bump);
    };
  }, [ownerWindow, settings.themeId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- flushes cached offscreen canvas glow sprites when the active theme palette changes
  useEffect(() => {
    engine.onThemeChanged(theme);
  }, [engine, theme]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a 1-second owner-window timer for live elapsed durations only while subagents are running
  useEffect(() => {
    if (summary.running <= 0) return;
    const intervalId = ownerWindow.setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      ownerWindow.clearInterval(intervalId);
    };
  }, [ownerWindow, summary.running]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- re-warms the imperative physics simulation when graph topology changes
  useEffect(() => {
    engine.onTopologyChanged(topologyKey);
  }, [engine, topologyKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to container resize notifications via observeResize to size the canvas and HUD
  useEffect(() => {
    const element = containerRef.current;
    if (element === null) return;
    const updateFromElement = () => {
      const rect = element.getBoundingClientRect();
      const rawWidth = rect.width || element.clientWidth;
      const rawHeight = rect.height || element.clientHeight;
      if (rawWidth <= 0 || rawHeight <= 0) return;
      const width = Math.max(260, Math.round(rawWidth));
      const height = Math.max(260, Math.round(rawHeight));
      setStageSize((prev) =>
        prev.measured && prev.width === width && prev.height === height
          ? prev
          : { width, height, measured: true },
      );
    };

    if (typeof ResizeObserver === "undefined") {
      const frameId = ownerWindow.requestAnimationFrame(updateFromElement);
      return () => ownerWindow.cancelAnimationFrame(frameId);
    }

    return observeResize(element, updateFromElement);
  }, [ownerWindow]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pre-warms physics and auto-fits the imperative camera once real viewport dimensions arrive
  useEffect(() => {
    engine.prewarmAndAutoFit(stageSize.width, stageSize.height, stageSize.measured);
  }, [engine, stageSize.height, stageSize.measured, stageSize.width]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- attaches a non-passive wheel listener so canvas zoom prevents parent scroll without browser warnings
  useEffect(() => {
    const stageElement = stageInputRef.current;
    if (stageElement === null) return;

    const handleWheel = (event: WheelEvent) => {
      engine.handleWheel(event, canvasRef.current);
    };

    stageElement.addEventListener("wheel", handleWheel, { passive: false });
    return () => {
      stageElement.removeEventListener("wheel", handleWheel);
    };
  }, [engine]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the imperative Canvas2D physics, camera, render, and accessible anchor loop on the owner window
  useEffect(() => engine.startLoop(ownerWindow, () => canvasRef.current), [engine, ownerWindow]);

  const updateSettings = (patch: Partial<SubagentGraphSettings>) => {
    const next = engine.applySettingsPatch(patch, settings, ownerWindow);
    setSettings(next);
  };

  const handleFitView = () => {
    engine.fitView();
  };

  const flyToNode = (nodeId: string) => {
    if (!engine.flyToNode(nodeId, ownerWindow)) return;
    setSelectedNodeId(nodeId);
    setInspectorOpen(true);
  };

  const handleToggleScope = (centerId?: string) => {
    if (scope === "local" && centerId === undefined) {
      setScope("global");
      setLocalCenterId(null);
      return;
    }
    const nextCenter = centerId ?? selectedNode?.id ?? "main";
    if (scope === "local" && localCenterId === nextCenter) {
      setScope("global");
      setLocalCenterId(null);
    } else {
      setLocalCenterId(nextCenter);
      setScope("local");
    }
  };

  const handleTracePath = (targetNodeId: string) => {
    const outcome = engine.tracePathFromMain(targetNodeId);
    setPathStartNodeId(null);
    setPathResult(outcome.toggledOff ? null : outcome.pathResult);
  };

  const handleClearPath = () => {
    setPathStartNodeId(null);
    setPathResult(null);
    engine.markDirty();
  };

  const handleTogglePin = (nodeId: string) => {
    setPinnedNodeIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
    engine.markDirty();
  };

  const handleSearchFly = () => {
    const matchId = engine.findFirstSearchMatchId();
    if (matchId !== null) {
      flyToNode(matchId);
    }
  };

  const handleNodeSelectAction = (node: SubagentGraphNode, shiftKey: boolean) => {
    const outcome = engine.selectOrTraceNode(node, shiftKey, ownerWindow);
    if (outcome.kind === "trace") {
      setPathStartNodeId(outcome.pathStartNodeId);
      setPathResult(outcome.pathResult);
      return;
    }
    setSelectedNodeId(node.id);
    setInspectorOpen(true);
  };

  const getLocalCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (canvas === null) return { sx: 0, sy: 0 };
    const rect = canvas.getBoundingClientRect();
    return { sx: clientX - rect.left, sy: clientY - rect.top };
  };

  const handleStagePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 2) return;
    const { sx, sy } = getLocalCoords(event.clientX, event.clientY);
    const { hitNode } = engine.pointerDown(sx, sy, event.button, event.shiftKey, settings.is3d);
    if (!hitNode) {
      stageInputRef.current?.focus({ preventScroll: true });
    }
    setIsDraggingCanvas(true);
    stageInputRef.current?.setPointerCapture(event.pointerId);
  };

  const handleStagePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const { sx, sy } = getLocalCoords(event.clientX, event.clientY);
    const result = engine.pointerMove(sx, sy);
    if (result.kind === "dragging") {
      setTooltip(null);
      return;
    }
    if (result.hoveredChanged) {
      setHoveredNodeId(result.hoveredNodeId);
    }
    if (result.hitNode !== null) {
      setTooltip({ node: result.hitNode, sx, sy });
    } else {
      setTooltip((prev) => (prev !== null ? null : prev));
    }
  };

  const handleStagePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    setIsDraggingCanvas(false);
    if (stageInputRef.current?.hasPointerCapture(event.pointerId)) {
      stageInputRef.current.releasePointerCapture(event.pointerId);
    }
    const { sx, sy } = getLocalCoords(event.clientX, event.clientY);
    const outcome = engine.pointerUp(sx, sy, event.button);
    if (outcome.action === "select") {
      handleNodeSelectAction(outcome.node, event.shiftKey);
    } else if (outcome.action === "clear") {
      setPathStartNodeId(null);
      setPathResult(null);
      setHotkeysOpen(false);
    }
  };

  const handleStagePointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    engine.pointerCancel();
    setIsDraggingCanvas(false);
    if (stageInputRef.current?.hasPointerCapture(event.pointerId)) {
      stageInputRef.current.releasePointerCapture(event.pointerId);
    }
  };

  const handleStagePointerLeave = () => {
    if (!engine.pointerLeave()) return;
    setHoveredNodeId(null);
    setTooltip(null);
  };

  const handleStageDoubleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (isElementOfAnyWindow(event.target) && event.target.hasAttribute("data-ag-graph-node")) {
      return;
    }
    const { sx, sy } = getLocalCoords(event.clientX, event.clientY);
    const hit = engine.hitTest(sx, sy);
    if (hit !== null && hit.item !== null) {
      onOpenNode(hit);
    } else if (hit !== null) {
      handleTogglePin(hit.id);
    } else {
      handleFitView();
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (isEditableKeyboardTarget(event.target)) return;

    if (event.key === " ") {
      if (isElementOfAnyWindow(event.target) && event.target.tagName === "BUTTON") {
        return;
      }
      event.preventDefault();
      setPaused((value) => !value);
    } else if (event.key === "3") {
      event.preventDefault();
      updateSettings({ is3d: !engine.getIs3d(settings.is3d) });
    } else if (event.key === "f" || event.key === "F" || event.key === "r" || event.key === "R") {
      event.preventDefault();
      handleFitView();
    } else if (event.key === "/") {
      event.preventDefault();
      setDrawerOpen(true);
      engine.scheduleSearchFocus(ownerWindow, () => {
        searchInputRef.current?.focus();
      });
    } else if (event.key === "i" || event.key === "I") {
      event.preventDefault();
      setInspectorOpen((value) => !value);
    } else if (event.key === "g" || event.key === "G") {
      event.preventDefault();
      setDrawerOpen((value) => !value);
    } else if (event.key === "t" || event.key === "T") {
      if (selectedNode !== null && selectedNode.id !== "main") {
        event.preventDefault();
        handleTracePath(selectedNode.id);
      }
    } else if (event.key === "?") {
      event.preventDefault();
      setHotkeysOpen((value) => !value);
    } else if (event.key === "Escape") {
      setPathStartNodeId(null);
      setPathResult(null);
      setHotkeysOpen(false);
      setSearchQuery("");
      engine.markDirty();
    }
  };

  return (
    <div
      aria-label={gt`Interactive Subagents 3D Graph`}
      className="t3-subagent-graph"
      data-ag-dim={settings.is3d ? "3d" : "2d"}
      data-ag-layout={settings.layoutMode}
      data-ag-theme={settings.themeId}
      data-subagent-graph-view="graph"
      data-theme-light={theme.isLight ? "true" : "false"}
      onKeyDown={handleKeyDown}
      ref={containerRef}
      role="application"
      style={{ background: theme.bgTop }}
    >
      <div
        aria-label={gt`Graph canvas viewport`}
        className="t3-ag-stage-input"
        data-dragging={isDraggingCanvas ? "true" : "false"}
        data-hover-node={hoveredNodeId !== null ? "true" : "false"}
        onContextMenu={(event) => event.preventDefault()}
        onDoubleClick={handleStageDoubleClick}
        onPointerCancel={handleStagePointerCancel}
        onPointerDown={handleStagePointerDown}
        onPointerLeave={handleStagePointerLeave}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerUp}
        ref={stageInputRef}
        role="application"
        tabIndex={0}
      >
        <canvas className="t3-ag-canvas" ref={canvasRef} />

        <div className="t3-ag-a11y-layer">
          {model.nodes.map((node) => {
            const isHub = node.kind === "hub";
            const isAgent = node.item !== null;
            if (!isHub && !isAgent) return null;
            const isSelected = selectedNode?.id === node.id;
            return (
              <button
                aria-label={`${node.label} (${node.stepLabel})`}
                aria-pressed={isSelected}
                className="t3-ag-hit-anchor"
                data-ag-graph-hub={isHub ? "" : undefined}
                data-ag-graph-node={isAgent ? node.id : undefined}
                data-selected={isSelected ? "true" : "false"}
                data-status={node.status}
                key={node.id}
                onClick={(event) => {
                  if (engine.consumeSuppressedAnchorClick()) {
                    return;
                  }
                  handleNodeSelectAction(node, event.shiftKey);
                }}
                onDoubleClick={() => {
                  if (node.item !== null) {
                    onOpenNode(node);
                  }
                }}
                ref={(element) => {
                  engine.bindAnchor(node.id, element);
                }}
                type="button"
              >
                {node.label}
              </button>
            );
          })}
        </div>
      </div>

      <SubagentGraphHud
        drawerOpen={drawerOpen}
        filter={filter}
        hotkeysOpen={hotkeysOpen}
        hoveredClusterId={hoveredClusterId}
        inspectorOpen={inspectorOpen}
        model={model}
        now={effectiveNow}
        onClearPath={handleClearPath}
        onCloseInspector={() => setInspectorOpen(false)}
        onFitView={handleFitView}
        onHoverClusterId={setHoveredClusterId}
        onHoverNodeId={setHoveredNodeId}
        onOpenNode={onOpenNode}
        onOpenNodeInMain={onOpenNodeInMain}
        onSearchFly={handleSearchFly}
        onSelectAndFlyNode={flyToNode}
        onSetFilter={setFilter}
        onSetSearchQuery={setSearchQuery}
        onStopNode={onStopNode}
        onToggleDrawer={() => setDrawerOpen((value) => !value)}
        onToggleHotkeys={() => setHotkeysOpen((value) => !value)}
        onToggleInspector={() => setInspectorOpen((value) => !value)}
        onTogglePaused={() => setPaused((value) => !value)}
        onTogglePin={handleTogglePin}
        onToggleScope={handleToggleScope}
        onTracePath={handleTracePath}
        onUpdateSettings={updateSettings}
        pathOrderedIds={activePathResult?.orderedNodeIds ?? null}
        paused={paused}
        scope={scope}
        searchInputRef={searchInputRef}
        searchQuery={searchQuery}
        selectedNode={selectedNode}
        settings={settings}
        stageHeight={stageSize.height}
        stageWidth={stageSize.width}
        stoppingId={stoppingId}
        summary={summary}
        theme={theme}
        tooltip={resolvedTooltip}
      />
    </div>
  );
}
