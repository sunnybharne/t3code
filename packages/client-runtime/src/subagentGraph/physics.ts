import { hashString, type SubagentGraphLayoutMode, type SubagentGraphSettings } from "./themes.ts";
import type {
  SubagentGraphCameraState,
  SubagentGraphModel,
  SubagentGraphNode,
  SubagentGraphProjectedPoint,
} from "./types.ts";

interface TargetVec {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

interface RingAngleEntry {
  readonly node: SubagentGraphNode;
  angle: number;
}

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TAU = Math.PI * 2;

function finiteOr(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function normalizeAngle(angle: number): number {
  const mod = angle % TAU;
  return mod < 0 ? mod + TAU : mod;
}

function compareByStartThenId(a: SubagentGraphNode, b: SubagentGraphNode): number {
  const aStart = finiteOr(a.startedAt, 0);
  const bStart = finiteOr(b.startedAt, 0);
  if (aStart !== bStart) return aStart - bStart;
  return a.id.localeCompare(b.id);
}

function spaceRingAngles(entries: RingAngleEntry[]): void {
  const count = entries.length;
  if (count <= 1) return;

  for (const entry of entries) {
    entry.angle = normalizeAngle(entry.angle);
  }
  entries.sort((a, b) => a.angle - b.angle || a.node.id.localeCompare(b.node.id));

  const minGap = Math.min(0.18, (TAU / count) * 0.88);

  let maxGap = -1;
  let maxGapIdx = count - 1;
  for (let i = 0; i < count; i += 1) {
    const curr = entries[i];
    const next = entries[(i + 1) % count];
    if (curr === undefined || next === undefined) continue;
    const gap = i === count - 1 ? next.angle + TAU - curr.angle : next.angle - curr.angle;
    if (gap > maxGap) {
      maxGap = gap;
      maxGapIdx = i;
    }
  }

  const startIdx = (maxGapIdx + 1) % count;
  const firstEntry = entries[startIdx];
  if (firstEntry === undefined) return;
  const origin = firstEntry.angle;

  const ordered: RingAngleEntry[] = [];
  const baseAngles: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const entry = entries[(startIdx + i) % count];
    if (entry === undefined) continue;
    ordered.push(entry);
    baseAngles.push(entry.angle < origin ? entry.angle + TAU : entry.angle);
  }

  const forward = baseAngles.slice();
  for (let i = 1; i < count; i += 1) {
    const prev = forward[i - 1];
    const curr = forward[i];
    if (prev !== undefined && curr !== undefined && curr - prev < minGap) {
      forward[i] = prev + minGap;
    }
  }

  const backward = baseAngles.slice();
  for (let i = count - 2; i >= 0; i -= 1) {
    const next = backward[i + 1];
    const curr = backward[i];
    if (next !== undefined && curr !== undefined && next - curr < minGap) {
      backward[i] = next - minGap;
    }
  }

  const resolved: number[] = [];
  for (let i = 0; i < count; i += 1) {
    resolved.push(((forward[i] ?? 0) + (backward[i] ?? 0)) * 0.5);
  }

  const firstResolved = resolved[0] ?? 0;
  const lastResolved = resolved[count - 1] ?? 0;
  if (lastResolved - firstResolved > TAU - minGap) {
    for (let i = 0; i < count; i += 1) {
      const entry = ordered[i];
      if (entry === undefined) continue;
      entry.angle = normalizeAngle(firstResolved + (i / count) * TAU);
    }
    return;
  }

  for (let i = 0; i < count; i += 1) {
    const entry = ordered[i];
    const angle = resolved[i];
    if (entry === undefined || angle === undefined) continue;
    entry.angle = normalizeAngle(angle);
  }
}

export function createDefaultSubagentCamera(): SubagentGraphCameraState {
  return {
    panX: 0,
    panY: 0,
    zoom: 1,
    yaw: 0.36,
    pitch: 0.24,
    distance: 540,
    targetX: 0,
    targetY: 0,
    targetZ: 0,
  };
}

export function disperseSubagentNodesZ(nodes: readonly SubagentGraphNode[]): void {
  for (const node of nodes) {
    if (node.pinned) continue;
    if (!Number.isFinite(node.z)) node.z = 0;
    if (!Number.isFinite(node.vz)) node.vz = 0;
    if (node.kind === "hub") {
      node.z *= 0.25;
      continue;
    }
    if (Math.abs(node.z) < 0.05) {
      const h = hashString(node.id);
      const clusterShift = node.clusterId !== null ? (hashString(node.clusterId) % 160) - 80 : 0;
      node.z = clusterShift + ((h % 180) - 90) * 0.85;
      node.vz += (((h >>> 4) % 40) - 20) * 0.1;
    }
  }
}

function computeStructuredTargets(
  nodes: readonly SubagentGraphNode[],
  layout: SubagentGraphLayoutMode,
  is3d: boolean,
): Map<string, TargetVec> | null {
  if (nodes.length === 0) return null;

  const targets = new Map<string, TargetVec>();

  if (layout === "helix") {
    const mainNode = nodes.find((node) => node.kind === "hub");
    const others = nodes.filter((node) => node.kind !== "hub").sort(compareByStartThenId);

    if (mainNode !== undefined) {
      targets.set(mainNode.id, {
        x: 0,
        y: is3d ? -Math.min(220, 90 + others.length * 14) : 0,
        z: 0,
      });
    }
    const count = Math.max(1, others.length);
    const helixR = Math.min(155, Math.max(84, 68 + count * 4));
    const spanLen = Math.min(460, Math.max(220, count * 34));

    others.forEach((node, idx) => {
      const t = count > 1 ? idx / (count - 1) - 0.5 : 0;
      const strand = idx % 2 === 0 ? 0 : Math.PI;
      const angle = t * Math.PI * 3.8 + strand;
      if (is3d) {
        targets.set(node.id, {
          x: Math.cos(angle) * helixR,
          y: t * spanLen,
          z: Math.sin(angle) * helixR,
        });
      } else {
        targets.set(node.id, {
          x: t * spanLen,
          y: Math.sin(angle) * helixR * 0.72,
          z: 0,
        });
      }
    });
    return targets;
  }

  if (layout === "sphere") {
    const mainNode = nodes.find((node) => node.kind === "hub");
    const others = nodes
      .filter((node) => node.kind !== "hub")
      .sort((a, b) => {
        const ca = a.clusterId ?? "~~~";
        const cb = b.clusterId ?? "~~~";
        if (ca !== cb) return ca.localeCompare(cb);
        const degDiff = finiteOr(b.degree, 0) - finiteOr(a.degree, 0);
        return degDiff !== 0 ? degDiff : a.id.localeCompare(b.id);
      });

    if (mainNode !== undefined) {
      targets.set(mainNode.id, { x: 0, y: 0, z: 0 });
    }

    const count = Math.max(1, others.length);
    const sphereR = Math.max(145, Math.min(275, 115 + Math.sqrt(count) * 28));

    others.forEach((node, idx) => {
      const theta = GOLDEN_ANGLE * idx;
      const shellScale = node.kind === "cluster" ? 0.56 : 1;
      if (is3d) {
        const yNorm = 1 - (2 * (idx + 0.5)) / count;
        const rRing = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
        targets.set(node.id, {
          x: Math.cos(theta) * rRing * sphereR * shellScale,
          y: yNorm * sphereR * shellScale,
          z: Math.sin(theta) * rRing * sphereR * shellScale,
        });
      } else {
        const r = sphereR * 0.9 * shellScale * Math.sqrt((idx + 0.5) / count);
        targets.set(node.id, {
          x: Math.cos(theta) * r,
          y: Math.sin(theta) * r,
          z: 0,
        });
      }
    });
    return targets;
  }

  if (layout === "solar") {
    const mainNode = nodes.find((node) => node.kind === "hub");
    if (mainNode !== undefined) {
      targets.set(mainNode.id, { x: 0, y: 0, z: 0 });
    }

    const groups = new Map<string, SubagentGraphNode[]>();
    for (const node of nodes) {
      if (node.kind === "hub") continue;
      const key = node.clusterId ?? `solo:${node.id}`;
      let arr = groups.get(key);
      if (arr === undefined) {
        arr = [];
        groups.set(key, arr);
      }
      arr.push(node);
    }

    const entries = Array.from(groups.entries()).sort(
      (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
    );
    const numSystems = Math.max(1, entries.length);

    entries.forEach(([key, members], sysIdx) => {
      members.sort((a, b) => {
        const aRank = a.kind === "cluster" ? 0 : a.kind === "workflow" ? 1 : 2;
        const bRank = b.kind === "cluster" ? 0 : b.kind === "workflow" ? 1 : 2;
        if (aRank !== bRank) return aRank - bRank;
        const degDiff = finiteOr(b.degree, 0) - finiteOr(a.degree, 0);
        return degDiff !== 0 ? degDiff : compareByStartThenId(a, b);
      });

      const planetAngle = (sysIdx / numSystems) * TAU - Math.PI * 0.35;
      const planetOrbitR = numSystems === 1 ? 128 : 132 + (sysIdx % 3) * 44;
      const tilt = ((hashString(key) % 100) / 100 - 0.5) * 0.52;
      const px = Math.cos(planetAngle) * planetOrbitR;
      const py = Math.sin(planetAngle) * planetOrbitR;
      const pz = is3d ? Math.sin(planetAngle * 1.5) * 58 : 0;

      const primary = members[0];
      if (primary !== undefined) {
        targets.set(primary.id, { x: px, y: py, z: pz });
      }

      const cosT = Math.cos(tilt);
      const sinT = Math.sin(tilt);
      for (let mIdx = 1; mIdx < members.length; mIdx += 1) {
        const moon = members[mIdx];
        if (moon === undefined) continue;
        const moonCount = members.length - 1;
        const moonAngle = (mIdx / Math.max(1, moonCount)) * TAU + planetAngle;
        const moonR = 58 + Math.floor((mIdx - 1) / 5) * 28;
        const mx = Math.cos(moonAngle) * moonR;
        const my = Math.sin(moonAngle) * moonR;
        targets.set(moon.id, {
          x: px + mx,
          y: py + (is3d ? my * cosT : my),
          z: pz + (is3d ? my * sinT : 0),
        });
      }
    });
    return targets;
  }

  if (layout === "orbital") {
    const mainNode = nodes.find((node) => node.kind === "hub");
    if (mainNode !== undefined) {
      targets.set(mainNode.id, { x: 0, y: 0, z: 0 });
    }

    const clusterHubs = nodes.filter((node) => node.kind === "cluster");
    clusterHubs.forEach((node, idx) => {
      const angle = (idx / Math.max(1, clusterHubs.length)) * TAU - Math.PI * 0.5;
      targets.set(node.id, {
        x: Math.cos(angle) * 96,
        y: Math.sin(angle) * 96,
        z: is3d ? -22 : 0,
      });
    });

    const itemIdToNodeId = new Map<string, string>();
    const topLevel: SubagentGraphNode[] = [];
    const nestedByDepth = new Map<number, SubagentGraphNode[]>();

    for (const node of nodes) {
      itemIdToNodeId.set(node.id, node.id);
      if (node.item !== null) {
        itemIdToNodeId.set(node.item.id, node.id);
      }
      if (node.kind !== "agent" && node.kind !== "workflow") continue;

      const depth = Math.max(0, Math.round(finiteOr(node.item?.depth, 0)));
      if (depth === 0) {
        topLevel.push(node);
      } else {
        const list = nestedByDepth.get(depth);
        if (list === undefined) {
          nestedByDepth.set(depth, [node]);
        } else {
          list.push(node);
        }
      }
    }

    topLevel.sort((a, b) => {
      const waveDiff = finiteOr(a.waveIndex, 1) - finiteOr(b.waveIndex, 1);
      return waveDiff !== 0 ? waveDiff : compareByStartThenId(a, b);
    });

    const rings = new Map<number, SubagentGraphNode[]>();
    for (const node of topLevel) {
      const ringIdx = Math.min(3, Math.max(1, Math.round(finiteOr(node.waveIndex, 1))));
      const list = rings.get(ringIdx);
      if (list === undefined) {
        rings.set(ringIdx, [node]);
      } else {
        list.push(node);
      }
    }

    const placedAngles = new Map<string, number>();
    let maxTopRadius = 168;
    let maxTopRingIdx = 1;

    for (const [ringIdx, ringNodes] of rings.entries()) {
      const radius = ringIdx === 1 ? 168 : ringIdx === 2 ? 238 : 302;
      if (radius > maxTopRadius) maxTopRadius = radius;
      if (ringIdx > maxTopRingIdx) maxTopRingIdx = ringIdx;
      const zLayer = is3d ? (ringIdx - 1.5) * 44 : 0;
      ringNodes.forEach((node, idx) => {
        const angle = (idx / Math.max(1, ringNodes.length)) * TAU - Math.PI * 0.5 + ringIdx * 0.35;
        placedAngles.set(node.id, angle);
        targets.set(node.id, {
          x: Math.cos(angle) * radius,
          y: Math.sin(angle) * radius,
          z: zLayer,
        });
      });
    }

    const depths = Array.from(nestedByDepth.keys()).sort((a, b) => a - b);
    for (const depth of depths) {
      const depthNodes = nestedByDepth.get(depth);
      if (depthNodes === undefined || depthNodes.length === 0) continue;

      const byParent = new Map<string, SubagentGraphNode[]>();
      const orphans: SubagentGraphNode[] = [];

      for (const node of depthNodes) {
        const parentItemId = node.item?.parentId ?? null;
        const parentNodeId =
          parentItemId !== null ? (itemIdToNodeId.get(parentItemId) ?? null) : null;
        if (parentNodeId !== null && placedAngles.has(parentNodeId)) {
          const siblings = byParent.get(parentNodeId);
          if (siblings === undefined) {
            byParent.set(parentNodeId, [node]);
          } else {
            siblings.push(node);
          }
        } else {
          orphans.push(node);
        }
      }

      const ringEntries: RingAngleEntry[] = [];
      const siblingStep = Math.min(0.24, (Math.PI * 1.6) / Math.max(1, depthNodes.length));

      for (const [parentNodeId, siblings] of byParent.entries()) {
        const parentAngle = placedAngles.get(parentNodeId);
        if (parentAngle === undefined) continue;
        siblings.sort(compareByStartThenId);
        const centerOffset = (siblings.length - 1) * 0.5;
        siblings.forEach((node, idx) => {
          ringEntries.push({
            node,
            angle: parentAngle + (idx - centerOffset) * siblingStep,
          });
        });
      }

      orphans.sort(compareByStartThenId);
      orphans.forEach((node, idx) => {
        ringEntries.push({
          node,
          angle: (idx / Math.max(1, orphans.length)) * TAU - Math.PI * 0.5 + depth * 0.25,
        });
      });

      spaceRingAngles(ringEntries);

      const companionRadius = maxTopRadius + 64 + (depth - 1) * 58;
      const zLayer = is3d ? (maxTopRingIdx - 1.5) * 44 + depth * 36 : 0;
      for (const entry of ringEntries) {
        placedAngles.set(entry.node.id, entry.angle);
        targets.set(entry.node.id, {
          x: Math.cos(entry.angle) * companionRadius,
          y: Math.sin(entry.angle) * companionRadius,
          z: zLayer,
        });
      }
    }

    return targets;
  }

  return null;
}

export function stepSubagentPhysics(
  model: SubagentGraphModel,
  settings: SubagentGraphSettings,
  is3d: boolean,
  draggedNodeId: string | null,
  cooling = 1,
): number {
  const { nodes, edges, clusters } = model;
  const n = nodes.length;
  if (n === 0) return 0;

  for (const node of nodes) {
    if (!Number.isFinite(node.x)) node.x = 0;
    if (!Number.isFinite(node.y)) node.y = 0;
    if (!Number.isFinite(node.z)) node.z = 0;
    if (!Number.isFinite(node.vx)) node.vx = 0;
    if (!Number.isFinite(node.vy)) node.vy = 0;
    if (!Number.isFinite(node.vz)) node.vz = 0;
  }

  const safeCooling = Math.max(0, finiteOr(cooling, 1));
  const repulsion = Math.max(0, finiteOr(settings.repulsionForce, 1)) * 14500;
  const linkDist = Math.max(20, finiteOr(settings.linkDistance, 195));
  const gravity = Math.max(0, finiteOr(settings.centerGravity, 0.028));
  const damping = Math.max(0, Math.min(0.995, finiteOr(settings.physicsDamping, 0.84)));
  const clusterStrength = Math.max(0, finiteOr(settings.clusterStrength, 0.24));
  const maxStep = 26;
  const layout = settings.layoutMode;

  const structuredTargets = computeStructuredTargets(nodes, layout, is3d);
  const isStructured = structuredTargets !== null;

  const repulsionScale = isStructured ? 0.14 : 1;
  const cutoffSq = isStructured ? 320 * 320 : 1400 * 1400;

  for (let i = 0; i < n; i += 1) {
    const a = nodes[i];
    if (a === undefined) continue;

    for (let j = i + 1; j < n; j += 1) {
      const b = nodes[j];
      if (b === undefined) continue;

      let dx = b.x - a.x;
      let dy = b.y - a.y;
      let dz = is3d ? b.z - a.z : 0;
      let distSq = dx * dx + dy * dy + dz * dz;
      if (distSq > cutoffSq) continue;

      if (distSq < 1) {
        const h = hashString(`${a.id}:${b.id}`);
        dx = ((h % 100) / 50 - 1) * 2.5;
        dy = (((h >>> 6) % 100) / 50 - 1) * 2.5;
        dz = is3d ? (((h >>> 12) % 100) / 50 - 1) * 2.5 : 0;
        if (dx === 0 && dy === 0 && dz === 0) dx = 1;
        distSq = dx * dx + dy * dy + dz * dz + 1;
      }

      const minSep = Math.max(1, finiteOr(a.radius, 8)) + Math.max(1, finiteOr(b.radius, 8)) + 36;
      const effDistSq = Math.max(distSq, minSep * minSep * 0.45);
      const dist = Math.sqrt(effDistSq);
      const degSum = Math.max(0, finiteOr(a.degree, 0)) + Math.max(0, finiteOr(b.degree, 0));
      const degreeBoost = 1 + Math.min(1.4, degSum * 0.05);
      const force = ((repulsion * repulsionScale * degreeBoost) / effDistSq) * safeCooling;

      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = is3d ? (dz / dist) * force : 0;

      if (!a.pinned && a.id !== draggedNodeId) {
        a.vx -= fx;
        a.vy -= fy;
        a.vz -= fz;
      }
      if (!b.pinned && b.id !== draggedNodeId) {
        b.vx += fx;
        b.vy += fy;
        b.vz += fz;
      }
    }
  }

  if (!isStructured) {
    for (const edge of edges) {
      if (edge.kind === "wave") continue;
      const src = edge.source;
      const dst = edge.target;
      const dx = finiteOr(dst.x, 0) - finiteOr(src.x, 0);
      const dy = finiteOr(dst.y, 0) - finiteOr(src.y, 0);
      const dz = is3d ? finiteOr(dst.z, 0) - finiteOr(src.z, 0) : 0;
      const dist = Math.hypot(dx, dy, dz) || 1;
      if (!Number.isFinite(dist)) continue;

      const degSum = Math.max(0, finiteOr(src.degree, 0)) + Math.max(0, finiteOr(dst.degree, 0));
      const targetLen =
        edge.kind === "workflow"
          ? linkDist * 0.72
          : edge.kind === "cluster"
            ? linkDist * 0.78
            : linkDist * (1 + Math.min(0.45, degSum * 0.025));

      const stiffness =
        edge.kind === "workflow"
          ? 0.052
          : layout === "galaxy"
            ? 0.032
            : edge.kind === "cluster"
              ? 0.048
              : 0.054;
      const force = (dist - targetLen) * stiffness * safeCooling;
      if (!Number.isFinite(force)) continue;

      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = is3d ? (dz / dist) * force : 0;

      if (!src.pinned && src.id !== draggedNodeId) {
        src.vx += fx;
        src.vy += fy;
        src.vz += fz;
      }
      if (!dst.pinned && dst.id !== draggedNodeId) {
        dst.vx -= fx;
        dst.vy -= fy;
        dst.vz -= fz;
      }
    }
  }

  if (clusters.length > 0) {
    const clusterMap = new Map<string, (typeof clusters)[number]>();
    const galaxyAnchors = new Map<string, TargetVec>();
    const totalClusters = clusters.length;

    clusters.forEach((c, idx) => {
      c.cx = 0;
      c.cy = 0;
      c.cz = 0;
      clusterMap.set(c.id, c);

      if (layout === "galaxy") {
        const angle = (idx / Math.max(1, totalClusters)) * TAU - Math.PI * 0.5;
        const galaxyR = Math.max(145, Math.min(285, 118 + totalClusters * 26));
        galaxyAnchors.set(c.id, {
          x: Math.cos(angle) * galaxyR,
          y: Math.sin(angle) * galaxyR,
          z: is3d ? Math.sin(angle * 2) * 68 : 0,
        });
      }
    });

    const counts = new Map<string, number>();
    for (const node of nodes) {
      if (node.kind === "hub" || node.clusterId === null) continue;
      const c = clusterMap.get(node.clusterId);
      if (c === undefined) continue;
      c.cx += node.x;
      c.cy += node.y;
      c.cz += node.z;
      counts.set(c.id, (counts.get(c.id) ?? 0) + 1);
    }

    for (const c of clusters) {
      const count = counts.get(c.id) ?? 1;
      c.cx /= count;
      c.cy /= count;
      c.cz /= count;
    }

    if (layout === "galaxy") {
      const kGalaxy = 0.048 * safeCooling;
      for (const node of nodes) {
        if (node.pinned || node.id === draggedNodeId || node.kind === "hub") continue;
        const anchor = node.clusterId !== null ? galaxyAnchors.get(node.clusterId) : undefined;
        if (anchor !== undefined) {
          node.vx += (anchor.x - node.x) * kGalaxy;
          node.vy += (anchor.y - node.y) * kGalaxy;
          if (is3d) node.vz += (anchor.z - node.z) * kGalaxy;
        }
      }
    } else if (!isStructured && clusterStrength > 0) {
      const kCluster = clusterStrength * 0.028 * safeCooling;
      for (const node of nodes) {
        if (
          (node.kind !== "agent" && node.kind !== "workflow") ||
          node.clusterId === null ||
          node.pinned ||
          node.id === draggedNodeId
        ) {
          continue;
        }
        const c = clusterMap.get(node.clusterId);
        if (c === undefined || (counts.get(c.id) ?? 0) < 2) continue;
        node.vx += (c.cx - node.x) * kCluster;
        node.vy += (c.cy - node.y) * kCluster;
        if (is3d) node.vz += (c.cz - node.z) * kCluster;
      }
    }

    for (const c of clusters) {
      c.radius = 40;
    }
    for (const node of nodes) {
      if (node.kind === "hub" || node.clusterId === null) continue;
      const c = clusterMap.get(node.clusterId);
      if (c === undefined) continue;
      const nodeRadius = Math.max(1, finiteOr(node.radius, 8));
      const d =
        Math.hypot(node.x - c.cx, node.y - c.cy, is3d ? node.z - c.cz : 0) + nodeRadius + 30;
      if (Number.isFinite(d) && d > c.radius) c.radius = d;
    }
  }

  let kinetic = 0;
  for (const node of nodes) {
    if (node.pinned || node.id === draggedNodeId) {
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
      continue;
    }

    const target = structuredTargets?.get(node.id);
    if (target !== undefined) {
      const kSteer = 0.095 * safeCooling;
      node.vx += (target.x - node.x) * kSteer;
      node.vy += (target.y - node.y) * kSteer;
      if (is3d) node.vz += (target.z - node.z) * kSteer;
    } else {
      const grav = node.kind === "hub" ? gravity * 0.48 : gravity * 0.075;
      node.vx -= node.x * grav * safeCooling;
      node.vy -= node.y * grav * safeCooling;
      if (is3d) node.vz -= node.z * grav * safeCooling;
    }

    if (!is3d) {
      node.z *= 0.84;
      node.vz = 0;
    }

    node.vx *= damping;
    node.vy *= damping;
    node.vz *= damping;

    if (!Number.isFinite(node.vx)) node.vx = 0;
    if (!Number.isFinite(node.vy)) node.vy = 0;
    if (!Number.isFinite(node.vz)) node.vz = 0;

    const speed = Math.hypot(node.vx, node.vy, node.vz);
    if (!Number.isFinite(speed)) {
      node.vx = 0;
      node.vy = 0;
      node.vz = 0;
    } else if (speed > maxStep) {
      const ratio = maxStep / speed;
      node.vx *= ratio;
      node.vy *= ratio;
      node.vz *= ratio;
    }

    node.x += node.vx;
    node.y += node.vy;
    if (is3d) node.z += node.vz;

    if (!Number.isFinite(node.x)) node.x = 0;
    if (!Number.isFinite(node.y)) node.y = 0;
    if (!Number.isFinite(node.z)) node.z = 0;

    kinetic += node.vx * node.vx + node.vy * node.vy + node.vz * node.vz;
  }

  const meanKinetic = kinetic / n;
  return Number.isFinite(meanKinetic) ? meanKinetic : 0;
}

export function computeFitSubagentCamera(
  nodes: readonly SubagentGraphNode[],
  width: number,
  height: number,
  is3d: boolean,
  fov: number,
  currentCamera: SubagentGraphCameraState,
  insetLeft = 0,
  insetRight = 0,
): SubagentGraphCameraState {
  const defaults = createDefaultSubagentCamera();
  const baseCamera: SubagentGraphCameraState = {
    panX: finiteOr(currentCamera.panX, defaults.panX),
    panY: finiteOr(currentCamera.panY, defaults.panY),
    zoom: Math.max(0.05, finiteOr(currentCamera.zoom, defaults.zoom)),
    yaw: finiteOr(currentCamera.yaw, defaults.yaw),
    pitch: finiteOr(currentCamera.pitch, defaults.pitch),
    distance: Math.max(35, finiteOr(currentCamera.distance, defaults.distance)),
    targetX: finiteOr(currentCamera.targetX, defaults.targetX),
    targetY: finiteOr(currentCamera.targetY, defaults.targetY),
    targetZ: finiteOr(currentCamera.targetZ, defaults.targetZ),
  };

  const safeW = Math.max(220, finiteOr(width, 220));
  const safeH = Math.max(200, finiteOr(height, 200));
  const safeInsetLeft = Math.max(0, finiteOr(insetLeft, 0));
  const safeInsetRight = Math.max(0, finiteOr(insetRight, 0));
  const usableW = Math.max(180, safeW - safeInsetLeft - safeInsetRight);
  const usableH = Math.max(160, safeH - 76);

  if (nodes.length === 0) {
    return {
      ...baseCamera,
      panX: 0,
      panY: 0,
      zoom: 1,
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      distance: 520,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const node of nodes) {
    const x = finiteOr(node.x, 0);
    const y = finiteOr(node.y, 0);
    const z = finiteOr(node.z, 0);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const cx = finiteOr((minX + maxX) * 0.5, 0);
  const cy = finiteOr((minY + maxY) * 0.5, 0);
  const cz = finiteOr((minZ + maxZ) * 0.5, 0);

  const spanX = Math.max(140, finiteOr(maxX - minX + 76, 140));
  const spanY = Math.max(140, finiteOr(maxY - minY + 76, 140));
  const spanZ = Math.max(120, finiteOr(maxZ - minZ + 70, 120));

  const panelBiasPx = (safeInsetLeft - safeInsetRight) * 0.42;

  if (!is3d) {
    const zoom = Math.max(0.35, Math.min(1.85, Math.min(usableW / spanX, usableH / spanY) * 0.9));
    return {
      ...baseCamera,
      panX: cx - panelBiasPx / zoom,
      panY: cy,
      zoom,
    };
  }

  const safeFov = Math.max(1, finiteOr(fov, 740));
  const boundRadius = Math.max(150, Math.hypot(spanX * 0.5, spanY * 0.5, spanZ * 0.42));
  const minDim = Math.max(200, Math.min(usableW, usableH));
  const distance = Math.max(240, Math.min(1400, (boundRadius * safeFov) / (minDim * 0.62)));

  return {
    ...baseCamera,
    targetX: cx - (panelBiasPx * distance) / Math.max(200, safeFov),
    targetY: cy,
    targetZ: cz,
    distance,
  };
}

export function projectSubagentWorldPoint(
  x: number,
  y: number,
  z: number,
  camera: SubagentGraphCameraState,
  width: number,
  height: number,
  is3d: boolean,
  fov: number,
): SubagentGraphProjectedPoint {
  const safeX = finiteOr(x, 0);
  const safeY = finiteOr(y, 0);
  const safeZ = finiteOr(z, 0);
  const safeW = finiteOr(width, 0);
  const safeH = finiteOr(height, 0);

  if (!is3d) {
    const zoom = Math.max(0.001, finiteOr(camera.zoom, 1));
    const panX = finiteOr(camera.panX, 0);
    const panY = finiteOr(camera.panY, 0);
    const sx = safeW * 0.5 + (safeX - panX) * zoom;
    const sy = safeH * 0.5 + (safeY - panY) * zoom;
    return {
      sx,
      sy,
      scale: zoom,
      depth: 0,
      visible: sx > -200 && sx < safeW + 200 && sy > -200 && sy < safeH + 200,
    };
  }

  const dx = safeX - finiteOr(camera.targetX, 0);
  const dy = safeY - finiteOr(camera.targetY, 0);
  const dz = safeZ - finiteOr(camera.targetZ, 0);

  const yaw = finiteOr(camera.yaw, 0);
  const pitch = finiteOr(camera.pitch, 0);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const rx = dx * cosY - dz * sinY;
  const rz1 = dx * sinY + dz * cosY;

  const ry = dy * cosP - rz1 * sinP;
  const rz = dy * sinP + rz1 * cosP;

  const depth = finiteOr(camera.distance, 540) + rz;
  if (depth <= 35) {
    return { sx: 0, sy: 0, scale: 0, depth, visible: false };
  }

  const safeFov = Math.max(1, finiteOr(fov, 740));
  const scale = safeFov / depth;
  const sx = safeW * 0.5 + rx * scale;
  const sy = safeH * 0.5 + ry * scale;

  return {
    sx,
    sy,
    scale,
    depth,
    visible: sx > -240 && sx < safeW + 240 && sy > -240 && sy < safeH + 240,
  };
}

export function screenToWorld2D(
  sx: number,
  sy: number,
  camera: SubagentGraphCameraState,
  width: number,
  height: number,
): { readonly x: number; readonly y: number } {
  const zoom = Math.max(0.001, finiteOr(camera.zoom, 1));
  const panX = finiteOr(camera.panX, 0);
  const panY = finiteOr(camera.panY, 0);
  const safeW = finiteOr(width, 0);
  const safeH = finiteOr(height, 0);
  return {
    x: panX + (finiteOr(sx, 0) - safeW * 0.5) / zoom,
    y: panY + (finiteOr(sy, 0) - safeH * 0.5) / zoom,
  };
}

export function screenDeltaToWorld3D(
  dxScreen: number,
  dyScreen: number,
  nodeDepth: number,
  camera: SubagentGraphCameraState,
  fov: number,
): { readonly dx: number; readonly dy: number; readonly dz: number } {
  const safeFov = Math.max(1, finiteOr(fov, 740));
  const safeDepth = Math.max(35, finiteOr(nodeDepth, 35));
  const scale = safeDepth / safeFov;
  const vx = finiteOr(dxScreen, 0) * scale;
  const vy = finiteOr(dyScreen, 0) * scale;

  const yaw = finiteOr(camera.yaw, 0);
  const pitch = finiteOr(camera.pitch, 0);
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  const cosP = Math.cos(pitch);
  const sinP = Math.sin(pitch);

  const py = vy * cosP;
  const pz1 = -vy * sinP;
  const wx = vx * cosY + pz1 * sinY;
  const wz = -vx * sinY + pz1 * cosY;
  return { dx: wx, dy: py, dz: wz };
}
