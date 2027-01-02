import { projectSubagentWorldPoint } from "@t3tools/client-runtime/subagent-graph/physics";
import {
  hashString,
  mixColors,
  rgba,
  type SubagentGraphSettings,
  type SubagentGraphThemePalette,
} from "@t3tools/client-runtime/subagent-graph/themes";
import type {
  SubagentGraphCameraState,
  SubagentGraphEdge,
  SubagentGraphModel,
  SubagentGraphNode,
} from "@t3tools/client-runtime/subagent-graph/types";

export interface SubagentGraphProjectedNode {
  readonly node: SubagentGraphNode;
  readonly sx: number;
  readonly sy: number;
  readonly sr: number;
  readonly scale: number;
  readonly depth: number;
  readonly depthAlpha: number;
  readonly visible: boolean;
}

export interface SubagentGraphRenderOptions {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly timeMs: number;
  readonly is3d: boolean;
  readonly hoveredNodeId: string | null;
  readonly hoveredClusterId: string | null;
  readonly selectedNodeId: string | null;
  readonly pathStartNodeId: string | null;
  readonly pathNodeIds: ReadonlySet<string> | null;
  readonly pathEdgeIds: ReadonlySet<string> | null;
  readonly hasSearchQuery: boolean;
  readonly reducedMotion?: boolean | undefined;
  readonly ownerDocument?: Document | undefined;
}

interface Point2D {
  readonly x: number;
  readonly y: number;
}

interface RippleWave {
  readonly nodeId: string;
  readonly color: string;
  readonly startMs: number;
  readonly durationMs: number;
}

interface StarParticle {
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly size: number;
  readonly alpha: number;
  readonly phase: number;
  readonly speed: number;
}

interface LabelCandidate {
  readonly item: SubagentGraphProjectedNode;
  readonly priority: number;
  readonly alpha: number;
  readonly fontSize: number;
  readonly bold: boolean;
}

interface PlacedLabelBox {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const STARFIELD_COUNT = 88;
const GLOW_CACHE_LIMIT = 160;
const GLOW_SPRITE_SIZE = 96;
const MAX_RIPPLES = 20;
const DEFAULT_RIPPLE_DURATION_MS = 760;

function createStarfield(count = STARFIELD_COUNT): StarParticle[] {
  const stars: StarParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    const h1 = hashString(`astra-star:${i}:a`);
    const h2 = hashString(`astra-star:${i}:b`);
    const h3 = hashString(`astra-star:${i}:c`);
    stars.push({
      nx: (h1 % 2000) / 1000 - 1,
      ny: (h2 % 2000) / 1000 - 1,
      nz: (h3 % 1000) / 1000,
      size: Math.max(0.45, 0.55 + ((h1 >>> 8) % 10) * 0.13),
      alpha: Math.max(0.06, 0.08 + ((h2 >>> 8) % 10) * 0.026),
      phase: ((h3 >>> 6) % 628) / 100,
      speed: Math.max(0.3, 0.65 + ((h1 >>> 12) % 10) * 0.14),
    });
  }
  return stars;
}

export function shouldAnimateEdgePulse(
  edge: Pick<SubagentGraphEdge, "kind" | "isRunning">,
  animatePulses: boolean,
  reducedMotion: boolean,
  isPathEdge: boolean,
): boolean {
  if (!animatePulses || reducedMotion) return false;
  if (edge.kind === "wave") return false;
  return isPathEdge || edge.isRunning;
}

export class SubagentGraphRenderer {
  private readonly glowCache = new Map<string, HTMLCanvasElement>();
  private glowCacheDocument: Document | null = null;
  private lastProjected: SubagentGraphProjectedNode[] = [];
  private readonly projectedMap = new Map<string, SubagentGraphProjectedNode>();
  private ripples: RippleWave[] = [];
  private readonly stars: readonly StarParticle[] = createStarfield(STARFIELD_COUNT);

  clearCache(): void {
    this.glowCache.clear();
    this.glowCacheDocument = null;
  }

  triggerRipple(
    nodeId: string,
    color: string,
    durationMs = DEFAULT_RIPPLE_DURATION_MS,
    nowMs?: number,
  ): void {
    const startMs =
      nowMs !== undefined && Number.isFinite(nowMs)
        ? nowMs
        : typeof performance !== "undefined"
          ? performance.now()
          : Date.now();
    const safeDuration =
      Number.isFinite(durationMs) && durationMs > 0 ? durationMs : DEFAULT_RIPPLE_DURATION_MS;
    this.ripples.push({ nodeId, color, startMs, durationMs: safeDuration });
    if (this.ripples.length > MAX_RIPPLES) {
      this.ripples.shift();
    }
  }

  hasActiveRipples(nowMs: number): boolean {
    if (!Number.isFinite(nowMs)) {
      return this.ripples.length > 0;
    }
    this.ripples = this.ripples.filter((r) => nowMs - r.startMs < r.durationMs);
    return this.ripples.length > 0;
  }

  private getGlowSprite(
    color: string,
    isLight: boolean,
    ownerDocument?: Document,
  ): HTMLCanvasElement | null {
    const doc = ownerDocument ?? (typeof document !== "undefined" ? document : null);
    if (doc === null) return null;

    // Pop-out windows own separate Documents; flush cached sprites when switching documents.
    if (this.glowCacheDocument !== doc) {
      this.glowCache.clear();
      this.glowCacheDocument = doc;
    }

    const key = `${color}:${isLight ? "L" : "D"}`;
    const existing = this.glowCache.get(key);
    if (existing !== undefined) return existing;

    if (this.glowCache.size > GLOW_CACHE_LIMIT) {
      this.glowCache.clear();
    }

    const half = GLOW_SPRITE_SIZE / 2;
    const offscreen = doc.createElement("canvas");
    offscreen.width = GLOW_SPRITE_SIZE;
    offscreen.height = GLOW_SPRITE_SIZE;
    const octx = offscreen.getContext("2d");
    if (octx !== null) {
      const grad = octx.createRadialGradient(half, half, 0, half, half, half);
      if (isLight) {
        grad.addColorStop(0, rgba(color, 0.56));
        grad.addColorStop(0.3, rgba(color, 0.22));
        grad.addColorStop(0.65, rgba(color, 0.06));
        grad.addColorStop(1, rgba(color, 0));
      } else {
        grad.addColorStop(0, rgba(color, 0.96));
        grad.addColorStop(0.24, rgba(color, 0.44));
        grad.addColorStop(0.56, rgba(color, 0.12));
        grad.addColorStop(1, rgba(color, 0));
      }
      octx.fillStyle = grad;
      octx.fillRect(0, 0, GLOW_SPRITE_SIZE, GLOW_SPRITE_SIZE);
    }
    this.glowCache.set(key, offscreen);
    return offscreen;
  }

