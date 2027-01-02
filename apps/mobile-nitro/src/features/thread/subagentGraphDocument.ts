export type NitroSubagentGraphNodeStatus = "running" | "done" | "failed" | "stopped";

export type NitroSubagentGraphNodeKind = "hub" | "agent" | "workflow";

export interface NitroSubagentGraphSnapshotNode {
  readonly id: string;
  readonly parentId?: string | null;
  readonly label: string;
  readonly status: NitroSubagentGraphNodeStatus;
  readonly kind: NitroSubagentGraphNodeKind;
  readonly stepLabel?: string | null;
  readonly modelLabel?: string | null;
  readonly previewText?: string | null;
  readonly canOpen: boolean;
  readonly canStop: boolean;
  readonly waveIndex: number;
  readonly color: string;
}

export interface NitroSubagentGraphSnapshotEdge {
  readonly sourceId: string;
  readonly targetId: string;
  readonly isRunning: boolean;
  readonly kind: string;
}

export interface NitroSubagentGraphSummary {
  readonly total: number;
  readonly running: number;
  readonly done: number;
  readonly failed: number;
}

export interface NitroSubagentGraphLabels {
  readonly open: string;
  readonly stop: string;
  readonly fit: string;
  readonly layout: string;
  readonly nodesCount: string;
  readonly empty: string;
}

export interface NitroSubagentGraphSnapshot {
  readonly themeMode: "light" | "dark";
  readonly nodes: readonly NitroSubagentGraphSnapshotNode[];
  readonly edges: readonly NitroSubagentGraphSnapshotEdge[];
  readonly summary: NitroSubagentGraphSummary;
  readonly labels: NitroSubagentGraphLabels;
}

export type NitroSubagentGraphOutboundMessage =
  | { readonly type: "open"; readonly nodeId: string }
  | { readonly type: "stop"; readonly nodeId: string }
  | { readonly type: "ready" };

export function parseSubagentGraphMessage(data: string): NitroSubagentGraphOutboundMessage | null {
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed !== "object" || parsed === null || !("type" in parsed)) return null;
    if (parsed.type === "ready") return { type: "ready" };
    if (
      (parsed.type === "open" || parsed.type === "stop") &&
      "nodeId" in parsed &&
      typeof parsed.nodeId === "string" &&
      parsed.nodeId.length > 0
    ) {
      return { type: parsed.type, nodeId: parsed.nodeId };
    }
  } catch {}
  return null;
}

const SUBAGENT_GRAPH_STYLES = `
:root {
  --bg: #050814;
  --surface: rgba(11, 16, 32, 0.78);
  --surface-strong: rgba(13, 19, 38, 0.9);
  --border: rgba(148, 163, 184, 0.22);
  --border-strong: rgba(148, 163, 184, 0.34);
  --text: #f1f5f9;
  --text-muted: #94a3b8;
  --seg-active: rgba(56, 189, 248, 0.22);
  --seg-active-text: #e0f2fe;
  --btn-hover: rgba(148, 163, 184, 0.16);
  --open-bg: rgba(56, 189, 248, 0.18);
  --open-border: rgba(56, 189, 248, 0.42);
  --open-text: #bae6fd;
  --stop-bg: rgba(244, 63, 94, 0.18);
  --stop-border: rgba(251, 113, 133, 0.42);
  --stop-text: #fecdd3;
  --chip-bg: rgba(148, 163, 184, 0.14);
  --shadow: 0 10px 28px rgba(2, 6, 23, 0.52);
}
:root[data-theme="light"] {
  --bg: #edf2fa;
  --surface: rgba(255, 255, 255, 0.82);
  --surface-strong: rgba(255, 255, 255, 0.94);
  --border: rgba(15, 23, 42, 0.12);
  --border-strong: rgba(15, 23, 42, 0.2);
  --text: #0f172a;
  --text-muted: #475569;
  --seg-active: rgba(2, 132, 199, 0.14);
  --seg-active-text: #0369a1;
  --btn-hover: rgba(15, 23, 42, 0.08);
  --open-bg: rgba(2, 132, 199, 0.12);
  --open-border: rgba(2, 132, 199, 0.34);
  --open-text: #0369a1;
  --stop-bg: rgba(225, 29, 72, 0.1);
  --stop-border: rgba(225, 29, 72, 0.32);
  --stop-text: #be123c;
  --chip-bg: rgba(15, 23, 42, 0.06);
  --shadow: 0 10px 28px rgba(15, 23, 42, 0.12);
}
* {
  box-sizing: border-box;
  -webkit-tap-highlight-color: transparent;
}
html, body {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--bg);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}
#stage {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  touch-action: none;
}
.hud-top-left {
  position: fixed;
  top: max(10px, env(safe-area-inset-top));
  left: 10px;
  z-index: 10;
  pointer-events: none;
  display: flex;
  align-items: center;
  gap: 6px;
}
.count-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--border);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  box-shadow: var(--shadow);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.01em;
  color: var(--text);
  opacity: 0;
  transition: opacity 180ms ease;
}
.count-pill.visible {
  opacity: 1;
}
.count-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}
.hud-top-right {
  position: fixed;
  top: max(10px, env(safe-area-inset-top));
  right: 10px;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: 6px;
}
.pill-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--border);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: var(--shadow);
}
.pill-btn {
  appearance: none;
  border: 0;
  margin: 0;
  background: transparent;
  color: var(--text-muted);
  height: 26px;
  padding: 0 9px;
  border-radius: 999px;
  font: 600 11px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
  letter-spacing: 0.02em;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  cursor: pointer;
  white-space: nowrap;
  transition: background 140ms ease, color 140ms ease, transform 100ms ease;
}
.pill-btn:active {
  transform: scale(0.95);
}
.pill-btn svg {
  display: block;
  flex-shrink: 0;
}
.pill-btn span:empty {
  display: none;
}
#layout-icon {
  display: inline-flex;
  align-items: center;
}
.pill-btn.active {
  background: var(--seg-active);
  color: var(--seg-active-text);
}
.pill-btn.action {
  color: var(--text);
}
.pill-btn.action:hover {
  background: var(--btn-hover);
}
.pill-divider {
  width: 1px;
  height: 14px;
  background: var(--border);
  margin: 0 2px;
}
.layout-dots {
  display: inline-flex;
  align-items: center;
  gap: 2.5px;
}
.layout-dot {
  width: 3.5px;
  height: 3.5px;
  border-radius: 50%;
  background: var(--text-muted);
  opacity: 0.35;
  transition: opacity 140ms ease, transform 140ms ease, background 140ms ease;
}
.layout-dot.on {
  opacity: 1;
  background: var(--seg-active-text);
  transform: scale(1.18);
}
.empty-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  z-index: 5;
  padding: 24px;
  opacity: 0;
  transition: opacity 200ms ease;
}
.empty-overlay.visible {
  opacity: 1;
}
.empty-card {
  padding: 10px 16px;
  border-radius: 999px;
  background: var(--surface);
  border: 1px solid var(--border);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  color: var(--text-muted);
  font-size: 13px;
  font-weight: 500;
  text-align: center;
}
.inspector {
  position: fixed;
  left: 10px;
  right: 10px;
  bottom: max(10px, env(safe-area-inset-bottom));
  margin: 0 auto;
  max-width: 460px;
  z-index: 12;
  border-radius: 16px;
  background: var(--surface-strong);
  border: 1px solid var(--border-strong);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  box-shadow: var(--shadow);
  padding: 11px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  opacity: 0;
  transform: translateY(16px) scale(0.98);
  pointer-events: none;
  transition: opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.inspector.visible {
  opacity: 1;
  transform: translateY(0) scale(1);
  pointer-events: auto;
}
.insp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.insp-dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}
.insp-title {
  flex: 1;
  min-width: 0;
  font-size: 13.5px;
  font-weight: 650;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.insp-close {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  width: 24px;
  height: 24px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
}
.insp-close:active {
  background: var(--btn-hover);
}
.insp-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
}
.insp-meta:empty {
  display: none;
}
.insp-chip {
  font-size: 11px;
  font-weight: 550;
  color: var(--text-muted);
  background: var(--chip-bg);
  border-radius: 999px;
  padding: 2px 8px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.insp-preview {
  font-size: 12px;
  line-height: 1.38;
  color: var(--text-muted);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.insp-preview:empty {
  display: none;
}
.insp-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.insp-actions:empty {
  display: none;
}
.insp-btn {
  appearance: none;
  flex: 1;
  height: 32px;
  border-radius: 10px;
  padding: 0 12px;
  font: 600 12px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  cursor: pointer;
  transition: transform 100ms ease, opacity 140ms ease;
}
.insp-btn:active {
  transform: scale(0.97);
}
.insp-btn-open {
  background: var(--open-bg);
  border: 1px solid var(--open-border);
  color: var(--open-text);
}
.insp-btn-stop {
  background: var(--stop-bg);
  border: 1px solid var(--stop-border);
  color: var(--stop-text);
}
`;

