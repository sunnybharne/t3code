import { msg } from "gt-i18n";

export type SubagentGraphThemeId =
  | "quantum-cyan"
  | "nebula-violet"
  | "solaris-amber"
  | "emerald-matrix"
  | "crimson-neon"
  | "arctic-aurora"
  | "monochrome-holo"
  | "t3-adaptive";

export type SubagentGraphLayoutMode =
  | "constellation"
  | "orbital"
  | "galaxy"
  | "helix"
  | "solar"
  | "sphere";

export type SubagentGraphColorMode = "status" | "clusters" | "recency" | "activity";

export interface SubagentGraphThemePalette {
  readonly id: SubagentGraphThemeId;
  readonly name: string;
  readonly description: string;
  readonly isLight: boolean;
  readonly bgTop: string;
  readonly bgBottom: string;
  readonly bgRadial: string;
  readonly gridColor: string;
  readonly nodeDefault: string;
  readonly nodeActive: string;
  readonly nodeRunning: string;
  readonly nodeDone: string;
  readonly nodeFailed: string;
  readonly nodeStopped: string;
  readonly nodeIncoming: string;
  readonly nodeCluster: string;
  readonly nodeWorkflow: string;
  readonly linkDefault: string;
  readonly linkHighlight: string;
  readonly pulseColor: string;
  readonly labelColor: string;
  readonly labelDimColor: string;
  readonly hudBg: string;
  readonly hudBorder: string;
  readonly accent: string;
  readonly clusterPalette: readonly string[];
}

export interface SubagentGraphSettings {
  readonly is3d: boolean;
  readonly layoutMode: SubagentGraphLayoutMode;
  readonly colorMode: SubagentGraphColorMode;
  readonly themeId: SubagentGraphThemeId;
  readonly showClusterNebulae: boolean;
  readonly animatePulses: boolean;
  readonly adaptivePulses: boolean;
  readonly showWaveLinks: boolean;
  readonly showArrows: boolean;
  readonly showStarfield: boolean;
  readonly showHubRings: boolean;
  readonly customNodeShapes: boolean;
  readonly avoidLabelOverlap: boolean;
  readonly showClusterNodes: boolean;
  readonly autoOrbit3d: boolean;
  readonly followActive: boolean;
  readonly showBackgroundGrid: boolean;
  readonly showClusterLabels: boolean;
  readonly twoHopHover: boolean;
  readonly curvedLinks: boolean;
  readonly glowIntensity: number;
  readonly nodeScale: number;
  readonly pulseSpeed: number;
  readonly pulseDensity: number;
  readonly linkOpacity: number;
  readonly repulsionForce: number;
  readonly linkDistance: number;
  readonly centerGravity: number;
  readonly physicsDamping: number;
  readonly clusterStrength: number;
  readonly fov3d: number;
  readonly depthFog3d: number;
  readonly labelFadeZoom: number;
  readonly arrowSize: number;
}