  hitTestNode(sx: number, sy: number): SubagentGraphNode | null {
    for (let i = this.lastProjected.length - 1; i >= 0; i -= 1) {
      const p = this.lastProjected[i];
      if (p === undefined || !p.visible) continue;
      const hitR = Math.max(12, p.sr + 7);
      const dx = sx - p.sx;
      const dy = sy - p.sy;
      if (dx * dx + dy * dy <= hitR * hitR) {
        return p.node;
      }
    }
    return null;
  }

  getProjectedNode(nodeId: string): SubagentGraphProjectedNode | undefined {
    return this.projectedMap.get(nodeId);
  }

  getProjectedNodes(): readonly SubagentGraphProjectedNode[] {
    return this.lastProjected;
  }

  render(
    ctx: CanvasRenderingContext2D,
    model: SubagentGraphModel,
    camera: SubagentGraphCameraState,
    settings: SubagentGraphSettings,
    theme: SubagentGraphThemePalette,
    opts: SubagentGraphRenderOptions,
  ): void {
    const {
      width,
      height,
      dpr,
      timeMs,
      is3d,
      hoveredNodeId,
      hoveredClusterId,
      selectedNodeId,
      pathStartNodeId,
      pathNodeIds,
      pathEdgeIds,
      hasSearchQuery,
      reducedMotion = false,
      ownerDocument,
    } = opts;

    this.lastProjected = [];
    this.projectedMap.clear();
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return;
    }

    const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const safeTimeMs = Number.isFinite(timeMs) ? timeMs : 0;
    const timeSec = safeTimeMs * 0.001;

    ctx.save();
    ctx.setTransform(safeDpr, 0, 0, safeDpr, 0, 0);

    const hasActiveNodes = model.nodes.some((node) => node.isActive);
    this.drawBackground(
      ctx,
      width,
      height,
      camera,
      settings,
      theme,
      is3d,
      timeSec,
      reducedMotion,
      hasActiveNodes,
    );

    const safeDistance = Math.max(35, Number.isFinite(camera.distance) ? camera.distance : 540);
    for (const node of model.nodes) {
      const proj = projectSubagentWorldPoint(
        node.x,
        node.y,
        node.z,
        camera,
        width,
        height,
        is3d,
        settings.fov3d,
      );
      const sr = Math.max(2.2, node.radius * proj.scale);

      let depthAlpha = 1;
      if (is3d && settings.depthFog3d > 0) {
        const norm = (proj.depth - safeDistance * 0.56) / Math.max(1, safeDistance * 1.15);
        const fog = Math.max(0, Math.min(1, norm));
        depthAlpha = Math.max(0.22, 1 - fog * settings.depthFog3d * 0.82);
      }

      const projected: SubagentGraphProjectedNode = {
        node,
        sx: proj.sx,
        sy: proj.sy,
        sr,
        scale: proj.scale,
        depth: proj.depth,
        depthAlpha,
        visible: proj.visible,
      };
      this.lastProjected.push(projected);
      this.projectedMap.set(node.id, projected);
    }

    if (is3d) {
      this.lastProjected.sort((a, b) => b.depth - a.depth);
    }

    const focusNodeId = hoveredNodeId ?? selectedNodeId;
    let hop1Ids: Set<string> | null = null;
    let hop2Ids: Set<string> | null = null;
    if (focusNodeId !== null) {
      hop1Ids = new Set<string>([focusNodeId]);
      for (const edge of model.edges) {
        if (edge.sourceId === focusNodeId) hop1Ids.add(edge.targetId);
        if (edge.targetId === focusNodeId) hop1Ids.add(edge.sourceId);
      }
      if (settings.twoHopHover) {
        hop2Ids = new Set<string>();
        for (const edge of model.edges) {
          if (hop1Ids.has(edge.sourceId) && !hop1Ids.has(edge.targetId)) {
            hop2Ids.add(edge.targetId);
          }
          if (hop1Ids.has(edge.targetId) && !hop1Ids.has(edge.sourceId)) {
            hop2Ids.add(edge.sourceId);
          }
        }
      }
    }

    if (settings.showClusterNebulae && model.clusters.length > 0) {
      this.drawClusterNebulae(
        ctx,
        model,
        camera,
        settings,
        theme,
        width,
        height,
        is3d,
        hoveredClusterId,
        focusNodeId,
      );
    }

    const isHoverFocus = hoveredNodeId !== null;
    this.drawEdges(
      ctx,
      model.edges,
      settings,
      theme,
      timeSec,
      is3d,
      focusNodeId,
      isHoverFocus,
      hop1Ids,
      hoveredClusterId,
      pathEdgeIds,
      hasSearchQuery,
      reducedMotion,
      ownerDocument,
    );

    this.drawNodes(
      ctx,
      settings,
      theme,
      timeSec,
      safeTimeMs,
      focusNodeId,
      isHoverFocus,
      selectedNodeId,
      hop1Ids,
      hop2Ids,
      hoveredClusterId,
      pathStartNodeId,
      pathNodeIds,
      hasSearchQuery,
      reducedMotion,
      ownerDocument,
    );

    this.drawLabels(
      ctx,
      model,
      camera,
      settings,
      theme,
      width,
      height,
      is3d,
      focusNodeId,
      isHoverFocus,
      hop1Ids,
      hop2Ids,
      hoveredClusterId,
      pathNodeIds,
      hasSearchQuery,
    );