const SUBAGENT_GRAPH_SCRIPT = `(function () {
  "use strict";

  var LAYOUTS = ["constellation", "orbital", "sphere"];
  var DARK_STATUS_COLORS = {
    running: "#38bdf8",
    done: "#34d399",
    failed: "#fb7185",
    stopped: "#94a3b8"
  };
  var LIGHT_STATUS_COLORS = {
    running: "#0284c7",
    done: "#059669",
    failed: "#e11d48",
    stopped: "#64748b"
  };

  var canvas = document.getElementById("stage");
  var ctx = canvas.getContext("2d", { alpha: false });
  var countPill = document.getElementById("count-pill");
  var countDot = document.getElementById("count-dot");
  var countText = document.getElementById("count-text");
  var btn2d = document.getElementById("btn-2d");
  var btn3d = document.getElementById("btn-3d");
  var btnLayout = document.getElementById("btn-layout");
  var layoutIconSlot = document.getElementById("layout-icon");
  var layoutLabelEl = document.getElementById("layout-label");
  var layoutDotEls = [
    document.getElementById("ldot-0"),
    document.getElementById("ldot-1"),
    document.getElementById("ldot-2")
  ];
  var btnFit = document.getElementById("btn-fit");
  var fitLabelEl = document.getElementById("fit-label");
  var emptyOverlay = document.getElementById("empty-overlay");
  var emptyCard = document.getElementById("empty-card");
  var inspector = document.getElementById("inspector");
  var inspDot = document.getElementById("insp-dot");
  var inspTitle = document.getElementById("insp-title");
  var inspClose = document.getElementById("insp-close");
  var inspMeta = document.getElementById("insp-meta");
  var inspPreview = document.getElementById("insp-preview");
  var inspActions = document.getElementById("insp-actions");

  var reducedMotionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
  var prefersReducedMotion = !!(reducedMotionQuery && reducedMotionQuery.matches);
  if (reducedMotionQuery && reducedMotionQuery.addEventListener) {
    reducedMotionQuery.addEventListener("change", function (e) {
      prefersReducedMotion = !!e.matches;
      wake();
    });
  }

  function postToHost(payload) {
    var text = JSON.stringify(payload);
    try {
      if (window.ReactNativeWebView && typeof window.ReactNativeWebView.postMessage === "function") {
        window.ReactNativeWebView.postMessage(text);
        return;
      }
      var handlers = window.webkit && window.webkit.messageHandlers;
      if (handlers && handlers.t3WebView && typeof handlers.t3WebView.postMessage === "function") {
        handlers.t3WebView.postMessage(text);
        return;
      }
      if (handlers && handlers.nitro && typeof handlers.nitro.postMessage === "function") {
        handlers.nitro.postMessage(text);
      }
    } catch (_) {}
  }

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  var colorCache = Object.create(null);
  var probeCtx = null;
  function parseColorRgb(input, fallback) {
    var raw = typeof input === "string" && input.trim() ? input.trim() : fallback;
    if (colorCache[raw]) return colorCache[raw];
    var rgb = null;
    if (raw.charAt(0) === "#") {
      var hex = raw.slice(1);
      if (hex.length === 3 || hex.length === 4) {
        rgb = [
          parseInt(hex.charAt(0) + hex.charAt(0), 16),
          parseInt(hex.charAt(1) + hex.charAt(1), 16),
          parseInt(hex.charAt(2) + hex.charAt(2), 16)
        ];
      } else if (hex.length === 6 || hex.length === 8) {
        rgb = [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16)
        ];
      }
    } else {
      var match = /^rgba?\\(\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)\\s*,\\s*(\\d+(?:\\.\\d+)?)/i.exec(raw);
      if (match) {
        rgb = [
          Math.max(0, Math.min(255, Math.round(Number(match[1])))),
          Math.max(0, Math.min(255, Math.round(Number(match[2])))),
          Math.max(0, Math.min(255, Math.round(Number(match[3]))))
        ];
      }
    }
    if (!rgb || isNaN(rgb[0]) || isNaN(rgb[1]) || isNaN(rgb[2])) {
      try {
        if (!probeCtx) {
          var probeCanvas = document.createElement("canvas");
          probeCanvas.width = 1;
          probeCanvas.height = 1;
          probeCtx = probeCanvas.getContext("2d");
        }
        if (probeCtx) {
          probeCtx.clearRect(0, 0, 1, 1);
          probeCtx.fillStyle = raw;
          probeCtx.fillRect(0, 0, 1, 1);
          var px = probeCtx.getImageData(0, 0, 1, 1).data;
          if (px[3] > 0) rgb = [px[0], px[1], px[2]];
        }
      } catch (_) {}
    }
    if (!rgb) {
      rgb = raw === fallback ? [56, 189, 248] : parseColorRgb(fallback, "#38bdf8");
    }
    colorCache[raw] = rgb;
    return rgb;
  }

  function rgba(rgb, alpha) {
    return "rgba(" + rgb[0] + "," + rgb[1] + "," + rgb[2] + "," + Math.max(0, Math.min(1, alpha)).toFixed(3) + ")";
  }

  function statusFallbackColor(status, themeMode) {
    var map = themeMode === "light" ? LIGHT_STATUS_COLORS : DARK_STATUS_COLORS;
    return map[status] || map.stopped;
  }

  function hashString(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  var rand = mulberry32(0xa574a3d);
  var STAR_PALETTE_DARK = ["#f8fafc", "#bae6fd", "#ddd6fe", "#fef3c7", "#a5f3fc"];
  var STAR_PALETTE_LIGHT = ["#334155", "#0284c7", "#6366f1", "#475569", "#0ea5e9"];
  var stars = [];
  for (var si = 0; si < 136; si++) {
    stars.push({
      u: rand(),
      v: rand(),
      r: 0.45 + Math.pow(rand(), 2.2) * 1.35,
      baseAlpha: 0.24 + rand() * 0.62,
      phase: rand() * Math.PI * 2,
      speed: 0.7 + rand() * 1.9,
      parallax: 0.25 + rand() * 0.85,
      colorIdx: Math.floor(rand() * 5)
    });
  }

  var state = {
    themeMode: "dark",
    mode: "3d",
    modeBlend: 1,
    layoutIdx: 0,
    nodes: [],
    nodeMap: Object.create(null),
    edges: [],
    summary: { total: 0, running: 0, done: 0, failed: 0 },
    labels: { open: "", stop: "", fit: "", layout: "", nodesCount: "", empty: "" },
    selectedId: null,
    hasFittedOnce: false,
    needsFit: false,
    width: 0,
    height: 0,
    dpr: 1,
    simEnergy: 1,
    horizonRadius: 340,
    camera: {
      yaw: 0.42,
      pitch: 0.46,
      targetYaw: 0.42,
      targetPitch: 0.46,
      vYaw: 0,
      vPitch: 0,
      panX: 0,
      panY: 0,
      targetPanX: 0,
      targetPanY: 0,
      vPanX: 0,
      vPanY: 0,
      zoom: 1,
      targetZoom: 1,
      animatingCamera: false
    }
  };

  function makeSvg(paths) {
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("width", "13");
    svg.setAttribute("height", "13");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.6");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    for (var i = 0; i < paths.length; i++) {
      var spec = paths[i];
      var el = document.createElementNS("http://www.w3.org/2000/svg", spec.tag);
      for (var key in spec.attrs) {
        if (Object.prototype.hasOwnProperty.call(spec.attrs, key)) {
          el.setAttribute(key, spec.attrs[key]);
        }
      }
      svg.appendChild(el);
    }
    return svg;
  }

  function renderLayoutIcon() {
    while (layoutIconSlot.firstChild) layoutIconSlot.removeChild(layoutIconSlot.firstChild);
    var layout = LAYOUTS[state.layoutIdx];
    var svg;
    if (layout === "constellation") {
      svg = makeSvg([
        { tag: "path", attrs: { d: "M3.5 11.5L7.5 4.5L12.5 8.5L9.5 12.5" } },
        { tag: "circle", attrs: { cx: "3.5", cy: "11.5", r: "1.4", fill: "currentColor" } },
        { tag: "circle", attrs: { cx: "7.5", cy: "4.5", r: "1.5", fill: "currentColor" } },
        { tag: "circle", attrs: { cx: "12.5", cy: "8.5", r: "1.3", fill: "currentColor" } }
      ]);
    } else if (layout === "orbital") {
      svg = makeSvg([
        { tag: "circle", attrs: { cx: "8", cy: "8", r: "2", fill: "currentColor" } },
        { tag: "ellipse", attrs: { cx: "8", cy: "8", rx: "6", ry: "3.4", transform: "rotate(-24 8 8)" } },
        { tag: "circle", attrs: { cx: "13.2", cy: "6.2", r: "1.1", fill: "currentColor" } }
      ]);
    } else {
      svg = makeSvg([
        { tag: "circle", attrs: { cx: "8", cy: "8", r: "5.8" } },
        { tag: "ellipse", attrs: { cx: "8", cy: "8", rx: "2.8", ry: "5.8" } },
        { tag: "path", attrs: { d: "M2.4 8h11.2" } }
      ]);
    }
    layoutIconSlot.appendChild(svg);
    for (var i = 0; i < layoutDotEls.length; i++) {
      layoutDotEls[i].classList.toggle("on", i === state.layoutIdx);
    }
  }

  function resolveEffectiveEdges(nodes, rawEdges) {
    var byId = Object.create(null);
    for (var i = 0; i < nodes.length; i++) byId[nodes[i].id] = nodes[i];
    var edges = [];
    if (Array.isArray(rawEdges) && rawEdges.length > 0) {
      for (var e = 0; e < rawEdges.length; e++) {
        var edge = rawEdges[e];
        if (!edge || !byId[edge.sourceId] || !byId[edge.targetId] || edge.sourceId === edge.targetId) {
          continue;
        }
        edges.push({
          sourceId: edge.sourceId,
          targetId: edge.targetId,
          isRunning: !!edge.isRunning,
          kind: typeof edge.kind === "string" ? edge.kind : "delegate",
          phase: (hashString(edge.sourceId + "->" + edge.targetId) % 1000) / 1000
        });
      }
      return edges;
    }
    for (var n = 0; n < nodes.length; n++) {
      var node = nodes[n];
      if (node.parentId && byId[node.parentId] && node.parentId !== node.id) {
        edges.push({
          sourceId: node.parentId,
          targetId: node.id,
          isRunning: node.status === "running",
          kind: node.kind === "workflow" ? "workflow" : "delegate",
          phase: (hashString(node.parentId + "->" + node.id) % 1000) / 1000
        });
      }
    }
    return edges;
  }

  function computeLayoutTargets(snapImmediately) {
    var nodes = state.nodes;
    var count = nodes.length;
    if (count === 0) return;

    var byId = state.nodeMap;
    var childrenMap = Object.create(null);
    var parentOf = Object.create(null);
    var i;
    for (i = 0; i < count; i++) {
      childrenMap[nodes[i].id] = [];
    }
    for (i = 0; i < count; i++) {
      var pId = nodes[i].parentId;
      if (pId && byId[pId] && pId !== nodes[i].id) {
        parentOf[nodes[i].id] = pId;
      }
    }
    for (i = 0; i < state.edges.length; i++) {
      var ed = state.edges[i];
      if (!parentOf[ed.targetId] && ed.sourceId !== ed.targetId && byId[ed.sourceId]) {
        parentOf[ed.targetId] = ed.sourceId;
      }
    }

    var roots = [];
    for (i = 0; i < count; i++) {
      if (nodes[i].kind === "hub") roots.push(nodes[i]);
    }
    for (i = 0; i < count; i++) {
      var nd = nodes[i];
      if (nd.kind === "hub") continue;
      var pid = parentOf[nd.id];
      if (!pid || !byId[pid]) {
        roots.push(nd);
      } else {
        childrenMap[pid].push(nd);
      }
    }
    if (roots.length === 0) roots.push(nodes[0]);

    var depthOf = Object.create(null);
    var queue = [];
    for (i = 0; i < roots.length; i++) {
      depthOf[roots[i].id] = 0;
      queue.push(roots[i]);
    }
    var head = 0;
    while (head < queue.length) {
      var cur = queue[head++];
      var kids = childrenMap[cur.id] || [];
      for (var k = 0; k < kids.length; k++) {
        var child = kids[k];
        if (depthOf[child.id] === undefined) {
          depthOf[child.id] = depthOf[cur.id] + 1;
          queue.push(child);
        }
      }
    }
    for (i = 0; i < count; i++) {
      if (depthOf[nodes[i].id] === undefined) {
        depthOf[nodes[i].id] = 1;
      }
    }

    var layout = LAYOUTS[state.layoutIdx];
    var is2d = state.mode === "2d";
    var maxExtent = 160;

    if (layout === "constellation") {
      var weightCache = Object.create(null);
      var visiting = Object.create(null);
      function subtreeWeight(id) {
        if (weightCache[id] !== undefined) return weightCache[id];
        if (visiting[id]) return 1;
        visiting[id] = true;
        var list = childrenMap[id] || [];
        var sum = 0;
        for (var j = 0; j < list.length; j++) {
          sum += subtreeWeight(list[j].id);
        }
        visiting[id] = false;
        weightCache[id] = Math.max(1, sum);
        return weightCache[id];
      }

      var placed = Object.create(null);
      function placeBranch(node, cx, cy, cz, angleStart, angleEnd, depth) {
        placed[node.id] = true;
        node.tx = cx;
        node.ty = cy;
        node.tz = cz;
        var distFromOrigin = Math.hypot(cx, cz);
        if (distFromOrigin + 60 > maxExtent) maxExtent = distFromOrigin + 60;

        var list = (childrenMap[node.id] || []).slice().sort(function (a, b) {
          if (a.waveIndex !== b.waveIndex) return a.waveIndex - b.waveIndex;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        if (list.length === 0) return;

        var totalWeight = 0;
        for (var j = 0; j < list.length; j++) totalWeight += subtreeWeight(list[j].id);
        var span = angleEnd - angleStart;
        var cursor = angleStart;
        var radiusStep = depth === 0
          ? Math.max(122, Math.min(210, 96 + list.length * 14))
          : Math.max(82, Math.min(138, 72 + list.length * 10));

        for (var m = 0; m < list.length; m++) {
          var ch = list[m];
          if (placed[ch.id]) continue;
          var w = subtreeWeight(ch.id);
          var slice = span * (w / Math.max(1, totalWeight));
          var mid = cursor + slice * 0.5;
          var waveBonus = Math.min(54, Math.max(0, ch.waveIndex) * 18);
          var r = radiusStep + waveBonus;
          var nx = cx + Math.cos(mid) * r;
          var nz = cz + Math.sin(mid) * r;
          var ny = is2d
            ? 0
            : Math.sin(mid * 2 + ch.waveIndex * 0.9) * 26 + ((depth % 2 === 0 ? -1 : 1) * 16) - depth * 8;
          var childSpan = Math.min(Math.PI * 1.15, Math.max(slice * 0.92, 0.55));
          placeBranch(ch, nx, ny, nz, mid - childSpan * 0.5, mid + childSpan * 0.5, depth + 1);
          cursor += slice;
        }
      }

      if (roots.length === 1) {
        placeBranch(roots[0], 0, is2d ? 0 : 10, 0, -Math.PI * 0.5, Math.PI * 1.5, 0);
      } else {
        var rootRadius = Math.min(140, 56 + roots.length * 18);
        for (i = 0; i < roots.length; i++) {
          var ra = -Math.PI * 0.5 + (i / roots.length) * Math.PI * 2;
          var sector = (Math.PI * 2) / roots.length;
          placeBranch(
            roots[i],
            Math.cos(ra) * rootRadius,
            is2d ? 0 : Math.sin(ra * 2) * 16,
            Math.sin(ra) * rootRadius,
            ra - sector * 0.45,
            ra + sector * 0.45,
            0
          );
        }
      }
      for (i = 0; i < count; i++) {
        if (!placed[nodes[i].id]) {
          var fa = (i / Math.max(1, count)) * Math.PI * 2;
          nodes[i].tx = Math.cos(fa) * 170;
          nodes[i].ty = is2d ? 0 : Math.sin(fa * 3) * 24;
          nodes[i].tz = Math.sin(fa) * 170;
        }
      }
    } else if (layout === "orbital") {
      var hub = roots[0];
      hub.tx = 0;
      hub.ty = 0;
      hub.tz = 0;

      var rings = Object.create(null);
      var ringKeys = [];
      var moonParents = Object.create(null);
      for (i = 0; i < count; i++) {
        var n0 = nodes[i];
        if (n0.id === hub.id) continue;
        var p0 = parentOf[n0.id];
        if (n0.kind !== "workflow" && p0 && p0 !== hub.id && byId[p0] && byId[p0].kind === "workflow") {
          if (!moonParents[p0]) moonParents[p0] = [];
          moonParents[p0].push(n0);
          continue;
        }
        var ringKey = Math.max(0, Number.isFinite(n0.waveIndex) ? n0.waveIndex : depthOf[n0.id] - 1);
        if (!rings[ringKey]) {
          rings[ringKey] = [];
          ringKeys.push(ringKey);
        }
        rings[ringKey].push(n0);
      }
      ringKeys.sort(function (a, b) { return a - b; });
      if (ringKeys.length === 1 && rings[ringKeys[0]].length > 10) {
        var crowded = rings[ringKeys[0]];
        rings = { 0: [], 1: [] };
        ringKeys = [0, 1];
        for (i = 0; i < crowded.length; i++) {
          rings[i < Math.ceil(crowded.length * 0.42) ? 0 : 1].push(crowded[i]);
        }
      }

      for (var rk = 0; rk < ringKeys.length; rk++) {
        var ringNodes = rings[ringKeys[rk]];
        var ringRadius = 118 + rk * 84 + Math.max(0, ringNodes.length - 6) * 5;
        if (ringRadius + 55 > maxExtent) maxExtent = ringRadius + 55;
        var phaseOffset = -Math.PI * 0.5 + rk * 0.55;
        for (var rn = 0; rn < ringNodes.length; rn++) {
          var orbNode = ringNodes[rn];
          var ang = phaseOffset + (rn / Math.max(1, ringNodes.length)) * Math.PI * 2;
          orbNode.tx = Math.cos(ang) * ringRadius;
          orbNode.tz = Math.sin(ang) * ringRadius;
          orbNode.ty = is2d ? 0 : Math.sin(ang + rk * 1.1) * (18 + rk * 9);
        }
      }

      for (var wfId in moonParents) {
        if (!Object.prototype.hasOwnProperty.call(moonParents, wfId)) continue;
        var wfNode = byId[wfId];
        var moons = moonParents[wfId];
        var moonRadius = 52 + Math.min(34, moons.length * 4.5);
        for (var mi = 0; mi < moons.length; mi++) {
          var mAng = (mi / Math.max(1, moons.length)) * Math.PI * 2 + 0.4;
          moons[mi].tx = wfNode.tx + Math.cos(mAng) * moonRadius;
          moons[mi].tz = wfNode.tz + Math.sin(mAng) * moonRadius;
          moons[mi].ty = is2d ? 0 : wfNode.ty + Math.sin(mAng * 2) * 16;
          var md = Math.hypot(moons[mi].tx, moons[mi].tz);
          if (md + 50 > maxExtent) maxExtent = md + 50;
        }
      }
    } else {
      var core = roots[0];
      core.tx = 0;
      core.ty = 0;
      core.tz = 0;

      var others = [];
      for (i = 0; i < count; i++) {
        if (nodes[i].id !== core.id) others.push(nodes[i]);
      }
      var goldenAngle = Math.PI * (3 - Math.sqrt(5));
      var baseR = Math.max(155, Math.min(250, 125 + Math.sqrt(others.length) * 28));
      maxExtent = baseR + 50;

      for (i = 0; i < others.length; i++) {
        var sNode = others[i];
        var theta = goldenAngle * (i + 1);
        if (is2d) {
          var diskR = 66 + (baseR - 46) * Math.sqrt((i + 0.5) / Math.max(1, others.length));
          sNode.tx = Math.cos(theta) * diskR;
          sNode.ty = 0;
          sNode.tz = Math.sin(theta) * diskR;
        } else {
          var shellR = sNode.kind === "workflow" ? baseR * 0.72 : baseR;
          var yNorm = 1 - ((i + 0.5) / Math.max(1, others.length)) * 2;
          var ringR = Math.sqrt(Math.max(0, 1 - yNorm * yNorm));
          sNode.tx = Math.cos(theta) * ringR * shellR;
          sNode.ty = yNorm * shellR * 0.86;
          sNode.tz = Math.sin(theta) * ringR * shellR;
        }
      }
    }

    state.horizonRadius = Math.max(220, Math.min(520, maxExtent * 1.12));

    if (snapImmediately) {
      for (i = 0; i < count; i++) {
        nodes[i].x = nodes[i].tx;
        nodes[i].y = nodes[i].ty;
        nodes[i].z = nodes[i].tz;
        nodes[i].vx = 0;
        nodes[i].vy = 0;
        nodes[i].vz = 0;
      }
      state.simEnergy = 0.08;
    } else {
      state.simEnergy = 1;
    }
  }

  function projectPoint(x, y, z, yaw, pitch, modeBlend, zoom, panX, panY) {
    var effYaw = yaw * modeBlend;
    var effPitch = pitch * modeBlend + (Math.PI * 0.5) * (1 - modeBlend);
    var cosY = Math.cos(effYaw);
    var sinY = Math.sin(effYaw);
    var cosP = Math.cos(effPitch);
    var sinP = Math.sin(effPitch);

    var rx = x * cosY - z * sinY;
    var rz0 = x * sinY + z * cosY;
    var ry = rz0 * sinP - y * cosP;
    var rz = rz0 * cosP + y * sinP;

    var fov = 760;
    var persp = fov / Math.max(150, fov - rz * modeBlend);
    var scale = persp * zoom;
    return {
      sx: state.width * 0.5 + panX + rx * scale,
      sy: state.height * 0.5 + panY + ry * scale,
      depth: rz,
      scale: scale,
      persp: persp
    };
  }

  function fitView(immediate) {
    if (state.width <= 0 || state.height <= 0) {
      state.needsFit = true;
      return;
    }
    var cam = state.camera;
    var targetYaw = state.mode === "3d" ? 0.42 : 0;
    var targetPitch = state.mode === "3d" ? 0.46 : Math.PI * 0.5;
    var blend = state.mode === "3d" ? 1 : 0;

    var minX = Infinity;
    var maxX = -Infinity;
    var minY = Infinity;
    var maxY = -Infinity;

    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      var p = projectPoint(n.tx, n.ty, n.tz, targetYaw, targetPitch, blend, 1, 0, 0);
      var pad = n.kind === "hub" ? 36 : 28;
      if (p.sx - pad < minX) minX = p.sx - pad;
      if (p.sx + pad > maxX) maxX = p.sx + pad;
      if (p.sy - pad < minY) minY = p.sy - pad;
      if (p.sy + pad > maxY) maxY = p.sy + pad;
    }

    var topPad = 60;
    var bottomPad = state.selectedId ? 140 : 40;
    var sidePad = 32;
    var availW = Math.max(120, state.width - sidePad * 2);
    var availH = Math.max(120, state.height - topPad - bottomPad);

    var targetZoom = 1;
    var targetPanX = 0;
    var targetPanY = (topPad - bottomPad) * 0.35;

    if (state.nodes.length > 0 && isFinite(minX)) {
      var spanW = Math.max(110, maxX - minX);
      var spanH = Math.max(110, maxY - minY);
      targetZoom = Math.min(availW / spanW, availH / spanH);
      targetZoom = Math.max(0.36, Math.min(1.45, targetZoom));
      var midX = (minX + maxX) * 0.5 - state.width * 0.5;
      var midY = (minY + maxY) * 0.5 - state.height * 0.5;
      targetPanX = -midX * targetZoom;
      targetPanY = (topPad - bottomPad) * 0.35 - midY * targetZoom;
    }

    cam.targetYaw = targetYaw;
    cam.targetPitch = targetPitch;
    cam.targetZoom = targetZoom;
    cam.targetPanX = targetPanX;
    cam.targetPanY = targetPanY;
    cam.vYaw = 0;
    cam.vPitch = 0;
    cam.vPanX = 0;
    cam.vPanY = 0;

    if (immediate) {
      cam.yaw = targetYaw;
      cam.pitch = targetPitch;
      cam.zoom = targetZoom;
      cam.panX = targetPanX;
      cam.panY = targetPanY;
      cam.animatingCamera = false;
    } else {
      cam.animatingCamera = true;
    }
    state.hasFittedOnce = true;
    state.needsFit = false;
    wake();
  }

  function updateChromeLabels() {
    var labels = state.labels;
    layoutLabelEl.textContent = labels.layout || "";
    btnLayout.setAttribute("aria-label", labels.layout || "Layout");
    fitLabelEl.textContent = labels.fit || "";
    btnFit.setAttribute("aria-label", labels.fit || "Fit");
    emptyCard.textContent = labels.empty || "";

    var hasNodes = state.nodes.length > 0;
    emptyOverlay.classList.toggle("visible", !hasNodes);

    if (hasNodes && labels.nodesCount) {
      countText.textContent = labels.nodesCount;
      var dotColor = state.summary.running > 0
        ? statusFallbackColor("running", state.themeMode)
        : state.summary.failed > 0
          ? statusFallbackColor("failed", state.themeMode)
          : statusFallbackColor("done", state.themeMode);
      countDot.style.background = dotColor;
      countPill.classList.add("visible");
    } else {
      countPill.classList.remove("visible");
    }
  }

  function updateInspector() {
    var node = state.selectedId ? state.nodeMap[state.selectedId] : null;
    if (!node) {
      inspector.classList.remove("visible");
      return;
    }
    var rgb = parseColorRgb(node.color, statusFallbackColor(node.status, state.themeMode));
    inspDot.style.background = rgba(rgb, 1);
    inspDot.style.boxShadow = "0 0 10px " + rgba(rgb, 0.72);
    inspTitle.textContent = node.label || "";

    while (inspMeta.firstChild) inspMeta.removeChild(inspMeta.firstChild);
    if (node.stepLabel) {
      var stepChip = document.createElement("span");
      stepChip.className = "insp-chip";
      stepChip.textContent = node.stepLabel;
      inspMeta.appendChild(stepChip);
    }
    if (node.modelLabel) {
      var modelChip = document.createElement("span");
      modelChip.className = "insp-chip";
      modelChip.textContent = node.modelLabel;
      inspMeta.appendChild(modelChip);
    }

    inspPreview.textContent = node.previewText || "";

    while (inspActions.firstChild) inspActions.removeChild(inspActions.firstChild);
    if (node.canOpen) {
      var openBtn = document.createElement("button");
      openBtn.type = "button";
      openBtn.className = "insp-btn insp-btn-open";
      openBtn.appendChild(makeSvg([
        { tag: "path", attrs: { d: "M5 11L11 5" } },
        { tag: "path", attrs: { d: "M6.5 5H11v4.5" } }
      ]));
      var openSpan = document.createElement("span");
      openSpan.textContent = state.labels.open || "";
      openBtn.appendChild(openSpan);
      openBtn.addEventListener("click", function () {
        postToHost({ type: "open", nodeId: node.id });
      });
      inspActions.appendChild(openBtn);
    }
    if (node.canStop) {
      var stopBtn = document.createElement("button");
      stopBtn.type = "button";
      stopBtn.className = "insp-btn insp-btn-stop";
      stopBtn.appendChild(makeSvg([
        { tag: "rect", attrs: { x: "4.5", y: "4.5", width: "7", height: "7", rx: "1.4", fill: "currentColor" } }
      ]));
      var stopSpan = document.createElement("span");
      stopSpan.textContent = state.labels.stop || "";
      stopBtn.appendChild(stopSpan);
      stopBtn.addEventListener("click", function () {
        postToHost({ type: "stop", nodeId: node.id });
      });
      inspActions.appendChild(stopBtn);
    }

    inspector.classList.add("visible");
  }

  function applySnapshot(raw) {
    if (!raw) return;
    var payload = raw;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch (_) {
        return;
      }
    }
    if (!payload || typeof payload !== "object") return;
    if (!Array.isArray(payload.nodes)) {
      if (payload.snapshot && Array.isArray(payload.snapshot.nodes)) {
        payload = payload.snapshot;
      } else if (payload.payload && Array.isArray(payload.payload.nodes)) {
        payload = payload.payload;
      } else {
        return;
      }
    }

    var prevMap = state.nodeMap;
    var prevCount = state.nodes.length;
    var themeMode = payload.themeMode === "light" ? "light" : "dark";
    state.themeMode = themeMode;
    document.documentElement.setAttribute("data-theme", themeMode);

    if (payload.summary && typeof payload.summary === "object") {
      state.summary = {
        total: Number(payload.summary.total) || 0,
        running: Number(payload.summary.running) || 0,
        done: Number(payload.summary.done) || 0,
        failed: Number(payload.summary.failed) || 0
      };
    }
    if (payload.labels && typeof payload.labels === "object") {
      state.labels = {
        open: typeof payload.labels.open === "string" ? payload.labels.open : "",
        stop: typeof payload.labels.stop === "string" ? payload.labels.stop : "",
        fit: typeof payload.labels.fit === "string" ? payload.labels.fit : "",
        layout: typeof payload.labels.layout === "string" ? payload.labels.layout : "",
        nodesCount: typeof payload.labels.nodesCount === "string" ? payload.labels.nodesCount : "",
        empty: typeof payload.labels.empty === "string" ? payload.labels.empty : ""
      };
    }

    var nextNodes = [];
    var nextMap = Object.create(null);
    var incoming = payload.nodes;
    var topologyChanged = incoming.length !== prevCount;

    for (var i = 0; i < incoming.length; i++) {
      var item = incoming[i];
      if (!item || typeof item.id !== "string") continue;
      var existing = prevMap[item.id];
      var status = item.status === "running" || item.status === "done" || item.status === "failed" || item.status === "stopped"
        ? item.status
        : "stopped";
      var kind = item.kind === "hub" || item.kind === "workflow" || item.kind === "agent"
        ? item.kind
        : "agent";
      var parentId = typeof item.parentId === "string" && item.parentId.length > 0 ? item.parentId : null;
      var waveIndex = typeof item.waveIndex === "number" && isFinite(item.waveIndex) ? item.waveIndex : 0;

      if (!existing || existing.parentId !== parentId || existing.waveIndex !== waveIndex || existing.kind !== kind) {
        topologyChanged = true;
      }

      var nodeObj = existing || {
        id: item.id,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        tx: 0,
        ty: 0,
        tz: 0,
        sx: 0,
        sy: 0,
        depth: 0,
        scale: 1,
        screenR: 12,
        seed: (hashString(item.id) % 1000) / 1000,
        isNew: true
      };

      nodeObj.parentId = parentId;
      nodeObj.label = typeof item.label === "string" ? item.label : "";
      nodeObj.status = status;
      nodeObj.kind = kind;
      nodeObj.stepLabel = typeof item.stepLabel === "string" && item.stepLabel.trim() ? item.stepLabel.trim() : null;
      nodeObj.modelLabel = typeof item.modelLabel === "string" && item.modelLabel.trim() ? item.modelLabel.trim() : null;
      nodeObj.previewText = typeof item.previewText === "string" && item.previewText.trim() ? item.previewText.trim() : null;
      nodeObj.canOpen = !!item.canOpen;
      nodeObj.canStop = !!item.canStop;
      nodeObj.waveIndex = waveIndex;
      nodeObj.color = typeof item.color === "string" ? item.color : "";
      nodeObj.rgb = parseColorRgb(nodeObj.color, statusFallbackColor(status, themeMode));

      nextNodes.push(nodeObj);
      nextMap[nodeObj.id] = nodeObj;
    }

    state.nodes = nextNodes;
    state.nodeMap = nextMap;
    state.edges = resolveEffectiveEdges(nextNodes, payload.edges);

    for (var j = 0; j < nextNodes.length; j++) {
      var n = nextNodes[j];
      if (n.isNew) {
        var par = n.parentId ? nextMap[n.parentId] : null;
        var jitter = n.seed * Math.PI * 2;
        if (par && !par.isNew) {
          n.x = par.x + Math.cos(jitter) * 24;
          n.y = par.y + (state.mode === "3d" ? Math.sin(jitter * 2) * 14 : 0);
          n.z = par.z + Math.sin(jitter) * 24;
        }
        n.isNew = false;
      }
    }

    if (state.selectedId && !nextMap[state.selectedId]) {
      state.selectedId = null;
    }

    if (nextNodes.length === 0) {
      state.hasFittedOnce = false;
      state.needsFit = false;
    }

    var isInitialPopulation = !state.hasFittedOnce && nextNodes.length > 0;
    if (topologyChanged || isInitialPopulation) {
      computeLayoutTargets(isInitialPopulation);
    }

    updateChromeLabels();
    updateInspector();

    if (isInitialPopulation) {
      fitView(true);
    } else {
      wake();
    }
  }

  window.__updateSubagentGraph = applySnapshot;
  window.addEventListener("message", function (event) {
    applySnapshot(event.data);
  });

  function setMode(nextMode) {
    if (state.mode === nextMode) return;
    state.mode = nextMode;
    btn2d.classList.toggle("active", nextMode === "2d");
    btn3d.classList.toggle("active", nextMode === "3d");
    computeLayoutTargets(false);
    fitView(false);
  }

  btn2d.addEventListener("click", function () { setMode("2d"); });
  btn3d.addEventListener("click", function () { setMode("3d"); });
  btnLayout.addEventListener("click", function () {
    state.layoutIdx = (state.layoutIdx + 1) % LAYOUTS.length;
    renderLayoutIcon();
    computeLayoutTargets(false);
    fitView(false);
  });
  btnFit.addEventListener("click", function () { fitView(false); });
  inspClose.addEventListener("click", function () {
    state.selectedId = null;
    updateInspector();
    wake();
  });

  function resize() {
    var rect = canvas.getBoundingClientRect();
    var w = Math.round(rect.width || window.innerWidth || 0);
    var h = Math.round(rect.height || window.innerHeight || 0);
    if (w < 8 || h < 8) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 3);
    if (w === state.width && h === state.height && dpr === state.dpr) return;
    state.width = w;
    state.height = h;
    state.dpr = dpr;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    if (state.needsFit && state.nodes.length > 0) {
      fitView(true);
    }
    wake();
  }

  window.addEventListener("resize", resize);
  if (window.ResizeObserver) {
    new ResizeObserver(resize).observe(document.documentElement);
  }

  var pointers = new Map();
  var gesture = {
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    startTime: 0,
    pinchDist: 0,
    pinchZoom: 1,
    pinchMidX: 0,
    pinchMidY: 0,
    lastTapTime: 0,
    lastTapX: 0,
    lastTapY: 0
  };

  function pointerDistance(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  function hitTestNode(px, py) {
    var best = null;
    var bestScore = Infinity;
    for (var i = 0; i < state.nodes.length; i++) {
      var n = state.nodes[i];
      var hitR = Math.max(n.screenR + 15, 25);
      var d = Math.hypot(px - n.sx, py - n.sy);
      if (d <= hitR) {
        var score = d - n.depth * 0.015;
        if (score < bestScore) {
          bestScore = score;
          best = n;
        }
      }
    }
    return best;
  }

  canvas.addEventListener("pointerdown", function (e) {
    if (e.button !== undefined && e.button !== 0) return;
    try {
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
    } catch (_) {}
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var cam = state.camera;
    cam.animatingCamera = false;
    cam.vYaw = 0;
    cam.vPitch = 0;
    cam.vPanX = 0;
    cam.vPanY = 0;

    if (pointers.size === 1) {
      gesture.active = true;
      gesture.moved = false;
      gesture.startX = e.clientX;
      gesture.startY = e.clientY;
      gesture.lastX = e.clientX;
      gesture.lastY = e.clientY;
      gesture.startTime = performance.now();
    } else if (pointers.size === 2) {
      gesture.moved = true;
      var vals = Array.from(pointers.values());
      gesture.pinchDist = Math.max(10, pointerDistance(vals[0], vals[1]));
      gesture.pinchZoom = cam.zoom;
      gesture.pinchMidX = (vals[0].x + vals[1].x) * 0.5;
      gesture.pinchMidY = (vals[0].y + vals[1].y) * 0.5;
    }
    wake();
  });

  canvas.addEventListener("pointermove", function (e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    var cam = state.camera;

    if (pointers.size === 1 && gesture.active) {
      var dx = e.clientX - gesture.lastX;
      var dy = e.clientY - gesture.lastY;
      gesture.lastX = e.clientX;
      gesture.lastY = e.clientY;
      if (!gesture.moved && Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) > 7) {
        gesture.moved = true;
      }
      if (gesture.moved) {
        if (state.mode === "3d") {
          cam.yaw += dx * 0.0068;
          cam.pitch = Math.max(-1.25, Math.min(1.42, cam.pitch + dy * 0.0068));
          cam.vYaw = dx * 0.0046;
          cam.vPitch = dy * 0.0046;
        } else {
          cam.panX += dx;
          cam.panY += dy;
          cam.vPanX = dx * 0.65;
          cam.vPanY = dy * 0.65;
        }
        wake();
      }
    } else if (pointers.size === 2) {
      var vals = Array.from(pointers.values());
      var dist = Math.max(10, pointerDistance(vals[0], vals[1]));
      var midX = (vals[0].x + vals[1].x) * 0.5;
      var midY = (vals[0].y + vals[1].y) * 0.5;
      var nextZoom = Math.max(0.32, Math.min(3.4, gesture.pinchZoom * (dist / gesture.pinchDist)));
      var ratio = nextZoom / Math.max(0.01, cam.zoom);
      var cx = state.width * 0.5;
      var cy = state.height * 0.5;
      cam.panX = (midX - cx) - ((midX - cx) - cam.panX) * ratio + (midX - gesture.pinchMidX);
      cam.panY = (midY - cy) - ((midY - cy) - cam.panY) * ratio + (midY - gesture.pinchMidY);
      cam.zoom = nextZoom;
      cam.targetZoom = nextZoom;
      gesture.pinchMidX = midX;
      gesture.pinchMidY = midY;
      wake();
    }
  });

  function onPointerUp(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 0) {
      if (gesture.active && !gesture.moved && performance.now() - gesture.startTime < 420) {
        var hit = hitTestNode(e.clientX, e.clientY);
        if (hit) {
          state.selectedId = hit.id;
          updateInspector();
          gesture.lastTapTime = 0;
        } else {
          var now = performance.now();
          if (now - gesture.lastTapTime < 320 && Math.hypot(e.clientX - gesture.lastTapX, e.clientY - gesture.lastTapY) < 28) {
            fitView(false);
            gesture.lastTapTime = 0;
          } else {
            gesture.lastTapTime = now;
            gesture.lastTapX = e.clientX;
            gesture.lastTapY = e.clientY;
            if (state.selectedId !== null) {
              state.selectedId = null;
              updateInspector();
            }
          }
        }
        wake();
      }
      gesture.active = false;
    } else if (pointers.size === 1) {
      var remaining = Array.from(pointers.values())[0];
      gesture.lastX = remaining.x;
      gesture.lastY = remaining.y;
      gesture.moved = true;
    }
  }

  canvas.addEventListener("pointerup", onPointerUp);
  canvas.addEventListener("pointercancel", onPointerUp);

  canvas.addEventListener("wheel", function (e) {
    e.preventDefault();
    var cam = state.camera;
    cam.animatingCamera = false;
    var factor = Math.exp(-e.deltaY * 0.0014);
    var nextZoom = Math.max(0.32, Math.min(3.4, cam.zoom * factor));
    var ratio = nextZoom / Math.max(0.01, cam.zoom);
    var cx = state.width * 0.5;
    var cy = state.height * 0.5;
    cam.panX = (e.clientX - cx) - ((e.clientX - cx) - cam.panX) * ratio;
    cam.panY = (e.clientY - cy) - ((e.clientY - cy) - cam.panY) * ratio;
    cam.zoom = nextZoom;
    cam.targetZoom = nextZoom;
    wake();
  }, { passive: false });

  function stepSimulation(dt) {
    var cam = state.camera;
    var targetBlend = state.mode === "3d" ? 1 : 0;
    if (Math.abs(state.modeBlend - targetBlend) > 0.002) {
      state.modeBlend += (targetBlend - state.modeBlend) * Math.min(1, dt * 11);
    } else {
      state.modeBlend = targetBlend;
    }

    if (cam.animatingCamera) {
      var k = Math.min(1, dt * 9.5);
      cam.yaw += (cam.targetYaw - cam.yaw) * k;
      cam.pitch += (cam.targetPitch - cam.pitch) * k;
      cam.panX += (cam.targetPanX - cam.panX) * k;
      cam.panY += (cam.targetPanY - cam.panY) * k;
      cam.zoom += (cam.targetZoom - cam.zoom) * k;
      if (
        Math.abs(cam.targetYaw - cam.yaw) < 0.001 &&
        Math.abs(cam.targetPitch - cam.pitch) < 0.001 &&
        Math.abs(cam.targetPanX - cam.panX) < 0.4 &&
        Math.abs(cam.targetPanY - cam.panY) < 0.4 &&
        Math.abs(cam.targetZoom - cam.zoom) < 0.002
      ) {
        cam.yaw = cam.targetYaw;
        cam.pitch = cam.targetPitch;
        cam.panX = cam.targetPanX;
        cam.panY = cam.targetPanY;
        cam.zoom = cam.targetZoom;
        cam.animatingCamera = false;
      }
    } else if (pointers.size === 0) {
      var dragDecay = Math.pow(0.88, dt * 60);
      if (Math.abs(cam.vYaw) > 0.0001 || Math.abs(cam.vPitch) > 0.0001) {
        cam.yaw += cam.vYaw;
        cam.pitch = Math.max(-1.25, Math.min(1.42, cam.pitch + cam.vPitch));
        cam.vYaw *= dragDecay;
        cam.vPitch *= dragDecay;
      } else {
        cam.vYaw = 0;
        cam.vPitch = 0;
      }
      if (Math.abs(cam.vPanX) > 0.08 || Math.abs(cam.vPanY) > 0.08) {
        cam.panX += cam.vPanX;
        cam.panY += cam.vPanY;
        cam.vPanX *= dragDecay;
        cam.vPanY *= dragDecay;
      } else {
        cam.vPanX = 0;
        cam.vPanY = 0;
      }
    }

    var nodes = state.nodes;
    var count = nodes.length;
    if (count === 0 || state.simEnergy < 0.0015) return;

    var springK = 7.4;
    var damping = Math.pow(0.82, dt * 60);
    var totalEnergy = 0;
    var i;
    var j;

    for (i = 0; i < count; i++) {
      var n = nodes[i];
      n.vx += (n.tx - n.x) * springK * dt;
      n.vy += (n.ty - n.y) * springK * dt;
      n.vz += (n.tz - n.z) * springK * dt;
    }

    var maxPairs = Math.min(count, 160);
    var minDist = 52;
    var minDistSq = minDist * minDist;
    for (i = 0; i < maxPairs; i++) {
      var a = nodes[i];
      for (j = i + 1; j < maxPairs; j++) {
        var b = nodes[j];
        var dx = b.x - a.x;
        var dy = (b.y - a.y) * state.modeBlend;
        var dz = b.z - a.z;
        var dSq = dx * dx + dy * dy + dz * dz;
        if (dSq > 0.01 && dSq < minDistSq) {
          var dist = Math.sqrt(dSq);
          var push = ((minDist - dist) / minDist) * 18 * dt;
          var nx = dx / dist;
          var ny = dy / dist;
          var nz = dz / dist;
          a.vx -= nx * push;
          a.vy -= ny * push * state.modeBlend;
          a.vz -= nz * push;
          b.vx += nx * push;
          b.vy += ny * push * state.modeBlend;
          b.vz += nz * push;
        }
      }
    }

    for (i = 0; i < count; i++) {
      var node = nodes[i];
      node.vx *= damping;
      node.vy *= damping;
      node.vz *= damping;
      node.x += node.vx * dt * 16;
      node.y += node.vy * dt * 16;
      node.z += node.vz * dt * 16;
      var delta = Math.abs(node.tx - node.x) + Math.abs(node.ty - node.y) + Math.abs(node.tz - node.z);
      var vel = Math.abs(node.vx) + Math.abs(node.vy) + Math.abs(node.vz);
      totalEnergy += delta * 0.01 + vel;
    }
    state.simEnergy = totalEnergy / Math.max(1, count);
  }

  function drawBackdrop(nowSec) {
    var w = state.width;
    var h = state.height;
    var isLight = state.themeMode === "light";
    var cam = state.camera;

    var bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.44, 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.78);
    if (isLight) {
      bgGrad.addColorStop(0, "#f8fbff");
      bgGrad.addColorStop(0.55, "#eef3fb");
      bgGrad.addColorStop(1, "#e1e9f6");
    } else {
      bgGrad.addColorStop(0, "#0d1630");
      bgGrad.addColorStop(0.52, "#070c1c");
      bgGrad.addColorStop(1, "#03050d");
    }
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    var nebShiftX = Math.sin(cam.yaw * 0.6) * 42;
    var nebShiftY = Math.cos(cam.pitch * 0.8) * 28;
    var neb1 = ctx.createRadialGradient(
      w * 0.28 + nebShiftX,
      h * 0.3 + nebShiftY,
      0,
      w * 0.28 + nebShiftX,
      h * 0.3 + nebShiftY,
      Math.max(w, h) * 0.48
    );
    neb1.addColorStop(0, isLight ? "rgba(59,130,246,0.08)" : "rgba(79,70,229,0.16)");
    neb1.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, w, h);

    var neb2 = ctx.createRadialGradient(
      w * 0.74 - nebShiftX * 0.8,
      h * 0.68 - nebShiftY * 0.7,
      0,
      w * 0.74 - nebShiftX * 0.8,
      h * 0.68 - nebShiftY * 0.7,
      Math.max(w, h) * 0.44
    );
    neb2.addColorStop(0, isLight ? "rgba(14,165,233,0.07)" : "rgba(14,165,233,0.12)");
    neb2.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, w, h);

    var palette = isLight ? STAR_PALETTE_LIGHT : STAR_PALETTE_DARK;
    var shiftU = (cam.yaw * 0.14 - cam.panX * 0.00018) % 1;
    var shiftV = (cam.pitch * 0.12 - cam.panY * 0.00018) % 1;
    for (var i = 0; i < stars.length; i++) {
      var s = stars[i];
      var sx = (((s.u + shiftU * s.parallax) % 1) + 1) % 1 * w;
      var sy = (((s.v + shiftV * s.parallax) % 1) + 1) % 1 * h;
      var twinkle = prefersReducedMotion ? 0.85 : 0.62 + 0.38 * Math.sin(nowSec * s.speed + s.phase);
      var alpha = s.baseAlpha * twinkle * (isLight ? 0.28 : 0.88);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = palette[s.colorIdx];
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function drawPolarHorizon() {
    var cam = state.camera;
    var isLight = state.themeMode === "light";
    var maxR = state.horizonRadius;
    var ringCount = 4;
    var segments = 64;

    ctx.save();
    for (var rIdx = 1; rIdx <= ringCount; rIdx++) {
      var radius = (maxR * rIdx) / ringCount;
      ctx.beginPath();
      for (var seg = 0; seg <= segments; seg++) {
        var ang = (seg / segments) * Math.PI * 2;
        var pt = projectPoint(
          Math.cos(ang) * radius,
          0,
          Math.sin(ang) * radius,
          cam.yaw,
          cam.pitch,
          state.modeBlend,
          cam.zoom,
          cam.panX,
          cam.panY
        );
        if (seg === 0) ctx.moveTo(pt.sx, pt.sy);
        else ctx.lineTo(pt.sx, pt.sy);
      }
      ctx.lineWidth = rIdx === ringCount ? 1.1 : 0.85;
      if (rIdx % 2 === 1) ctx.setLineDash([4, 6]);
      else ctx.setLineDash([]);
      ctx.strokeStyle = isLight
        ? "rgba(15, 23, 42, " + (rIdx === ringCount ? "0.11" : "0.065") + ")"
        : "rgba(125, 211, 252, " + (rIdx === ringCount ? "0.15" : "0.085") + ")";
      ctx.stroke();
    }
    ctx.setLineDash([]);

    var center = projectPoint(0, 0, 0, cam.yaw, cam.pitch, state.modeBlend, cam.zoom, cam.panX, cam.panY);
    for (var spoke = 0; spoke < 8; spoke++) {
      var sAng = (spoke / 8) * Math.PI * 2;
      var outer = projectPoint(
        Math.cos(sAng) * maxR,
        0,
        Math.sin(sAng) * maxR,
        cam.yaw,
        cam.pitch,
        state.modeBlend,
        cam.zoom,
        cam.panX,
        cam.panY
      );
      ctx.beginPath();
      ctx.moveTo(center.sx, center.sy);
      ctx.lineTo(outer.sx, outer.sy);
      ctx.lineWidth = 0.75;
      ctx.strokeStyle = isLight ? "rgba(15, 23, 42, 0.05)" : "rgba(148, 163, 184, 0.075)";
      ctx.stroke();
    }
    ctx.restore();
  }

  function quadPoint(p0x, p0y, cpx, cpy, p1x, p1y, t) {
    var inv = 1 - t;
    return {
      x: inv * inv * p0x + 2 * inv * t * cpx + t * t * p1x,
      y: inv * inv * p0y + 2 * inv * t * cpy + t * t * p1y
    };
  }

  function quadTangent(p0x, p0y, cpx, cpy, p1x, p1y, t) {
    var inv = 1 - t;
    return {
      x: 2 * inv * (cpx - p0x) + 2 * t * (p1x - cpx),
      y: 2 * inv * (cpy - p0y) + 2 * t * (p1y - cpy)
    };
  }

  function drawEdges(nowSec, connectedToSelected) {
    var cam = state.camera;
    var isLight = state.themeMode === "light";
    var selectedId = state.selectedId;

    for (var i = 0; i < state.edges.length; i++) {
      var edge = state.edges[i];
      var src = state.nodeMap[edge.sourceId];
      var dst = state.nodeMap[edge.targetId];
      if (!src || !dst) continue;

      var highlighted = selectedId && (edge.sourceId === selectedId || edge.targetId === selectedId);
      var dimmed = selectedId && !highlighted;

      var mx = (src.x + dst.x) * 0.5;
      var my = (src.y + dst.y) * 0.5;
      var mz = (src.z + dst.z) * 0.5;
      var dx = dst.x - src.x;
      var dz = dst.z - src.z;
      var chord = Math.hypot(dx, dz) || 1;
      var bendSign = edge.phase > 0.5 ? 1 : -1;
      var perpX = (-dz / chord) * Math.min(26, chord * 0.14) * bendSign;
      var perpZ = (dx / chord) * Math.min(26, chord * 0.14) * bendSign;
      var archY = state.modeBlend * Math.min(34, chord * 0.18);

      var cp = projectPoint(
        mx + perpX,
        my + archY,
        mz + perpZ,
        cam.yaw,
        cam.pitch,
        state.modeBlend,
        cam.zoom,
        cam.panX,
        cam.panY
      );

      var rgb = dst.rgb || [56, 189, 248];
      var baseAlpha = edge.isRunning
        ? (isLight ? 0.68 : 0.72)
        : (isLight ? 0.34 : 0.36);
      if (highlighted) baseAlpha = Math.min(0.95, baseAlpha + 0.28);
      if (dimmed) baseAlpha *= 0.28;

      var grad = ctx.createLinearGradient(src.sx, src.sy, dst.sx, dst.sy);
      grad.addColorStop(0, rgba(src.rgb || rgb, baseAlpha * 0.58));
      grad.addColorStop(1, rgba(rgb, baseAlpha));

      ctx.beginPath();
      ctx.moveTo(src.sx, src.sy);
      ctx.quadraticCurveTo(cp.sx, cp.sy, dst.sx, dst.sy);
      ctx.strokeStyle = grad;
      ctx.lineWidth = (edge.isRunning || highlighted ? 1.85 : 1.15) * Math.max(0.7, Math.min(1.45, (src.scale + dst.scale) * 0.5));
      ctx.stroke();

      var screenChord = Math.hypot(dst.sx - src.sx, dst.sy - src.sy);
      if (screenChord > src.screenR + dst.screenR + 12) {
        var backoff = (dst.screenR + 5) / screenChord;
        var tipT = Math.max(0.55, Math.min(0.96, 1 - backoff));
        var tip = quadPoint(src.sx, src.sy, cp.sx, cp.sy, dst.sx, dst.sy, tipT);
        var tan = quadTangent(src.sx, src.sy, cp.sx, cp.sy, dst.sx, dst.sy, tipT);
        var ang = Math.atan2(tan.y, tan.x);
        var arrowLen = Math.max(5.5, Math.min(9.5, 6.8 * dst.scale));
        var arrowSpread = 0.48;

        ctx.beginPath();
        ctx.moveTo(tip.x, tip.y);
        ctx.lineTo(tip.x - Math.cos(ang - arrowSpread) * arrowLen, tip.y - Math.sin(ang - arrowSpread) * arrowLen);
        ctx.lineTo(tip.x - Math.cos(ang + arrowSpread) * arrowLen, tip.y - Math.sin(ang + arrowSpread) * arrowLen);
        ctx.closePath();
        ctx.fillStyle = rgba(rgb, Math.min(0.96, baseAlpha + 0.16));
        ctx.fill();
      }

      if ((edge.isRunning || highlighted) && !dimmed && !prefersReducedMotion) {
        var pulseCount = edge.isRunning ? 2 : 1;
        var speed = edge.isRunning ? 0.58 : 0.3;
        ctx.save();
        if (!isLight) ctx.globalCompositeOperation = "lighter";
        for (var p = 0; p < pulseCount; p++) {
          var t = (nowSec * speed + edge.phase + p / pulseCount) % 1;
          var pt = quadPoint(src.sx, src.sy, cp.sx, cp.sy, dst.sx, dst.sy, t);
          var tailT = Math.max(0, t - 0.085);
          var tailPt = quadPoint(src.sx, src.sy, cp.sx, cp.sy, dst.sx, dst.sy, tailT);

          var trailGrad = ctx.createLinearGradient(tailPt.x, tailPt.y, pt.x, pt.y);
          trailGrad.addColorStop(0, rgba(rgb, 0));
          trailGrad.addColorStop(1, rgba(rgb, isLight ? 0.85 : 0.92));
          ctx.beginPath();
          ctx.moveTo(tailPt.x, tailPt.y);
          ctx.lineTo(pt.x, pt.y);
          ctx.strokeStyle = trailGrad;
          ctx.lineWidth = Math.max(1.8, 2.4 * dst.scale);
          ctx.lineCap = "round";
          ctx.stroke();

          var sparkR = Math.max(2.2, 3.1 * dst.scale);
          var sparkGlow = ctx.createRadialGradient(pt.x, pt.y, 0, pt.x, pt.y, sparkR * 2.6);
          sparkGlow.addColorStop(0, isLight ? rgba(rgb, 0.95) : "rgba(255,255,255,0.96)");
          sparkGlow.addColorStop(0.4, rgba(rgb, isLight ? 0.55 : 0.72));
          sparkGlow.addColorStop(1, rgba(rgb, 0));
          ctx.fillStyle = sparkGlow;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, sparkR * 2.6, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      if (highlighted) {
        connectedToSelected[edge.sourceId] = true;
        connectedToSelected[edge.targetId] = true;
      }
    }
  }

  function traceHexPath(x, y, r) {
    ctx.beginPath();
    for (var i = 0; i < 6; i++) {
      var a = -Math.PI * 0.5 + (i * Math.PI) / 3;
      var vx = x + Math.cos(a) * r;
      var vy = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
  }

  function traceDiamondPath(x, y, r) {
    ctx.beginPath();
    ctx.moveTo(x, y - r * 1.16);
    ctx.lineTo(x + r * 1.06, y);
    ctx.lineTo(x, y + r * 1.16);
    ctx.lineTo(x - r * 1.06, y);
    ctx.closePath();
  }

  function drawNode(node, nowSec, isSelected, isDimmed) {
    var isLight = state.themeMode === "light";
    var rgb = node.rgb || [56, 189, 248];
    var x = node.sx;
    var y = node.sy;
    var r = node.screenR;
    var alpha = isDimmed ? 0.34 : 1;
    var depthFade = state.modeBlend > 0.05
      ? Math.max(0.58, Math.min(1, 0.84 + (node.persp - 0.85) * 0.55))
      : 1;
    alpha *= depthFade;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (node.status === "running" && !prefersReducedMotion) {
      for (var w = 0; w < 2; w++) {
        var pulse = (nowSec * 0.52 + node.seed + w * 0.5) % 1;
        var ringR = r * (1.08 + pulse * 1.9);
        var ringAlpha = Math.pow(1 - pulse, 1.75) * (isLight ? 0.55 : 0.68);
        ctx.beginPath();
        ctx.arc(x, y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = rgba(rgb, ringAlpha);
        ctx.lineWidth = Math.max(1, 1.7 * (1 - pulse * 0.45));
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(nowSec * 1.15 + node.seed * 6);
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.38, 0, Math.PI * 0.68);
      ctx.strokeStyle = rgba(rgb, isLight ? 0.62 : 0.78);
      ctx.lineWidth = 1.4;
      ctx.lineCap = "round";
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.38, Math.PI, Math.PI * 1.68);
      ctx.stroke();
      ctx.restore();
    }

    var glowMult = isSelected ? 3.2 : node.status === "running" ? 2.7 : 2.15;
    ctx.save();
    if (!isLight) ctx.globalCompositeOperation = "lighter";
    var glowGrad = ctx.createRadialGradient(x, y, r * 0.15, x, y, r * glowMult);
    if (isLight) {
      glowGrad.addColorStop(0, rgba(rgb, isSelected ? 0.36 : 0.24));
      glowGrad.addColorStop(0.55, rgba(rgb, 0.09));
      glowGrad.addColorStop(1, rgba(rgb, 0));
    } else {
      glowGrad.addColorStop(0, rgba(rgb, isSelected ? 0.68 : 0.48));
      glowGrad.addColorStop(0.45, rgba(rgb, 0.18));
      glowGrad.addColorStop(1, rgba(rgb, 0));
    }
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(x, y, r * glowMult, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    var coreGrad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.32, r * 0.08, x, y, r * 1.15);
    if (isLight) {
      coreGrad.addColorStop(0, "#ffffff");
      coreGrad.addColorStop(0.32, rgba(rgb, 0.92));
      coreGrad.addColorStop(1, rgba([Math.round(rgb[0] * 0.62), Math.round(rgb[1] * 0.62), Math.round(rgb[2] * 0.62)], 0.98));
    } else {
      coreGrad.addColorStop(0, "rgba(255,255,255,0.94)");
      coreGrad.addColorStop(0.28, rgba(rgb, 0.96));
      coreGrad.addColorStop(1, rgba([Math.round(rgb[0] * 0.32), Math.round(rgb[1] * 0.32), Math.round(rgb[2] * 0.4)], 0.96));
    }

    if (node.kind === "hub") {
      traceHexPath(x, y, r);
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.2 : 1.5;
      ctx.strokeStyle = isLight ? rgba(rgb, 0.9) : "rgba(240, 249, 255, 0.85)";
      ctx.stroke();

      traceHexPath(x, y, r * 0.62);
      ctx.lineWidth = 1;
      ctx.strokeStyle = isLight ? "rgba(255,255,255,0.75)" : "rgba(255,255,255,0.48)";
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x, y, Math.max(2.4, r * 0.2), 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    } else if (node.kind === "workflow") {
      traceDiamondPath(x, y, r);
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2 : 1.35;
      ctx.strokeStyle = isLight ? rgba(rgb, 0.92) : "rgba(241, 245, 249, 0.78)";
      ctx.stroke();

      traceDiamondPath(x, y, r * 0.56);
      ctx.lineWidth = 0.95;
      ctx.strokeStyle = "rgba(255,255,255,0.52)";
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = coreGrad;
      ctx.fill();
      ctx.lineWidth = isSelected ? 2 : 1.25;
      ctx.strokeStyle = isLight ? rgba(rgb, 0.88) : "rgba(248, 250, 252, 0.7)";
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(x - r * 0.3, y - r * 0.32, Math.max(1.5, r * 0.26), 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.52)";
      ctx.fill();
    }

    if (node.status === "failed") {
      ctx.beginPath();
      ctx.arc(x, y, r + 3.5, 0, Math.PI * 2);
      ctx.strokeStyle = isLight ? "rgba(225,29,72,0.75)" : "rgba(251,113,133,0.85)";
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }

    if (isSelected) {
      var retR = r * 1.62;
      var spin = prefersReducedMotion ? 0 : nowSec * 0.55;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(spin);
      ctx.strokeStyle = isLight ? "#0284c7" : "#e0f2fe";
      ctx.lineWidth = 1.7;
      ctx.lineCap = "round";
      for (var b = 0; b < 4; b++) {
        var ba = b * Math.PI * 0.5 + 0.26;
        ctx.beginPath();
        ctx.arc(0, 0, retR, ba, ba + 0.44);
        ctx.stroke();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  function truncateLabel(text, maxWidth) {
    if (!text) return "";
    if (ctx.measureText(text).width <= maxWidth) return text;
    var lo = 1;
    var hi = text.length;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(text.slice(0, mid) + "\\u2026").width <= maxWidth) lo = mid;
      else hi = mid - 1;
    }
    return text.slice(0, lo) + "\\u2026";
  }

  function roundedRectPath(x, y, w, h, radius) {
    var rad = Math.min(radius, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function drawLabels(sortedFrontToBack, connectedToSelected) {
    var isLight = state.themeMode === "light";
    var selectedId = state.selectedId;
    var placedBoxes = [];
    var margin = 4;
    var topClear = 48;
    var bottomClear = selectedId ? 116 : 16;

    var prioritized = sortedFrontToBack.slice().sort(function (a, b) {
      var pa = a.id === selectedId ? 4 : a.kind === "hub" ? 3 : a.status === "running" ? 2 : 1;
      var pb = b.id === selectedId ? 4 : b.kind === "hub" ? 3 : b.status === "running" ? 2 : 1;
      if (pa !== pb) return pb - pa;
      return b.depth - a.depth;
    });

    ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", Roboto, sans-serif';
    ctx.textBaseline = "middle";

    for (var i = 0; i < prioritized.length; i++) {
      var node = prioritized[i];
      if (!node.label) continue;
      if (node.sx < -80 || node.sx > state.width + 80 || node.sy < -40 || node.sy > state.height + 40) {
        continue;
      }

      var isSelected = node.id === selectedId;
      var isDimmed = selectedId && !isSelected && !connectedToSelected[node.id];
      var maxTextW = isSelected ? 176 : 132;
      var text = truncateLabel(node.label, maxTextW);
      var textW = ctx.measureText(text).width;
      var pillW = textW + 22;
      var pillH = 21;

      var candidates = [
        { x: node.sx - pillW * 0.5, y: node.sy + node.screenR + 8 },
        { x: node.sx - pillW * 0.5, y: node.sy - node.screenR - 8 - pillH },
        { x: node.sx + node.screenR + 9, y: node.sy - pillH * 0.5 },
        { x: node.sx - node.screenR - 9 - pillW, y: node.sy - pillH * 0.5 }
      ];

      var chosen = null;
      for (var c = 0; c < candidates.length; c++) {
        var box = {
          x: Math.max(8, Math.min(state.width - pillW - 8, candidates[c].x)),
          y: Math.max(topClear, Math.min(state.height - pillH - bottomClear, candidates[c].y)),
          w: pillW,
          h: pillH
        };
        var overlaps = false;
        if (!isSelected) {
          for (var p = 0; p < placedBoxes.length; p++) {
            var o = placedBoxes[p];
            if (
              box.x < o.x + o.w + margin &&
              box.x + box.w + margin > o.x &&
              box.y < o.y + o.h + margin &&
              box.y + box.h + margin > o.y
            ) {
              overlaps = true;
              break;
            }
          }
        }
        if (!overlaps) {
          chosen = box;
          break;
        }
      }

      if (!chosen) continue;
      placedBoxes.push(chosen);

      var depthAlpha = state.modeBlend > 0.05
        ? Math.max(0.55, Math.min(1, 0.8 + (node.persp - 0.82) * 0.55))
        : 1;
      var alpha = (isDimmed ? 0.34 : 0.96) * depthAlpha;

      ctx.save();
      ctx.globalAlpha = alpha;
      roundedRectPath(chosen.x, chosen.y, chosen.w, chosen.h, 999);
      ctx.fillStyle = isSelected
        ? (isLight ? "rgba(255,255,255,0.96)" : "rgba(15,23,42,0.94)")
        : (isLight ? "rgba(255,255,255,0.84)" : "rgba(8,13,28,0.78)");
      ctx.fill();
      ctx.lineWidth = isSelected ? 1.25 : 0.85;
      ctx.strokeStyle = isSelected
        ? rgba(node.rgb, 0.8)
        : (isLight ? "rgba(15,23,42,0.12)" : "rgba(148,163,184,0.24)");
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(chosen.x + 9.5, chosen.y + chosen.h * 0.5, 3, 0, Math.PI * 2);
      ctx.fillStyle = rgba(node.rgb, 1);
      ctx.fill();

      ctx.fillStyle = isLight ? "#0f172a" : "#f1f5f9";
      ctx.fillText(text, chosen.x + 16, chosen.y + chosen.h * 0.5 + 0.5);
      ctx.restore();
    }
  }

  function hasRunningActivity() {
    if (state.summary.running > 0) return true;
    for (var i = 0; i < state.nodes.length; i++) {
      if (state.nodes[i].status === "running") return true;
    }
    for (var j = 0; j < state.edges.length; j++) {
      if (state.edges[j].isRunning) return true;
    }
    return false;
  }

  function needsHighFps() {
    var cam = state.camera;
    if (pointers.size > 0) return true;
    if (cam.animatingCamera) return true;
    if (Math.abs(cam.vYaw) > 0.0001 || Math.abs(cam.vPitch) > 0.0001) return true;
    if (Math.abs(cam.vPanX) > 0.08 || Math.abs(cam.vPanY) > 0.08) return true;
    if (Math.abs(state.modeBlend - (state.mode === "3d" ? 1 : 0)) > 0.002) return true;
    if (state.simEnergy >= 0.0015) return true;
    if (!prefersReducedMotion && hasRunningActivity()) return true;
    if (!prefersReducedMotion && state.selectedId !== null) return true;
    return false;
  }

  function renderFrame(nowMs) {
    resize();
    if (state.width < 8 || state.height < 8) return;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    var nowSec = nowMs * 0.001;

    drawBackdrop(nowSec);
    drawPolarHorizon();

    var cam = state.camera;
    var nodes = state.nodes;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var p = projectPoint(n.x, n.y, n.z, cam.yaw, cam.pitch, state.modeBlend, cam.zoom, cam.panX, cam.panY);
      n.sx = p.sx;
      n.sy = p.sy;
      n.depth = p.depth;
      n.scale = p.scale;
      n.persp = p.persp;
      var baseR = n.kind === "hub" ? 20 : n.kind === "workflow" ? 14.5 : 11.5;
      n.screenR = Math.max(5.5, Math.min(34, baseR * Math.pow(p.scale, 0.85)));
    }

    var connectedToSelected = Object.create(null);
    if (state.selectedId) connectedToSelected[state.selectedId] = true;
    drawEdges(nowSec, connectedToSelected);

    var backToFront = nodes.slice().sort(function (a, b) {
      return a.depth - b.depth;
    });
    for (var j = 0; j < backToFront.length; j++) {
      var node = backToFront[j];
      var isSel = node.id === state.selectedId;
      var isDim = !!state.selectedId && !isSel && !connectedToSelected[node.id];
      drawNode(node, nowSec, isSel, isDim);
    }

    drawLabels(backToFront.slice().reverse(), connectedToSelected);
  }

  var rafId = 0;
  var idleTimer = 0;
  var lastTime = 0;

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
  }

  function tick(nowMs) {
    rafId = 0;
    if (document.hidden) return;
    var dt = lastTime ? Math.min(0.033, Math.max(0.001, (nowMs - lastTime) * 0.001)) : 0.016;
    lastTime = nowMs;

    stepSimulation(dt);
    renderFrame(nowMs);

    if (needsHighFps()) {
      rafId = requestAnimationFrame(tick);
    } else if (!prefersReducedMotion) {
      // Pace ambient starfield twinkle at ~12fps when settled to avoid pegging high-refresh GPUs.
      idleTimer = setTimeout(function () {
        idleTimer = 0;
        if (!document.hidden && !rafId) {
          lastTime = performance.now();
          rafId = requestAnimationFrame(tick);
        }
      }, 84);
    }
  }

  function wake() {
    if (document.hidden) return;
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    }
    if (!rafId) {
      lastTime = performance.now();
      rafId = requestAnimationFrame(tick);
    }
  }

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      stopLoop();
    } else {
      wake();
    }
  });

  renderLayoutIcon();
  resize();
  wake();
  requestAnimationFrame(function () {
    postToHost({ type: "ready" });
  });
})();`;