export interface SubagentGraphRgb {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

type RawSubagentGraphSettings = Partial<Record<keyof SubagentGraphSettings, unknown>>;

const COLOR_CACHE_MAX = 512;
const FALLBACK_RGB: SubagentGraphRgb = { r: 148, g: 163, b: 184 };
const STRICT_NUMBER_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/;
const HEX_COLOR_PATTERN = /^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

const colorCache = new Map<string, SubagentGraphRgb>();

export const SUBAGENT_GRAPH_THEMES: Record<SubagentGraphThemeId, SubagentGraphThemePalette> = {
  "nebula-violet": {
    id: "nebula-violet",
    name: "Nebula Violet",
    description: msg("Deep cosmic amethyst sky with cyan energy hubs and golden completions"),
    isLight: false,
    bgTop: "#070410",
    bgBottom: "#110820",
    bgRadial: "rgba(192, 132, 252, 0.10)",
    gridColor: "rgba(192, 132, 252, 0.075)",
    nodeDefault: "#c084fc",
    nodeActive: "#38bdf8",
    nodeRunning: "#22d3ee",
    nodeDone: "#d4b45c",
    nodeFailed: "#f43f5e",
    nodeStopped: "#fb923c",
    nodeIncoming: "#38bdf8",
    nodeCluster: "#c084fc",
    nodeWorkflow: "#f472b6",
    linkDefault: "#818cf8",
    linkHighlight: "#38bdf8",
    pulseColor: "#f0f9ff",
    labelColor: "#f3e8ff",
    labelDimColor: "#8b7aa8",
    hudBg: "rgba(13, 8, 26, 0.78)",
    hudBorder: "rgba(192, 132, 252, 0.28)",
    accent: "#d946ef",
    clusterPalette: [
      "#38bdf8",
      "#eab308",
      "#d946ef",
      "#22d3ee",
      "#f472b6",
      "#a78bfa",
      "#34d399",
      "#fb923c",
    ],
  },
  "quantum-cyan": {
    id: "quantum-cyan",
    name: "Quantum Cyan",
    description: msg("Deep obsidian sapphire void illuminated by electric cyan signal beams"),
    isLight: false,
    bgTop: "#030812",
    bgBottom: "#081629",
    bgRadial: "rgba(34, 211, 238, 0.11)",
    gridColor: "rgba(56, 189, 248, 0.08)",
    nodeDefault: "#38bdf8",
    nodeActive: "#22d3ee",
    nodeRunning: "#06b6d4",
    nodeDone: "#34d399",
    nodeFailed: "#fb7185",
    nodeStopped: "#fbbf24",
    nodeIncoming: "#818cf8",
    nodeCluster: "#67e8f9",
    nodeWorkflow: "#a78bfa",
    linkDefault: "#0ea5e9",
    linkHighlight: "#67e8f9",
    pulseColor: "#ecfeff",
    labelColor: "#e0f2fe",
    labelDimColor: "#64748b",
    hudBg: "rgba(5, 14, 28, 0.80)",
    hudBorder: "rgba(56, 189, 248, 0.28)",
    accent: "#22d3ee",
    clusterPalette: [
      "#22d3ee",
      "#818cf8",
      "#34d399",
      "#38bdf8",
      "#f472b6",
      "#fbbf24",
      "#a78bfa",
      "#2dd4bf",
    ],
  },
  "solaris-amber": {
    id: "solaris-amber",
    name: "Solaris Amber",
    description: msg("Warm stellar corona with molten gold flares and copper orbits"),
    isLight: false,
    bgTop: "#0e0803",
    bgBottom: "#1d1106",
    bgRadial: "rgba(245, 158, 11, 0.11)",
    gridColor: "rgba(251, 191, 36, 0.075)",
    nodeDefault: "#f59e0b",
    nodeActive: "#fde047",
    nodeRunning: "#fb923c",
    nodeDone: "#84cc16",
    nodeFailed: "#ef4444",
    nodeStopped: "#f97316",
    nodeIncoming: "#38bdf8",
    nodeCluster: "#fbbf24",
    nodeWorkflow: "#e879f9",
    linkDefault: "#d97706",
    linkHighlight: "#fde047",
    pulseColor: "#fefce8",
    labelColor: "#fef3c7",
    labelDimColor: "#a88766",
    hudBg: "rgba(22, 13, 5, 0.80)",
    hudBorder: "rgba(245, 158, 11, 0.28)",
    accent: "#f59e0b",
    clusterPalette: [
      "#fbbf24",
      "#fb923c",
      "#f43f5e",
      "#a3e635",
      "#38bdf8",
      "#facc15",
      "#e879f9",
      "#2dd4bf",
    ],
  },
  "emerald-matrix": {
    id: "emerald-matrix",
    name: "Emerald Matrix",
    description: msg("Phosphor green digital rain over deep obsidian terminal blackness"),
    isLight: false,
    bgTop: "#020a05",
    bgBottom: "#05190d",
    bgRadial: "rgba(16, 185, 129, 0.11)",
    gridColor: "rgba(52, 211, 153, 0.08)",
    nodeDefault: "#10b981",
    nodeActive: "#4ade80",
    nodeRunning: "#2dd4bf",
    nodeDone: "#a3e635",
    nodeFailed: "#f43f5e",
    nodeStopped: "#f59e0b",
    nodeIncoming: "#22d3ee",
    nodeCluster: "#34d399",
    nodeWorkflow: "#818cf8",
    linkDefault: "#059669",
    linkHighlight: "#6ee7b7",
    pulseColor: "#ecfdf5",
    labelColor: "#d1fae5",
    labelDimColor: "#5b8a72",
    hudBg: "rgba(4, 17, 10, 0.82)",
    hudBorder: "rgba(52, 211, 153, 0.28)",
    accent: "#10b981",
    clusterPalette: [
      "#34d399",
      "#4ade80",
      "#2dd4bf",
      "#a3e635",
      "#22d3ee",
      "#fbbf24",
      "#818cf8",
      "#fb7185",
    ],
  },
  "crimson-neon": {
    id: "crimson-neon",
    name: "Crimson Neon",
    description: msg(
      "High-contrast synthwave crimson void with neon magenta and laser cyan pulses",
    ),
    isLight: false,
    bgTop: "#110409",
    bgBottom: "#220814",
    bgRadial: "rgba(244, 63, 94, 0.11)",
    gridColor: "rgba(251, 113, 133, 0.075)",
    nodeDefault: "#fb7185",
    nodeActive: "#f43f5e",
    nodeRunning: "#22d3ee",
    nodeDone: "#34d399",
    nodeFailed: "#ef4444",
    nodeStopped: "#fb923c",
    nodeIncoming: "#e879f9",
    nodeCluster: "#f472b6",
    nodeWorkflow: "#a78bfa",
    linkDefault: "#e11d48",
    linkHighlight: "#fda4af",
    pulseColor: "#fff1f2",
    labelColor: "#ffe4e6",
    labelDimColor: "#9f6d7d",
    hudBg: "rgba(24, 6, 14, 0.82)",
    hudBorder: "rgba(244, 63, 94, 0.30)",
    accent: "#f43f5e",
    clusterPalette: [
      "#fb7185",
      "#e879f9",
      "#22d3ee",
      "#fb923c",
      "#f472b6",
      "#facc15",
      "#a78bfa",
      "#34d399",
    ],
  },
  "arctic-aurora": {
    id: "arctic-aurora",
    name: "Arctic Aurora",
    description: msg("Glacial polar twilight lit by aurora borealis mint, ice blue, and lavender"),
    isLight: false,
    bgTop: "#040c16",
    bgBottom: "#0a1d2e",
    bgRadial: "rgba(45, 212, 191, 0.11)",
    gridColor: "rgba(125, 211, 252, 0.075)",
    nodeDefault: "#7dd3fc",
    nodeActive: "#2dd4bf",
    nodeRunning: "#38bdf8",
    nodeDone: "#6ee7b7",
    nodeFailed: "#fb7185",
    nodeStopped: "#fcd34d",
    nodeIncoming: "#a5b4fc",
    nodeCluster: "#99f6e4",
    nodeWorkflow: "#c4b5fd",
    linkDefault: "#38bdf8",
    linkHighlight: "#99f6e4",
    pulseColor: "#f0fdfa",
    labelColor: "#e0f2fe",
    labelDimColor: "#7696b0",
    hudBg: "rgba(6, 20, 34, 0.80)",
    hudBorder: "rgba(45, 212, 191, 0.28)",
    accent: "#2dd4bf",
    clusterPalette: [
      "#2dd4bf",
      "#7dd3fc",
      "#a5b4fc",
      "#6ee7b7",
      "#c4b5fd",
      "#67e8f9",
      "#f9a8d4",
      "#fde68a",
    ],
  },
  "monochrome-holo": {
    id: "monochrome-holo",
    name: "Monochrome Holo",
    description: msg("Precision silver-white holographic telemetry on deep carbon glass"),
    isLight: false,
    bgTop: "#07080a",
    bgBottom: "#12151a",
    bgRadial: "rgba(226, 232, 240, 0.08)",
    gridColor: "rgba(148, 163, 184, 0.08)",
    nodeDefault: "#cbd5e1",
    nodeActive: "#f8fafc",
    nodeRunning: "#94a3b8",
    nodeDone: "#e2e8f0",
    nodeFailed: "#f87171",
    nodeStopped: "#fbbf24",
    nodeIncoming: "#93c5fd",
    nodeCluster: "#e2e8f0",
    nodeWorkflow: "#c4b5fd",
    linkDefault: "#64748b",
    linkHighlight: "#f1f5f9",
    pulseColor: "#ffffff",
    labelColor: "#f1f5f9",
    labelDimColor: "#7c8a9e",
    hudBg: "rgba(12, 14, 18, 0.82)",
    hudBorder: "rgba(203, 213, 225, 0.24)",
    accent: "#e2e8f0",
    clusterPalette: [
      "#f8fafc",
      "#cbd5e1",
      "#94a3b8",
      "#e2e8f0",
      "#bae6fd",
      "#ddd6fe",
      "#bbf7d0",
      "#fecdd3",
    ],
  },
  "t3-adaptive": {
    id: "t3-adaptive",
    name: msg("Adaptive"),
    description: msg("Matches the active T3 Code light or dark theme"),
    isLight: false,
    bgTop: "#0b0d12",
    bgBottom: "#131722",
    bgRadial: "rgba(96, 165, 250, 0.10)",
    gridColor: "rgba(148, 163, 184, 0.08)",
    nodeDefault: "#93c5fd",
    nodeActive: "#60a5fa",
    nodeRunning: "#38bdf8",
    nodeDone: "#34d399",
    nodeFailed: "#f87171",
    nodeStopped: "#fbbf24",
    nodeIncoming: "#a78bfa",
    nodeCluster: "#60a5fa",
    nodeWorkflow: "#f472b6",
    linkDefault: "#64748b",
    linkHighlight: "#60a5fa",
    pulseColor: "#eff6ff",
    labelColor: "#e2e8f0",
    labelDimColor: "#94a3b8",
    hudBg: "rgba(15, 19, 28, 0.82)",
    hudBorder: "rgba(148, 163, 184, 0.26)",
    accent: "#60a5fa",
    clusterPalette: [
      "#60a5fa",
      "#a78bfa",
      "#34d399",
      "#fbbf24",
      "#f472b6",
      "#38bdf8",
      "#fb923c",
      "#2dd4bf",
    ],
  },
};

export const SUBAGENT_GRAPH_THEME_LIST: readonly SubagentGraphThemePalette[] = [
  SUBAGENT_GRAPH_THEMES["nebula-violet"],
  SUBAGENT_GRAPH_THEMES["quantum-cyan"],
  SUBAGENT_GRAPH_THEMES["solaris-amber"],
  SUBAGENT_GRAPH_THEMES["emerald-matrix"],
  SUBAGENT_GRAPH_THEMES["crimson-neon"],
  SUBAGENT_GRAPH_THEMES["arctic-aurora"],
  SUBAGENT_GRAPH_THEMES["monochrome-holo"],
  SUBAGENT_GRAPH_THEMES["t3-adaptive"],
];

export const DEFAULT_SUBAGENT_GRAPH_SETTINGS: SubagentGraphSettings = {
  is3d: true,
  layoutMode: "constellation",
  colorMode: "status",
  themeId: "nebula-violet",
  showClusterNebulae: true,
  animatePulses: true,
  adaptivePulses: true,
  showWaveLinks: true,
  showArrows: true,
  showStarfield: true,
  showHubRings: true,
  customNodeShapes: true,
  avoidLabelOverlap: true,
  showClusterNodes: true,
  autoOrbit3d: true,
  followActive: true,
  showBackgroundGrid: true,
  showClusterLabels: true,
  twoHopHover: true,
  curvedLinks: true,
  glowIntensity: 1.35,
  nodeScale: 1.12,
  pulseSpeed: 1.1,
  pulseDensity: 2,
  linkOpacity: 0.48,
  repulsionForce: 1,
  linkDistance: 195,
  centerGravity: 0.028,
  physicsDamping: 0.84,
  clusterStrength: 0.24,
  fov3d: 740,
  depthFog3d: 0.38,
  labelFadeZoom: 0.35,
  arrowSize: 1.12,
};

const VALID_THEME_IDS: ReadonlySet<string> = new Set<SubagentGraphThemeId>([
  "quantum-cyan",
  "nebula-violet",
  "solaris-amber",
  "emerald-matrix",
  "crimson-neon",
  "arctic-aurora",
  "monochrome-holo",
  "t3-adaptive",
]);

const VALID_LAYOUT_MODES: ReadonlySet<string> = new Set<SubagentGraphLayoutMode>([
  "constellation",
  "orbital",
  "galaxy",
  "helix",
  "solar",
  "sphere",
]);

const VALID_COLOR_MODES: ReadonlySet<string> = new Set<SubagentGraphColorMode>([
  "status",
  "clusters",
  "recency",
  "activity",
]);

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function clampByte(value: number): number {
  return Math.round(clamp(value, 0, 255));
}

function byteToHex(value: number): string {
  return clampByte(value).toString(16).padStart(2, "0");
}

export function rgbToHex(rgb: SubagentGraphRgb): string {
  return `#${byteToHex(rgb.r)}${byteToHex(rgb.g)}${byteToHex(rgb.b)}`;
}

export function relativeLuminance(rgb: SubagentGraphRgb): number {
  return (0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b) / 255;
}

function parseStrictNumber(token: string): number | null {
  if (!STRICT_NUMBER_PATTERN.test(token)) return null;
  const value = Number(token);
  return Number.isFinite(value) ? value : null;
}

function parseRgbChannel(token: string): number | null {
  if (token.endsWith("%")) {
    const pct = parseStrictNumber(token.slice(0, -1));
    return pct === null ? null : clampByte((pct / 100) * 255);
  }
  const num = parseStrictNumber(token);
  return num === null ? null : clampByte(num);
}

function parseAlphaToken(token: string): boolean {
  if (token.endsWith("%")) {
    return parseStrictNumber(token.slice(0, -1)) !== null;
  }
  return parseStrictNumber(token) !== null;
}

function parseHueRadians(token: string): number | null {
  if (token === "none") return 0;
  if (token.endsWith("deg")) {
    const deg = parseStrictNumber(token.slice(0, -3));
    return deg === null ? null : (deg * Math.PI) / 180;
  }
  if (token.endsWith("rad")) {
    return parseStrictNumber(token.slice(0, -3));
  }
  if (token.endsWith("grad")) {
    const grad = parseStrictNumber(token.slice(0, -4));
    return grad === null ? null : (grad * Math.PI) / 200;
  }
  if (token.endsWith("turn")) {
    const turn = parseStrictNumber(token.slice(0, -4));
    return turn === null ? null : turn * Math.PI * 2;
  }
  const deg = parseStrictNumber(token);
  return deg === null ? null : (deg * Math.PI) / 180;
}

function linearSrgbToByte(channel: number): number {
  const clamped = clamp(channel, 0, 1);
  const encoded = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055;
  return clampByte(encoded * 255);
}

function tryParseOklch(trimmed: string): SubagentGraphRgb | null {
  if (!trimmed.startsWith("oklch(") || !trimmed.endsWith(")")) return null;
  const inner = trimmed.slice(6, -1).trim();
  if (!inner) return null;
  const parts = inner.split(/[\s/]+/).filter(Boolean);
  if (parts.length !== 3 && parts.length !== 4) return null;

  const lToken = parts[0];
  const cToken = parts[1];
  const hToken = parts[2];
  if (lToken === undefined || cToken === undefined || hToken === undefined) return null;
  if (parts.length === 4) {
    const alphaToken = parts[3];
    if (alphaToken === undefined || !parseAlphaToken(alphaToken)) return null;
  }

  const lRaw = lToken.endsWith("%")
    ? parseStrictNumber(lToken.slice(0, -1))
    : parseStrictNumber(lToken);
  const cRaw = cToken.endsWith("%")
    ? parseStrictNumber(cToken.slice(0, -1))
    : parseStrictNumber(cToken);
  const hRad = parseHueRadians(hToken);
  if (lRaw === null || cRaw === null || hRad === null) return null;

  const lightness = lToken.endsWith("%") ? lRaw / 100 : lRaw;
  const chroma = cToken.endsWith("%") ? (cRaw / 100) * 0.4 : cRaw;
  const a = chroma * Math.cos(hRad);
  const b = chroma * Math.sin(hRad);

  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b;

  const lCube = lPrime * lPrime * lPrime;
  const mCube = mPrime * mPrime * mPrime;
  const sCube = sPrime * sPrime * sPrime;

  const linR = 4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube;
  const linG = -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube;
  const linB = -0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube;

  return {
    r: linearSrgbToByte(linR),
    g: linearSrgbToByte(linG),
    b: linearSrgbToByte(linB),
  };
}

function tryParseColorSrgb(trimmed: string): SubagentGraphRgb | null {
  if (!trimmed.startsWith("color(") || !trimmed.endsWith(")")) return null;
  const inner = trimmed.slice(6, -1).trim();
  const parts = inner.split(/[\s/]+/).filter(Boolean);
  if (parts[0] !== "srgb" || (parts.length !== 4 && parts.length !== 5)) return null;

  const rToken = parts[1];
  const gToken = parts[2];
  const bToken = parts[3];
  if (rToken === undefined || gToken === undefined || bToken === undefined) return null;
  if (parts.length === 5) {
    const alphaToken = parts[4];
    if (alphaToken === undefined || !parseAlphaToken(alphaToken)) return null;
  }

  const parseUnit = (token: string): number | null => {
    if (token.endsWith("%")) {
      const pct = parseStrictNumber(token.slice(0, -1));
      return pct === null ? null : clampByte((pct / 100) * 255);
    }
    const unit = parseStrictNumber(token);
    return unit === null ? null : clampByte(unit * 255);
  };

  const r = parseUnit(rToken);
  const g = parseUnit(gToken);
  const b = parseUnit(bToken);
  if (r === null || g === null || b === null) return null;
  return { r, g, b };
}

export function tryParseColorToRgb(color: string): SubagentGraphRgb | null {
  const trimmed = color.trim().toLowerCase();
  if (!trimmed) return null;

  const hexMatch = HEX_COLOR_PATTERN.exec(trimmed);
  if (hexMatch) {
    const hex = hexMatch[1];
    if (hex === undefined) return null;
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex.charAt(0), 16) * 17;
      const g = Number.parseInt(hex.charAt(1), 16) * 17;
      const b = Number.parseInt(hex.charAt(2), 16) * 17;
      return { r, g, b };
    }
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    return { r, g, b };
  }

  if ((trimmed.startsWith("rgb(") || trimmed.startsWith("rgba(")) && trimmed.endsWith(")")) {
    const openParen = trimmed.indexOf("(");
    const inner = trimmed.slice(openParen + 1, -1).trim();
    const parts = inner.split(/[\s,/]+/).filter(Boolean);
    if (parts.length !== 3 && parts.length !== 4) return null;
    const rToken = parts[0];
    const gToken = parts[1];
    const bToken = parts[2];
    if (rToken === undefined || gToken === undefined || bToken === undefined) return null;
    if (parts.length === 4) {
      const alphaToken = parts[3];
      if (alphaToken === undefined || !parseAlphaToken(alphaToken)) return null;
    }
    const r = parseRgbChannel(rToken);
    const g = parseRgbChannel(gToken);
    const b = parseRgbChannel(bToken);
    if (r === null || g === null || b === null) return null;
    return { r, g, b };
  }

  const oklch = tryParseOklch(trimmed);
  if (oklch !== null) return oklch;

  return tryParseColorSrgb(trimmed);
}