    ctx.restore();
  }

  private drawBackground(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: SubagentGraphCameraState,
    settings: SubagentGraphSettings,
    theme: SubagentGraphThemePalette,
    is3d: boolean,
    timeSec: number,
    reducedMotion: boolean,
    hasActiveNodes: boolean,
  ): void {
    const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
    bgGrad.addColorStop(0, theme.bgTop);
    bgGrad.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    const rad = Math.max(width, height) * 0.64;
    const radial = ctx.createRadialGradient(
      width * 0.5,
      height * 0.46,
      0,
      width * 0.5,
      height * 0.46,
      rad,
    );
    radial.addColorStop(0, theme.bgRadial);
    radial.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = radial;
    ctx.fillRect(0, 0, width, height);

    if (!theme.isLight) {
      const subRad = Math.max(width, height) * 0.45;
      const subWash = ctx.createRadialGradient(
        width * 0.28,
        height * 0.28,
        0,
        width * 0.28,
        height * 0.28,
        subRad,
      );
      subWash.addColorStop(0, rgba(theme.accent, 0.055));
      subWash.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = subWash;
      ctx.fillRect(0, 0, width, height);

      const vig = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        Math.min(width, height) * 0.34,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.78,
      );
      vig.addColorStop(0, "rgba(0,0,0,0)");
      vig.addColorStop(1, "rgba(0,0,0,0.44)");
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, width, height);
    }

    const safePanX = Number.isFinite(camera.panX) ? camera.panX : 0;
    const safePanY = Number.isFinite(camera.panY) ? camera.panY : 0;
    const safeYaw = Number.isFinite(camera.yaw) ? camera.yaw : 0;
    const safePitch = Number.isFinite(camera.pitch) ? camera.pitch : 0;
    const safeZoom = Math.max(0.001, Number.isFinite(camera.zoom) ? camera.zoom : 1);

    if (settings.showStarfield && !theme.isLight) {
      const panShiftX = is3d ? -safeYaw * 165 : -safePanX * 0.14;
      const panShiftY = is3d ? safePitch * 135 : -safePanY * 0.14;

      for (const s of this.stars) {
        const parallax = 0.35 + s.nz * 0.65;
        const rawX =
          ((((s.nx * 0.5 + 0.5) * width + panShiftX * parallax) % width) + width) % width;
        const rawY =
          ((((s.ny * 0.5 + 0.5) * height + panShiftY * parallax) % height) + height) % height;
        const twinkle =
          reducedMotion || !hasActiveNodes
            ? 0.65
            : 0.55 + 0.45 * Math.sin(timeSec * s.speed + s.phase);
        ctx.fillStyle = rgba(theme.labelColor, s.alpha * twinkle);
        ctx.beginPath();
        ctx.arc(rawX, rawY, s.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!settings.showBackgroundGrid) return;

    if (!is3d) {
      if (settings.layoutMode === "orbital" || settings.layoutMode === "solar") {
        const center = projectSubagentWorldPoint(
          0,
          0,
          0,
          camera,
          width,
          height,
          false,
          settings.fov3d,
        );
        ctx.save();
        ctx.strokeStyle = theme.gridColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 8]);
        for (const r of [96, 168, 238, 302]) {
          ctx.beginPath();
          ctx.arc(center.sx, center.sy, r * safeZoom, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      } else if (settings.layoutMode === "sphere") {
        const center = projectSubagentWorldPoint(
          0,
          0,
          0,
          camera,
          width,
          height,
          false,
          settings.fov3d,
        );
        ctx.save();
        ctx.strokeStyle = theme.gridColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 7]);
        for (const r of [110, 210]) {
          ctx.beginPath();
          ctx.arc(center.sx, center.sy, r * safeZoom, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.restore();
      } else if (settings.layoutMode === "helix") {
        const p1 = projectSubagentWorldPoint(
          -280,
          0,
          0,
          camera,
          width,
          height,
          false,
          settings.fov3d,
        );
        const p2 = projectSubagentWorldPoint(
          280,
          0,
          0,
          camera,
          width,
          height,
          false,
          settings.fov3d,
        );
        ctx.save();
        ctx.strokeStyle = theme.gridColor;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 8]);
        ctx.beginPath();
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      } else {
        const spacing = 48 * 2 ** Math.floor(Math.log2(Math.max(0.25, 1 / safeZoom)));
        const stepPx = spacing * safeZoom;
        if (stepPx >= 18 && stepPx <= 140) {
          const worldLeft = safePanX - (width * 0.5) / safeZoom;
          const worldTop = safePanY - (height * 0.5) / safeZoom;
          const startX = Math.floor(worldLeft / spacing) * spacing;
          const startY = Math.floor(worldTop / spacing) * spacing;
          const endX = worldLeft + width / safeZoom + spacing;
          const endY = worldTop + height / safeZoom + spacing;

          ctx.fillStyle = theme.gridColor;
          for (let wx = startX; wx < endX; wx += spacing) {
            const sx = width * 0.5 + (wx - safePanX) * safeZoom;
            for (let wy = startY; wy < endY; wy += spacing) {
              const sy = height * 0.5 + (wy - safePanY) * safeZoom;
              ctx.fillRect(sx - 0.75, sy - 0.75, 1.5, 1.5);
            }
          }
        }
      }
      return;
    }

    const floorY = settings.layoutMode === "orbital" ? 0 : 210;
    const rings = [130, 240, 360, 480];
    ctx.lineWidth = 1;
    ctx.strokeStyle = theme.gridColor;

    for (const r of rings) {
      ctx.beginPath();
      let started = false;
      const segments = 56;
      for (let i = 0; i <= segments; i += 1) {
        const a = (i / segments) * Math.PI * 2;
        const p = projectSubagentWorldPoint(
          Math.cos(a) * r,
          floorY,
          Math.sin(a) * r,
          camera,
          width,
          height,
          true,
          settings.fov3d,
        );
        if (!p.visible) {
          started = false;
          continue;
        }
        if (!started) {
          ctx.moveTo(p.sx, p.sy);
          started = true;
        } else {
          ctx.lineTo(p.sx, p.sy);
        }
      }
      ctx.stroke();
    }

    for (let k = 0; k < 6; k += 1) {
      const a = (k / 6) * Math.PI * 2;
      const p1 = projectSubagentWorldPoint(
        Math.cos(a) * 130,
        floorY,
        Math.sin(a) * 130,
        camera,
        width,
        height,
        true,
        settings.fov3d,
      );
      const p2 = projectSubagentWorldPoint(
        Math.cos(a) * 480,
        floorY,
        Math.sin(a) * 480,
        camera,
        width,
        height,
        true,
        settings.fov3d,
      );
      if (p1.visible && p2.visible) {
        ctx.beginPath();
        ctx.moveTo(p1.sx, p1.sy);
        ctx.lineTo(p2.sx, p2.sy);
        ctx.stroke();
      }
    }
  }

  private drawClusterNebulae(
    ctx: CanvasRenderingContext2D,
    model: SubagentGraphModel,
    camera: SubagentGraphCameraState,
    settings: SubagentGraphSettings,
    theme: SubagentGraphThemePalette,
    width: number,
    height: number,
    is3d: boolean,
    hoveredClusterId: string | null,
    focusNodeId: string | null,
  ): void {
    const items = model.clusters
      .filter((c) => c.nodeIds.length >= 2)
      .map((c) => ({
        cluster: c,
        proj: projectSubagentWorldPoint(
          c.cx,
          c.cy,
          c.cz,
          camera,
          width,
          height,
          is3d,
          settings.fov3d,
        ),
      }))
      .filter((item) => item.proj.visible);

    if (is3d) {
      items.sort((a, b) => b.proj.depth - a.proj.depth);
    }

    ctx.save();
    for (const { cluster, proj } of items) {
      const screenR = Math.max(32, cluster.radius * proj.scale);
      if (!Number.isFinite(proj.sx) || !Number.isFinite(proj.sy) || !Number.isFinite(screenR)) {
        continue;
      }

      const isHovered = hoveredClusterId === cluster.id;
      const baseAlpha = isHovered
        ? 0.22
        : focusNodeId !== null
          ? 0.045
          : theme.isLight
            ? 0.08
            : 0.115;

      const grad = ctx.createRadialGradient(
        proj.sx,
        proj.sy,
        screenR * 0.1,
        proj.sx,
        proj.sy,
        screenR,
      );
      grad.addColorStop(0, rgba(cluster.color, baseAlpha));
      grad.addColorStop(0.55, rgba(cluster.color, baseAlpha * 0.45));
      grad.addColorStop(1, rgba(cluster.color, 0));

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(proj.sx, proj.sy, screenR, 0, Math.PI * 2);
      ctx.fill();

      if (isHovered || (settings.showClusterLabels && screenR > 44)) {
        ctx.strokeStyle = rgba(cluster.color, isHovered ? 0.48 : 0.15);
        ctx.lineWidth = isHovered ? 1.4 : 0.8;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, screenR * 0.86, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (isHovered && cluster.nodeIds.length <= 24) {
        ctx.strokeStyle = rgba(cluster.color, 0.24);
        ctx.lineWidth = 0.9;
        for (let i = 0; i < cluster.nodeIds.length; i += 1) {
          const idA = cluster.nodeIds[i];
          const pA = idA !== undefined ? this.projectedMap.get(idA) : undefined;
          if (pA === undefined || !pA.visible) continue;
          for (let j = i + 1; j < cluster.nodeIds.length; j += 1) {
            const idB = cluster.nodeIds[j];
            const pB = idB !== undefined ? this.projectedMap.get(idB) : undefined;
            if (pB === undefined || !pB.visible) continue;
            ctx.beginPath();
            ctx.moveTo(pA.sx, pA.sy);
            ctx.lineTo(pB.sx, pB.sy);
            ctx.stroke();
          }
        }
      }
    }
    ctx.restore();
  }

  private computeControlPoint(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    edge: SubagentGraphEdge,
    curvedLinks: boolean,
  ): Point2D | null {
    if (!curvedLinks && !edge.bidirectional) return null;
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 12) return null;
    const nx = -dy / len;
    const ny = dx / len;
    const curvature = edge.bidirectional
      ? Math.min(34, len * 0.16) * edge.curveOffset
      : Math.min(26, len * 0.11) * edge.curveOffset;
    return {
      x: (x1 + x2) * 0.5 + nx * curvature,
      y: (y1 + y2) * 0.5 + ny * curvature,
    };
  }

  private evalCurvePoint(
    x1: number,
    y1: number,
    cp: Point2D | null,
    x2: number,
    y2: number,
    t: number,
  ): Point2D {
    if (cp === null) {
      return { x: x1 + (x2 - x1) * t, y: y1 + (y2 - y1) * t };
    }
    const inv = 1 - t;
    return {
      x: inv * inv * x1 + 2 * inv * t * cp.x + t * t * x2,
      y: inv * inv * y1 + 2 * inv * t * cp.y + t * t * y2,
    };
  }

  private drawEdges(
    ctx: CanvasRenderingContext2D,
    edges: readonly SubagentGraphEdge[],
    settings: SubagentGraphSettings,
    theme: SubagentGraphThemePalette,
    timeSec: number,
    is3d: boolean,
    focusNodeId: string | null,
    isHoverFocus: boolean,
    hop1Ids: ReadonlySet<string> | null,
    hoveredClusterId: string | null,
    pathEdgeIds: ReadonlySet<string> | null,
    hasSearchQuery: boolean,
    reducedMotion: boolean,
    ownerDocument?: Document,
  ): void {
    const drawItems: {
      readonly edge: SubagentGraphEdge;
      readonly s: SubagentGraphProjectedNode;
      readonly t: SubagentGraphProjectedNode;
      readonly avgDepth: number;
    }[] = [];

    for (const edge of edges) {
      const s = this.projectedMap.get(edge.sourceId);
      const t = this.projectedMap.get(edge.targetId);
      if (s === undefined || t === undefined || (!s.visible && !t.visible)) continue;
      if (is3d && (s.depth <= 35 || t.depth <= 35)) continue;
      drawItems.push({ edge, s, t, avgDepth: (s.depth + t.depth) * 0.5 });
    }

    if (is3d) {
      drawItems.sort((a, b) => b.avgDepth - a.avgDepth);
    }

    const pulseGlowSprite =
      settings.animatePulses && !reducedMotion
        ? this.getGlowSprite(theme.pulseColor, theme.isLight, ownerDocument)
        : null;

    let maxDegree = 1;
    for (const item of drawItems) {
      if (item.edge.source.degree > maxDegree) maxDegree = item.edge.source.degree;
      if (item.edge.target.degree > maxDegree) maxDegree = item.edge.target.degree;
    }

    for (const { edge, s, t } of drawItems) {
      const isPathEdge = pathEdgeIds?.has(edge.id) ?? false;
      const isOutgoingFromFocus = focusNodeId !== null && edge.sourceId === focusNodeId;
      const isIncomingToFocus = focusNodeId !== null && edge.targetId === focusNodeId;
      const isConnectedToFocus = isOutgoingFromFocus || isIncomingToFocus;
      const isHop2Edge =
        settings.twoHopHover &&
        hop1Ids !== null &&
        !isConnectedToFocus &&
        (hop1Ids.has(edge.sourceId) || hop1Ids.has(edge.targetId));
      const isClusterHit =
        hoveredClusterId !== null &&
        (edge.source.clusterId === hoveredClusterId || edge.target.clusterId === hoveredClusterId);

      const isSettledDone =
        !edge.isRunning && edge.kind !== "wave" && edge.target.status === "done";

      let alpha = settings.linkOpacity;
      if (edge.kind === "wave") {
        alpha = Math.max(0.14, settings.linkOpacity * 0.55);
      } else if (edge.isRunning) {
        alpha = Math.min(0.88, alpha * 1.65 + 0.16);
      } else if (edge.kind === "workflow") {
        alpha = Math.min(0.82, alpha * (isSettledDone ? 0.62 : 1.25));
      } else if (isSettledDone) {
        alpha *= 0.36;
      }

      if (pathEdgeIds !== null) {
        alpha = isPathEdge ? 0.98 : alpha * 0.16;
      } else if (focusNodeId !== null) {
        alpha = isConnectedToFocus
          ? Math.min(0.96, settings.linkOpacity * 2.1 + 0.3)
          : isHop2Edge
            ? Math.max(isHoverFocus ? 0.2 : 0.38, alpha * (isHoverFocus ? 0.62 : 0.85))
            : alpha * (isHoverFocus ? 0.2 : 0.56);
      } else if (hoveredClusterId !== null) {
        alpha = isClusterHit ? Math.min(0.92, settings.linkOpacity * 2.0 + 0.2) : alpha * 0.22;
      }

      if (hasSearchQuery && !edge.source.matchesQuery && !edge.target.matchesQuery) {
        alpha *= 0.18;
      }

      alpha *= Math.min(s.depthAlpha, t.depthAlpha);
      if (alpha < 0.015) continue;

      const cp = this.computeControlPoint(s.sx, s.sy, t.sx, t.sy, edge, settings.curvedLinks);

      let edgeStartColor = edge.source.color;
      let edgeEndColor = edge.target.color;
      if (isPathEdge) {
        edgeStartColor = theme.nodeActive;
        edgeEndColor = theme.accent;
      } else if (edge.kind === "wave") {
        edgeStartColor = mixColors(edge.source.color, theme.accent, 0.4);
        edgeEndColor = mixColors(edge.target.color, theme.accent, 0.4);
      } else if (isIncomingToFocus) {
        edgeStartColor = mixColors(edge.source.color, theme.nodeIncoming, 0.55);
        edgeEndColor = theme.nodeIncoming;
      } else if (isOutgoingFromFocus) {
        edgeStartColor = theme.linkHighlight;
        edgeEndColor = mixColors(edge.target.color, theme.linkHighlight, 0.5);
      } else if (edge.kind === "workflow") {
        edgeStartColor = mixColors(theme.nodeWorkflow, theme.accent, 0.32);
        edgeEndColor = mixColors(
          edge.target.color,
          theme.nodeWorkflow,
          isSettledDone ? 0.42 : 0.62,
        );
      } else if (isSettledDone && settings.colorMode === "status") {
        edgeStartColor =
          edge.source.status === "done"
            ? theme.nodeDone
            : mixColors(edge.source.color, theme.nodeDone, 0.5);
        edgeEndColor = theme.nodeDone;
      }

      const midColor = mixColors(edgeStartColor, edgeEndColor, 0.5);

      ctx.save();
      if (
        Number.isFinite(s.sx) &&
        Number.isFinite(s.sy) &&
        Number.isFinite(t.sx) &&
        Number.isFinite(t.sy) &&
        Math.hypot(t.sx - s.sx, t.sy - s.sy) > 2
      ) {
        const grad = ctx.createLinearGradient(s.sx, s.sy, t.sx, t.sy);
        grad.addColorStop(0, rgba(edgeStartColor, alpha));
        grad.addColorStop(1, rgba(edgeEndColor, alpha));
        ctx.strokeStyle = grad;
      } else {
        ctx.strokeStyle = rgba(midColor, alpha);
      }

      ctx.lineWidth = isPathEdge
        ? Math.max(2.4, 2.8 * Math.min(s.scale, 1.4))
        : isConnectedToFocus || edge.isRunning
          ? Math.max(1.35, 1.95 * Math.min(s.scale, 1.35))
          : edge.kind === "workflow"
            ? Math.max(1.05, 1.4 * Math.min((s.scale + t.scale) * 0.5, 1.25))
            : Math.max(0.75, 1.1 * Math.min((s.scale + t.scale) * 0.5, 1.2));

      if (edge.kind === "wave" && !isPathEdge) {
        ctx.setLineDash([2.5, 5.5]);
      }

      ctx.beginPath();
      ctx.moveTo(s.sx, s.sy);
      if (cp !== null) {
        ctx.quadraticCurveTo(cp.x, cp.y, t.sx, t.sy);
      } else {
        ctx.lineTo(t.sx, t.sy);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      if (settings.showArrows && edge.kind !== "wave") {
        const segLen = Math.hypot(t.sx - s.sx, t.sy - s.sy);
        if (segLen > t.sr + 10) {
          const dirX = cp !== null ? t.sx - cp.x : t.sx - s.sx;
          const dirY = cp !== null ? t.sy - cp.y : t.sy - s.sy;
          const dirLen = Math.hypot(dirX, dirY) || 1;
          const ux = dirX / dirLen;
          const uy = dirY / dirLen;

          const tipX = t.sx - ux * (t.sr + 3.5);
          const tipY = t.sy - uy * (t.sr + 3.5);
          const arrowLen =
            (isPathEdge ? 9.5 : isConnectedToFocus || edge.isRunning ? 8.2 : 6.4) *
            settings.arrowSize *
            Math.max(0.55, Math.min(1.25, t.scale));
          const halfWidth = arrowLen * 0.46;

          const baseX = tipX - ux * arrowLen;
          const baseY = tipY - uy * arrowLen;
          const perpX = -uy;
          const perpY = ux;

          const arrowAlpha =
            isSettledDone && !isPathEdge && !isConnectedToFocus
              ? Math.min(0.55, alpha * 1.25)
              : Math.min(1, alpha * 1.65 + 0.16);
          ctx.fillStyle = rgba(isPathEdge ? theme.nodeActive : edgeEndColor, arrowAlpha);
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(baseX + perpX * halfWidth, baseY + perpY * halfWidth);
          ctx.lineTo(tipX - ux * arrowLen * 0.72, tipY - uy * arrowLen * 0.72);
          ctx.lineTo(baseX - perpX * halfWidth, baseY - perpY * halfWidth);
          ctx.closePath();
          ctx.fill();
        }
      }

      const shouldPulse = shouldAnimateEdgePulse(
        edge,
        settings.animatePulses,
        reducedMotion,
        isPathEdge,
      );

      if (shouldPulse) {
        const baseDensity = Math.max(1, Math.min(3, Math.round(settings.pulseDensity)));
        const hubLinks = Math.max(edge.source.degree, edge.target.degree);
        const degreeNorm = settings.adaptivePulses
          ? Math.min(1, Math.max(0, (hubLinks - 1) / Math.max(3, maxDegree - 1)))
          : 0.5;

        let density: number;
        if (isPathEdge) {
          density = Math.max(2, baseDensity);
        } else if (edge.isRunning) {
          density = settings.adaptivePulses ? Math.min(4, baseDensity + 1) : baseDensity;
        } else if (settings.adaptivePulses) {
          density = degreeNorm < 0.4 ? 1 : baseDensity;
        } else {
          density = 1;
        }

        const degreeSpeedMult = settings.adaptivePulses ? 0.7 + degreeNorm * 0.85 : 1;
        const runningBoost = edge.isRunning ? 1.55 : 0.72;
        const speed =
          settings.pulseSpeed *
          degreeSpeedMult *
          runningBoost *
          (isPathEdge ? 0.52 : isConnectedToFocus ? 0.36 : 0.24);
        const tailLen = 0.075 + (edge.isRunning ? 0.05 : 0.02);

        for (let pIdx = 0; pIdx < density; pIdx += 1) {
          const rawT = (((timeSec * speed + edge.phase + pIdx / density) % 1) + 1) % 1;
          const pt = this.evalCurvePoint(s.sx, s.sy, cp, t.sx, t.sy, rawT);
          const tailT = Math.max(0, rawT - tailLen);
          const tailPt = this.evalCurvePoint(s.sx, s.sy, cp, t.sx, t.sy, tailT);

          const pulseAlpha =
            Math.sin(rawT * Math.PI) *
            (isPathEdge || edge.isRunning ? 0.96 : isConnectedToFocus ? 0.82 : 0.48) *
            Math.min(s.depthAlpha, t.depthAlpha);
          if (pulseAlpha <= 0.03) continue;
          if (
            !Number.isFinite(pt.x) ||
            !Number.isFinite(pt.y) ||
            !Number.isFinite(tailPt.x) ||
            !Number.isFinite(tailPt.y)
          ) {
            continue;
          }

          const tailGrad = ctx.createLinearGradient(tailPt.x, tailPt.y, pt.x, pt.y);
          tailGrad.addColorStop(0, rgba(midColor, 0));
          tailGrad.addColorStop(1, rgba(theme.pulseColor, pulseAlpha));

          ctx.strokeStyle = tailGrad;
          ctx.lineWidth = isPathEdge ? 2.8 : edge.isRunning ? 2.3 : 1.5;
          ctx.beginPath();
          ctx.moveTo(tailPt.x, tailPt.y);
          ctx.lineTo(pt.x, pt.y);
          ctx.stroke();

          if (pulseGlowSprite !== null) {
            const spriteSize =
              (isPathEdge ? 19 : edge.isRunning ? 17 : 12) * Math.max(0.55, Math.min(1.3, t.scale));
            if (!theme.isLight) {
              ctx.globalCompositeOperation = "lighter";
            }
            ctx.globalAlpha = pulseAlpha;
            ctx.drawImage(
              pulseGlowSprite,
              pt.x - spriteSize * 0.5,
              pt.y - spriteSize * 0.5,
              spriteSize,
              spriteSize,
            );
            ctx.globalCompositeOperation = "source-over";
            ctx.globalAlpha = 1;
          }
        }
      }

      ctx.restore();
    }
  }

  private drawNodes(
    ctx: CanvasRenderingContext2D,
    settings: SubagentGraphSettings,
    theme: SubagentGraphThemePalette,
    timeSec: number,
    timeMs: number,
    focusNodeId: string | null,
    isHoverFocus: boolean,
    selectedNodeId: string | null,
    hop1Ids: ReadonlySet<string> | null,
    hop2Ids: ReadonlySet<string> | null,
    hoveredClusterId: string | null,
    pathStartNodeId: string | null,
    pathNodeIds: ReadonlySet<string> | null,
    hasSearchQuery: boolean,
    reducedMotion: boolean,
    ownerDocument?: Document,
  ): void {
    this.ripples = this.ripples.filter((r) => timeMs - r.startMs < r.durationMs);

    for (const item of this.lastProjected) {
      if (!item.visible) continue;
      const { node, sx, sy, sr, depthAlpha } = item;
      if (!Number.isFinite(sx) || !Number.isFinite(sy) || !Number.isFinite(sr)) continue;

      const isHovered = focusNodeId === node.id;
      const isSelected = selectedNodeId === node.id;
      const isHop1 = hop1Ids?.has(node.id) ?? false;
      const isHop2 = hop2Ids?.has(node.id) ?? false;
      const isPathNode = pathNodeIds?.has(node.id) ?? false;
      const isPathStart = pathStartNodeId === node.id;
      const isClusterHit = hoveredClusterId !== null && node.clusterId === hoveredClusterId;

      let focusAlpha = 1;
      if (pathNodeIds !== null) {
        focusAlpha = isPathNode ? 1 : 0.2;
      } else if (focusNodeId !== null) {
        focusAlpha = isHop1
          ? 1
          : isHop2
            ? isHoverFocus
              ? 0.62
              : 0.82
            : isHoverFocus
              ? 0.24
              : 0.58;
      } else if (hoveredClusterId !== null && !isClusterHit && node.kind !== "hub") {
        focusAlpha = 0.24;
      }

      if (hasSearchQuery && !node.matchesQuery) {
        focusAlpha *= 0.18;
      }

      const finalAlpha = Math.max(0.08, focusAlpha * depthAlpha);
      const isEmphasized = isHovered || isSelected || isPathNode;
      const isSettledDone = !node.isActive && node.status === "done";
      const isDimmedDone = isSettledDone && !isEmphasized;
      const nodeColor = isPathNode
        ? theme.nodeActive
        : isSettledDone && settings.colorMode === "status" && node.kind !== "workflow"
          ? theme.nodeDone
          : node.color;
      const bodyColor = isDimmedDone
        ? mixColors(nodeColor, theme.bgTop, theme.isLight ? 0.12 : 0.26)
        : nodeColor;
      const bodyAlpha = isDimmedDone ? Math.max(0.14, finalAlpha * 0.5) : finalAlpha;

      ctx.save();

      if (settings.glowIntensity > 0 && !isDimmedDone) {
        const glowBoost =
          isHovered || isSelected || isPathNode
            ? isSettledDone
              ? 1.1
              : 1.58
            : node.isActive
              ? 1.35
              : isHop1
                ? 1.12
                : 1.0;
        const glowSize = sr * (3.6 + settings.glowIntensity * 2.55) * glowBoost;
        const sprite = this.getGlowSprite(nodeColor, theme.isLight, ownerDocument);
        if (sprite !== null) {
          if (!theme.isLight) {
            ctx.globalCompositeOperation = "lighter";
          }
          const glowOpacity = isSettledDone
            ? finalAlpha * 0.34
            : Math.min(1, finalAlpha * (0.42 + settings.glowIntensity * 0.36));
          ctx.globalAlpha = glowOpacity;
          ctx.drawImage(sprite, sx - glowSize * 0.5, sy - glowSize * 0.5, glowSize, glowSize);
          ctx.globalCompositeOperation = "source-over";
        }
      }

      if (settings.showHubRings && (node.kind === "hub" || node.isHub) && sr >= 4.5) {
        const ringR = sr + 5.5;
        const baseRot = (hashString(node.id) % 100) * 0.06;
        const rot = !reducedMotion && node.isActive ? timeSec * 0.45 + baseRot : baseRot;
        ctx.globalAlpha = isDimmedDone
          ? finalAlpha * 0.18
          : node.isActive
            ? finalAlpha * 0.48
            : finalAlpha * 0.28;
        ctx.strokeStyle = bodyColor;
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, rot, rot + Math.PI * 0.65);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, rot + Math.PI, rot + Math.PI * 1.65);
        ctx.stroke();
      }

      if ((node.isActive || isPathStart) && !reducedMotion) {
        const wave = (Math.sin(timeSec * 3.0 + (hashString(node.id) % 60) * 0.1) + 1) * 0.5;
        const ringR = sr + 4 + wave * 8.5;
        ctx.globalAlpha = finalAlpha * (0.76 - wave * 0.48);
        ctx.strokeStyle = isPathStart ? theme.pulseColor : nodeColor;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(sx, sy, ringR, 0, Math.PI * 2);
        ctx.stroke();
      }

      if (isHovered || isSelected) {
        ctx.globalAlpha = finalAlpha * 0.92;
        ctx.strokeStyle = isSelected ? theme.pulseColor : theme.accent;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 5, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.globalAlpha = bodyAlpha;
      const shape = settings.customNodeShapes ? node.shape : "orb";

      if (shape === "diamond") {
        const d = sr * 1.24;
        ctx.fillStyle = isDimmedDone ? bodyColor : mixColors(bodyColor, "#ffffff", 0.2);
        ctx.strokeStyle = rgba(isDimmedDone ? nodeColor : "#ffffff", isDimmedDone ? 0.45 : 0.72);
        ctx.lineWidth = node.kind === "workflow" ? 1.15 : 1;
        ctx.beginPath();
        ctx.moveTo(sx, sy - d);
        ctx.lineTo(sx + d, sy);
        ctx.lineTo(sx, sy + d);
        ctx.lineTo(sx - d, sy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        if (node.kind === "workflow" && sr > 2.6 && !isDimmedDone) {
          ctx.fillStyle = mixColors(bodyColor, "#ffffff", theme.isLight ? 0.25 : 0.74);
          ctx.beginPath();
          ctx.arc(sx, sy, sr * 0.36, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (shape === "hex") {
        const hr = sr * 1.18;
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        for (let k = 0; k < 6; k += 1) {
          const ang = (k / 6) * Math.PI * 2 - Math.PI / 6;
          const hx = sx + Math.cos(ang) * hr;
          const hy = sy + Math.sin(ang) * hr;
          if (k === 0) ctx.moveTo(hx, hy);
          else ctx.lineTo(hx, hy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = isDimmedDone
          ? mixColors(bodyColor, nodeColor, 0.4)
          : mixColors(bodyColor, "#ffffff", 0.5);
        ctx.lineWidth = 1.15;
        ctx.stroke();

        if (sr > 2.6 && !isDimmedDone) {
          ctx.fillStyle = mixColors(bodyColor, "#ffffff", theme.isLight ? 0.25 : 0.76);
          ctx.beginPath();
          ctx.arc(sx, sy, sr * 0.42, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (shape === "ring") {
        ctx.strokeStyle = bodyColor;
        ctx.lineWidth = Math.max(1.6, sr * 0.36);
        ctx.beginPath();
        ctx.arc(sx, sy, sr * 0.85, 0, Math.PI * 2);
        ctx.stroke();

        if (!isDimmedDone) {
          ctx.fillStyle = mixColors(bodyColor, "#ffffff", theme.isLight ? 0.25 : 0.68);
          ctx.beginPath();
          ctx.arc(sx, sy, Math.max(1.4, sr * 0.34), 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        ctx.fillStyle = bodyColor;
        ctx.beginPath();
        ctx.arc(sx, sy, sr, 0, Math.PI * 2);
        ctx.fill();

        if (sr > 2.6 && !isDimmedDone) {
          ctx.fillStyle = mixColors(bodyColor, "#ffffff", theme.isLight ? 0.25 : 0.7);
          ctx.beginPath();
          ctx.arc(sx, sy, sr * 0.44, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (node.pinned) {
        ctx.strokeStyle = rgba("#ffffff", 0.85);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(sx, sy, sr + 2.5, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (const r of this.ripples) {
        if (r.nodeId !== node.id) continue;
        const prog = (timeMs - r.startMs) / r.durationMs;
        if (prog < 0 || prog >= 1) continue;
        const ease = 1 - (1 - prog) ** 3;
        const waveR = sr + ease * 44;
        ctx.globalAlpha = (1 - prog) * 0.82 * depthAlpha;
        ctx.strokeStyle = r.color;
        ctx.lineWidth = 1.6 * (1 - prog * 0.5);
        ctx.beginPath();
        ctx.arc(sx, sy, waveR, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private drawLabels(
    ctx: CanvasRenderingContext2D,
    model: SubagentGraphModel,
    camera: SubagentGraphCameraState,
    settings: SubagentGraphSettings,
    theme: SubagentGraphThemePalette,
    width: number,
    height: number,
    is3d: boolean,
    focusNodeId: string | null,
    isHoverFocus: boolean,
    hop1Ids: ReadonlySet<string> | null,
    hop2Ids: ReadonlySet<string> | null,
    hoveredClusterId: string | null,
    pathNodeIds: ReadonlySet<string> | null,
    hasSearchQuery: boolean,
  ): void {
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "top";

    if (settings.showClusterLabels && settings.showClusterNebulae) {
      ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
      for (const c of model.clusters) {
        if (c.nodeIds.length < 2) continue;
        if (model.nodeMap.has(`cluster:${c.id}`)) continue;
        const proj = projectSubagentWorldPoint(
          c.cx,
          c.cy,
          c.cz,
          camera,
          width,
          height,
          is3d,
          settings.fov3d,
        );
        if (!proj.visible) continue;
        const screenR = c.radius * proj.scale;
        if (screenR < 34 && hoveredClusterId !== c.id) continue;

        const labelY = proj.sy - screenR * 0.86 - 14;
        const isHit = hoveredClusterId === c.id;
        ctx.globalAlpha = isHit ? 0.95 : focusNodeId !== null ? 0.22 : 0.65;
        ctx.fillStyle = c.color;
        ctx.fillText(`${c.label.toUpperCase()} · ${c.nodeIds.length}`, proj.sx, labelY);
      }
    }

    const candidates: LabelCandidate[] = [];
    for (const item of this.lastProjected) {
      if (!item.visible) continue;
      const { node, scale, depthAlpha } = item;

      const isHovered = focusNodeId === node.id;
      const isHop1 = hop1Ids?.has(node.id) ?? false;
      const isHop2 = hop2Ids?.has(node.id) ?? false;
      const isPathNode = pathNodeIds?.has(node.id) ?? false;
      const isClusterHit = hoveredClusterId !== null && node.clusterId === hoveredClusterId;

      const zoomMetric = is3d ? scale : camera.zoom;
      const fadeStart = settings.labelFadeZoom;
      let baseAlpha = 0;

      if (
        isHovered ||
        isHop1 ||
        node.kind === "hub" ||
        node.isActive ||
        isClusterHit ||
        isPathNode
      ) {
        baseAlpha = 1;
      } else if (isHop2) {
        baseAlpha = 0.6;
      } else if (zoomMetric >= fadeStart) {
        baseAlpha = Math.min(1, (zoomMetric - fadeStart) / 0.42 + 0.35);
      } else if (node.degree >= 3 && zoomMetric >= fadeStart * 0.55) {
        baseAlpha = 0.6;
      }

      if (pathNodeIds !== null && !isPathNode) {
        baseAlpha *= 0.18;
      } else if (focusNodeId !== null && !isHop1 && !isHop2) {
        baseAlpha *= isHoverFocus ? 0.22 : 0.64;
      } else if (focusNodeId !== null && isHop2) {
        baseAlpha *= isHoverFocus ? 0.72 : 0.88;
      }
      if (hasSearchQuery && !node.matchesQuery) {
        baseAlpha *= 0.16;
      }
      if (
        !node.isActive &&
        node.status === "done" &&
        node.kind !== "hub" &&
        !isHovered &&
        !isPathNode
      ) {
        baseAlpha *= 0.62;
      }

      const alpha = baseAlpha * depthAlpha;
      if (alpha <= 0.04) continue;

      const priority =
        (isHovered ? 1000 : 0) +
        (node.kind === "hub" ? 850 : 0) +
        (isPathNode ? 700 : 0) +
        (node.isActive ? 520 : 0) +
        (isHop1 ? 300 : 0) +
        (isClusterHit ? 200 : 0) +
        (node.kind === "cluster" || node.kind === "workflow" ? 130 : 0) +
        node.degree * 8;

      const fontSize = Math.round(
        Math.max(
          10,
          Math.min(
            13.5,
            (isHovered || isPathNode || node.kind === "hub" ? 12.5 : 11) *
              Math.max(0.65, scale) ** 0.18,
          ),
        ),
      );

      candidates.push({
        item,
        priority,
        alpha,
        fontSize,
        bold: isHovered || node.kind === "hub" || node.isActive || isPathNode,
      });
    }

    candidates.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.item.depth - b.item.depth;
    });
    const placedBoxes: PlacedLabelBox[] = [];

    for (const c of candidates) {
      const { node, sx, sy, sr, scale } = c.item;
      const labelText = node.label;
      const ly = sy + sr + 7;
      ctx.font = `${c.bold ? "600" : "400"} ${c.fontSize}px system-ui, -apple-system, sans-serif`;

      const showMicroStep =
        (node.kind === "agent" || node.kind === "workflow") &&
        (node.status === "running" || node.status === "failed") &&
        node.shortStepLabel.length > 0 &&
        scale >= 0.72 &&
        c.alpha >= 0.55;
      const totalLabelHeight = showMicroStep ? c.fontSize + 15 : c.fontSize + 4;

      if (settings.avoidLabelOverlap) {
        const textW = Math.min(190, ctx.measureText(labelText).width + 14);
        const x1 = sx - textW * 0.5;
        const x2 = sx + textW * 0.5;
        const y1 = ly - 3;
        const y2 = ly + totalLabelHeight + 2;

        if (c.priority < 990) {
          let overlaps = false;
          for (const box of placedBoxes) {
            if (x1 < box.x2 && x2 > box.x1 && y1 < box.y2 && y2 > box.y1) {
              overlaps = true;
              break;
            }
          }
          if (overlaps) continue;
        }
        placedBoxes.push({ x1, y1, x2, y2 });
      }

      ctx.globalAlpha = c.alpha;
      ctx.lineWidth = 3;
      ctx.strokeStyle = theme.isLight ? "rgba(255,255,255,0.88)" : "rgba(5,3,14,0.86)";
      ctx.strokeText(labelText, sx, ly);

      ctx.fillStyle = c.bold ? theme.labelColor : rgba(theme.labelColor, 0.9);
      ctx.fillText(labelText, sx, ly);

      if (showMicroStep) {
        ctx.font = "500 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        const stepText = node.shortStepLabel;
        const stepY = ly + c.fontSize + 2;
        ctx.globalAlpha = c.alpha * 0.82;
        ctx.strokeText(stepText, sx, stepY);
        ctx.fillStyle = node.status === "failed" ? theme.nodeFailed : node.color;
        ctx.fillText(stepText, sx, stepY);
      }
    }

    ctx.restore();
  }
}