export function buildSubagentGraphHtml(): string {
  return `<!doctype html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; connect-src 'none'; font-src 'none'; frame-src 'none'; object-src 'none';">
<style>${SUBAGENT_GRAPH_STYLES}</style>
</head>
<body>
<canvas id="stage"></canvas>
<div class="hud-top-left">
  <div id="count-pill" class="count-pill">
    <span id="count-dot" class="count-dot"></span>
    <span id="count-text"></span>
  </div>
</div>
<div class="hud-top-right">
  <div class="pill-group" role="toolbar">
    <button id="btn-2d" class="pill-btn" type="button">2D</button>
    <button id="btn-3d" class="pill-btn active" type="button">3D</button>
    <span class="pill-divider"></span>
    <button id="btn-layout" class="pill-btn action" type="button">
      <span id="layout-icon"></span>
      <span id="layout-label"></span>
      <span class="layout-dots" aria-hidden="true">
        <span id="ldot-0" class="layout-dot on"></span>
        <span id="ldot-1" class="layout-dot"></span>
        <span id="ldot-2" class="layout-dot"></span>
      </span>
    </button>
    <span class="pill-divider"></span>
    <button id="btn-fit" class="pill-btn action" type="button">
      <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.5 6V3.5A1 1 0 0 1 3.5 2.5H6"/>
        <path d="M10 2.5h2.5a1 1 0 0 1 1 1V6"/>
        <path d="M13.5 10v2.5a1 1 0 0 1-1 1H10"/>
        <path d="M6 13.5H3.5a1 1 0 0 1-1-1V10"/>
      </svg>
      <span id="fit-label"></span>
    </button>
  </div>
</div>
<div id="empty-overlay" class="empty-overlay">
  <div id="empty-card" class="empty-card"></div>
</div>
<div id="inspector" class="inspector" role="region">
  <div class="insp-head">
    <span id="insp-dot" class="insp-dot"></span>
    <div id="insp-title" class="insp-title"></div>
    <button id="insp-close" class="insp-close" type="button" aria-label="×">
      <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8"/>
      </svg>
    </button>
  </div>
  <div id="insp-meta" class="insp-meta"></div>
  <div id="insp-preview" class="insp-preview"></div>
  <div id="insp-actions" class="insp-actions"></div>
</div>
<script>${SUBAGENT_GRAPH_SCRIPT}</script>
</body>
</html>`;
}