function setCachedRgb(key: string, rgb: SubagentGraphRgb): void {
  if (colorCache.size >= COLOR_CACHE_MAX) {
    const oldestKey = colorCache.keys().next().value;
    if (oldestKey !== undefined) {
      colorCache.delete(oldestKey);
    }
  }
  colorCache.set(key, rgb);
}

export function parseColorToRgb(color: string): SubagentGraphRgb {
  const key = color.trim().toLowerCase();
  const cached = colorCache.get(key);
  if (cached !== undefined) {
    colorCache.delete(key);
    colorCache.set(key, cached);
    return cached;
  }

  const parsed = tryParseColorToRgb(key) ?? FALLBACK_RGB;
  setCachedRgb(key, parsed);
  return parsed;
}

export function rgba(color: string, alpha: number): string {
  const rgb = parseColorToRgb(color);
  const clampedAlpha = Number.isFinite(alpha) ? clamp(alpha, 0, 1) : 1;
  const formattedAlpha = Number(clampedAlpha.toFixed(4));
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${formattedAlpha})`;
}

export function mixColors(colorA: string, colorB: string, ratio: number): string {
  const a = parseColorToRgb(colorA);
  const b = parseColorToRgb(colorB);
  const t = Number.isFinite(ratio) ? clamp(ratio, 0, 1) : 0;
  return rgbToHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

export function hashString(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function resolveStaticSubagentGraphTheme(
  themeId: SubagentGraphThemeId,
): SubagentGraphThemePalette {
  return VALID_THEME_IDS.has(themeId)
    ? SUBAGENT_GRAPH_THEMES[themeId]
    : SUBAGENT_GRAPH_THEMES["nebula-violet"];
}

function isSubagentGraphThemeId(value: unknown): value is SubagentGraphThemeId {
  return typeof value === "string" && VALID_THEME_IDS.has(value);
}

function isSubagentGraphLayoutMode(value: unknown): value is SubagentGraphLayoutMode {
  return typeof value === "string" && VALID_LAYOUT_MODES.has(value);
}

function isSubagentGraphColorMode(value: unknown): value is SubagentGraphColorMode {
  return typeof value === "string" && VALID_COLOR_MODES.has(value);
}

function readBool(
  source: RawSubagentGraphSettings,
  key: keyof SubagentGraphSettings,
  fallback: boolean,
): boolean {
  const value = source[key];
  return typeof value === "boolean" ? value : fallback;
}

function readClampedNumber(
  source: RawSubagentGraphSettings,
  key: keyof SubagentGraphSettings,
  fallback: number,
  min: number,
  max: number,
): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return clamp(value, min, max);
}

export function sanitizeSubagentGraphSettings(
  raw: Partial<Record<keyof SubagentGraphSettings, unknown>>,
): SubagentGraphSettings {
  const d = DEFAULT_SUBAGENT_GRAPH_SETTINGS;
  return {
    is3d: readBool(raw, "is3d", d.is3d),
    layoutMode: isSubagentGraphLayoutMode(raw.layoutMode) ? raw.layoutMode : d.layoutMode,
    colorMode: isSubagentGraphColorMode(raw.colorMode) ? raw.colorMode : d.colorMode,
    themeId: isSubagentGraphThemeId(raw.themeId) ? raw.themeId : d.themeId,
    showClusterNebulae: readBool(raw, "showClusterNebulae", d.showClusterNebulae),
    animatePulses: readBool(raw, "animatePulses", d.animatePulses),
    adaptivePulses: readBool(raw, "adaptivePulses", d.adaptivePulses),
    showWaveLinks: readBool(raw, "showWaveLinks", d.showWaveLinks),
    showArrows: readBool(raw, "showArrows", d.showArrows),
    showStarfield: readBool(raw, "showStarfield", d.showStarfield),
    showHubRings: readBool(raw, "showHubRings", d.showHubRings),
    customNodeShapes: readBool(raw, "customNodeShapes", d.customNodeShapes),
    avoidLabelOverlap: readBool(raw, "avoidLabelOverlap", d.avoidLabelOverlap),
    showClusterNodes: readBool(raw, "showClusterNodes", d.showClusterNodes),
    autoOrbit3d: readBool(raw, "autoOrbit3d", d.autoOrbit3d),
    followActive: readBool(raw, "followActive", d.followActive),
    showBackgroundGrid: readBool(raw, "showBackgroundGrid", d.showBackgroundGrid),
    showClusterLabels: readBool(raw, "showClusterLabels", d.showClusterLabels),
    twoHopHover: readBool(raw, "twoHopHover", d.twoHopHover),
    curvedLinks: readBool(raw, "curvedLinks", d.curvedLinks),
    glowIntensity: readClampedNumber(raw, "glowIntensity", d.glowIntensity, 0, 3),
    nodeScale: readClampedNumber(raw, "nodeScale", d.nodeScale, 0.4, 2.5),
    pulseSpeed: readClampedNumber(raw, "pulseSpeed", d.pulseSpeed, 0.1, 4),
    pulseDensity: readClampedNumber(raw, "pulseDensity", d.pulseDensity, 0, 6),
    linkOpacity: readClampedNumber(raw, "linkOpacity", d.linkOpacity, 0.02, 1),
    repulsionForce: readClampedNumber(raw, "repulsionForce", d.repulsionForce, 0.1, 4),
    linkDistance: readClampedNumber(raw, "linkDistance", d.linkDistance, 40, 420),
    centerGravity: readClampedNumber(raw, "centerGravity", d.centerGravity, 0, 1.5),
    physicsDamping: readClampedNumber(raw, "physicsDamping", d.physicsDamping, 0.4, 0.99),
    clusterStrength: readClampedNumber(raw, "clusterStrength", d.clusterStrength, 0, 2.5),
    fov3d: readClampedNumber(raw, "fov3d", d.fov3d, 240, 1600),
    depthFog3d: readClampedNumber(raw, "depthFog3d", d.depthFog3d, 0, 1),
    labelFadeZoom: readClampedNumber(raw, "labelFadeZoom", d.labelFadeZoom, 0.05, 2),
    arrowSize: readClampedNumber(raw, "arrowSize", d.arrowSize, 0.4, 2.5),
  };
}
