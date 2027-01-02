import {
  DEFAULT_SUBAGENT_GRAPH_SETTINGS,
  mixColors,
  relativeLuminance,
  resolveStaticSubagentGraphTheme,
  rgba,
  rgbToHex,
  sanitizeSubagentGraphSettings,
  SUBAGENT_GRAPH_THEMES,
  tryParseColorToRgb,
  type SubagentGraphRgb,
  type SubagentGraphSettings,
  type SubagentGraphThemeId,
  type SubagentGraphThemePalette,
} from "@t3tools/client-runtime/subagent-graph/themes";

export const SUBAGENT_GRAPH_SETTINGS_STORAGE_KEY = "t3code:subagent-graph-settings:v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function resolveTargetWindow(view?: Window): Window | null {
  if (view !== undefined) return view;
  return typeof window === "undefined" ? null : window;
}

function getSafeLocalStorage(view?: Window): Storage | null {
  const targetWindow = resolveTargetWindow(view);
  if (!targetWindow) return null;
  try {
    return targetWindow.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadSubagentGraphSettings(view?: Window): SubagentGraphSettings {
  const storage = getSafeLocalStorage(view);
  if (!storage) return { ...DEFAULT_SUBAGENT_GRAPH_SETTINGS };

  try {
    const raw = storage.getItem(SUBAGENT_GRAPH_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SUBAGENT_GRAPH_SETTINGS };
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return { ...DEFAULT_SUBAGENT_GRAPH_SETTINGS };
    }
    return sanitizeSubagentGraphSettings(parsed);
  } catch {
    return { ...DEFAULT_SUBAGENT_GRAPH_SETTINGS };
  }
}

export function saveSubagentGraphSettings(settings: SubagentGraphSettings, view?: Window): void {
  const storage = getSafeLocalStorage(view);
  if (!storage) return;

  try {
    const sanitized = sanitizeSubagentGraphSettings(settings);
    storage.setItem(SUBAGENT_GRAPH_SETTINGS_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    return;
  }
}

function isZeroAlphaToken(token: string): boolean {
  const stripped = token.endsWith("%") ? token.slice(0, -1) : token;
  const parsed = Number(stripped);
  return Number.isFinite(parsed) && parsed <= 0;
}

function isTransparentColor(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (!normalized || normalized === "transparent") return true;
  if (/^#(?:[0-9a-f]{3}0|[0-9a-f]{6}00)$/.test(normalized)) return true;

  if (
    (normalized.startsWith("rgb(") || normalized.startsWith("rgba(")) &&
    normalized.endsWith(")")
  ) {
    const inner = normalized.slice(normalized.indexOf("(") + 1, -1).trim();
    const parts = inner.split(/[\s,/]+/).filter(Boolean);
    const alpha = parts.length === 4 ? parts[3] : undefined;
    return alpha !== undefined && isZeroAlphaToken(alpha);
  }

  if (normalized.startsWith("oklch(") && normalized.endsWith(")")) {
    const inner = normalized.slice(6, -1).trim();
    const parts = inner.split(/[\s/]+/).filter(Boolean);
    const alpha = parts.length === 4 ? parts[3] : undefined;
    return alpha !== undefined && isZeroAlphaToken(alpha);
  }

  if (normalized.startsWith("color(") && normalized.endsWith(")")) {
    const inner = normalized.slice(6, -1).trim();
    const parts = inner.split(/[\s/]+/).filter(Boolean);
    const alpha = parts.length === 5 ? parts[4] : undefined;
    return alpha !== undefined && isZeroAlphaToken(alpha);
  }

  return false;
}

// Resolves browser-evaluated CSS colors such as `color-mix(...)` and named keywords.
function createCanvasColorParser(doc: Document): (raw: string) => SubagentGraphRgb | null {
  let initialized = false;
  let context: CanvasRenderingContext2D | null = null;

  const getContext = (): CanvasRenderingContext2D | null => {
    if (initialized) return context;
    initialized = true;
    if (typeof doc.createElement !== "function") return null;
    try {
      const canvas = doc.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      context = canvas.getContext("2d", { willReadFrequently: true });
      return context;
    } catch {
      return null;
    }
  };

  return (raw: string): SubagentGraphRgb | null => {
    const ctx = getContext();
    if (!ctx) return null;

    ctx.fillStyle = "#010203";
    ctx.fillStyle = raw;
    const first = ctx.fillStyle;
    if (first === "#010203") {
      ctx.fillStyle = "#040506";
      ctx.fillStyle = raw;
      if (ctx.fillStyle === "#040506") return null;
    }

    if (typeof first === "string") {
      if (isTransparentColor(first)) return null;
      const parsed = tryParseColorToRgb(first);
      if (parsed !== null) return parsed;
    }

    try {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillRect(0, 0, 1, 1);
      const data = ctx.getImageData(0, 0, 1, 1).data;
      const r = data[0];
      const g = data[1];
      const b = data[2];
      const a = data[3];
      if (r === undefined || g === undefined || b === undefined || a === undefined || a === 0) {
        return null;
      }
      return { r, g, b };
    } catch {
      return null;
    }
  };
}

function readCssColorVar(
  style: CSSStyleDeclaration,
  propertyName: string,
  parseFallbackColor: (raw: string) => SubagentGraphRgb | null,
): SubagentGraphRgb | null {
  const raw = style.getPropertyValue(propertyName).trim();
  if (!raw || isTransparentColor(raw)) return null;
  return tryParseColorToRgb(raw) ?? parseFallbackColor(raw);
}

function readFirstCssColorVar(
  style: CSSStyleDeclaration,
  propertyNames: readonly string[],
  parseFallbackColor: (raw: string) => SubagentGraphRgb | null,
): SubagentGraphRgb | null {
  for (const propertyName of propertyNames) {
    const rgb = readCssColorVar(style, propertyName, parseFallbackColor);
    if (rgb !== null) return rgb;
  }
  return null;
}

function deriveAdaptiveHudBorder(
  borderRgb: SubagentGraphRgb | null,
  textPrimary: string,
  isLight: boolean,
): string {
  if (borderRgb === null) {
    return rgba(textPrimary, isLight ? 0.14 : 0.16);
  }
  const borderHex = rgbToHex(borderRgb);
  const lum = relativeLuminance(borderRgb);
  if (isLight) {
    return lum > 0.65 ? rgba(mixColors(borderHex, textPrimary, 0.1), 0.9) : rgba(borderHex, 0.2);
  }
  return lum < 0.35 ? rgba(mixColors(borderHex, textPrimary, 0.28), 0.55) : rgba(borderHex, 0.2);
}

function resolveAdaptivePalette(view?: Window): SubagentGraphThemePalette {
  const fallback = SUBAGENT_GRAPH_THEMES["t3-adaptive"];
  const targetWindow = resolveTargetWindow(view);
  const doc = targetWindow?.document;
  const root = doc?.documentElement;
  if (!targetWindow || !doc || !root || typeof targetWindow.getComputedStyle !== "function") {
    return fallback;
  }

  let style: CSSStyleDeclaration;
  try {
    style = targetWindow.getComputedStyle(root);
  } catch {
    return fallback;
  }

  const parseFallbackColor = createCanvasColorParser(doc);
  const bgRgb = readFirstCssColorVar(style, ["--background"], parseFallbackColor);
  const surfaceRgb = readFirstCssColorVar(style, ["--card", "--popover"], parseFallbackColor);
  const textPrimaryRgb = readFirstCssColorVar(
    style,
    ["--contrast-foreground", "--foreground"],
    parseFallbackColor,
  );
  const textSecondaryRgb = readFirstCssColorVar(
    style,
    ["--contrast-muted-foreground", "--muted-foreground"],
    parseFallbackColor,
  );
  const accentRgb = readFirstCssColorVar(style, ["--primary", "--info"], parseFallbackColor);
  const infoRgb = readFirstCssColorVar(style, ["--info"], parseFallbackColor);
  const successRgb = readFirstCssColorVar(style, ["--success"], parseFallbackColor);
  const destructiveRgb = readFirstCssColorVar(
    style,
    ["--destructive", "--error"],
    parseFallbackColor,
  );
  const warningRgb = readFirstCssColorVar(style, ["--warning"], parseFallbackColor);
  const borderRgb = readFirstCssColorVar(
    style,
    ["--contrast-border", "--border"],
    parseFallbackColor,
  );

  if (!bgRgb && !surfaceRgb && !textPrimaryRgb && !textSecondaryRgb && !accentRgb && !borderRgb) {
    return fallback;
  }

  const referenceBg = bgRgb ?? surfaceRgb;
  const isLight =
    referenceBg !== null
      ? relativeLuminance(referenceBg) > 0.55
      : !(root.classList?.contains("dark") ?? false);

  if (isLight) {
    const bgTop = bgRgb ? rgbToHex(bgRgb) : "#f8fafc";
    const textPrimary = textPrimaryRgb ? rgbToHex(textPrimaryRgb) : "#0f172a";
    const textSecondary = textSecondaryRgb ? rgbToHex(textSecondaryRgb) : "#475569";
    const accent = accentRgb ? rgbToHex(accentRgb) : "#2563eb";
    const runningColor = infoRgb ? rgbToHex(infoRgb) : accent;
    const doneColor = successRgb ? rgbToHex(successRgb) : "#16a34a";
    const failedColor = destructiveRgb ? rgbToHex(destructiveRgb) : "#dc2626";
    const stoppedColor = warningRgb ? rgbToHex(warningRgb) : "#d97706";
    const rawSurface = surfaceRgb ? rgbToHex(surfaceRgb) : "#f1f5f9";
    const bgBottom = rawSurface === bgTop ? mixColors(bgTop, textPrimary, 0.035) : rawSurface;

    return {
      id: "t3-adaptive",
      name: fallback.name,
      description: fallback.description,
      isLight: true,
      bgTop,
      bgBottom,
      bgRadial: rgba(accent, 0.07),
      gridColor: rgba(textPrimary, 0.075),
      nodeDefault: mixColors(accent, textPrimary, 0.14),
      nodeActive: accent,
      nodeRunning: runningColor,
      nodeDone: doneColor,
      nodeFailed: failedColor,
      nodeStopped: stoppedColor,
      nodeIncoming: "#7c3aed",
      nodeCluster: accent,
      nodeWorkflow: "#db2777",
      linkDefault: mixColors(textSecondary, accent, 0.25),
      linkHighlight: accent,
      pulseColor: mixColors(accent, textPrimary, 0.24),
      labelColor: textPrimary,
      labelDimColor: textSecondary,
      hudBg: rgba(rawSurface, 0.92),
      hudBorder: deriveAdaptiveHudBorder(borderRgb, textPrimary, true),
      accent,
      clusterPalette: [
        accent,
        "#7c3aed",
        doneColor,
        stoppedColor,
        "#db2777",
        "#0284c7",
        "#ea580c",
        "#0d9488",
      ],
    };
  }

  const bgTop = bgRgb ? rgbToHex(bgRgb) : fallback.bgTop;
  const textPrimary = textPrimaryRgb ? rgbToHex(textPrimaryRgb) : fallback.labelColor;
  const textSecondary = textSecondaryRgb ? rgbToHex(textSecondaryRgb) : fallback.labelDimColor;
  const accent = accentRgb ? rgbToHex(accentRgb) : fallback.accent;
  const runningColor = infoRgb ? rgbToHex(infoRgb) : accent;
  const doneColor = successRgb ? rgbToHex(successRgb) : "#34d399";
  const failedColor = destructiveRgb ? rgbToHex(destructiveRgb) : "#f87171";
  const stoppedColor = warningRgb ? rgbToHex(warningRgb) : "#fbbf24";
  const rawSurface = surfaceRgb ? rgbToHex(surfaceRgb) : fallback.bgBottom;
  const bgBottom = rawSurface === bgTop ? mixColors(bgTop, accent, 0.05) : rawSurface;
  const gridBase =
    borderRgb !== null && relativeLuminance(borderRgb) > 0.35
      ? mixColors(rgbToHex(borderRgb), accent, 0.28)
      : mixColors(textSecondary, accent, 0.3);

  return {
    id: "t3-adaptive",
    name: fallback.name,
    description: fallback.description,
    isLight: false,
    bgTop,
    bgBottom,
    bgRadial: rgba(accent, 0.1),
    gridColor: rgba(gridBase, 0.12),
    nodeDefault: mixColors(accent, textPrimary, 0.22),
    nodeActive: accent,
    nodeRunning: runningColor,
    nodeDone: doneColor,
    nodeFailed: failedColor,
    nodeStopped: stoppedColor,
    nodeIncoming: "#a78bfa",
    nodeCluster: accent,
    nodeWorkflow: "#f472b6",
    linkDefault: mixColors(textSecondary, accent, 0.35),
    linkHighlight: accent,
    pulseColor: mixColors(accent, "#ffffff", 0.72),
    labelColor: textPrimary,
    labelDimColor: textSecondary,
    hudBg: rgba(rawSurface, 0.86),
    hudBorder: deriveAdaptiveHudBorder(borderRgb, textPrimary, false),
    accent,
    clusterPalette: [
      accent,
      "#a78bfa",
      doneColor,
      stoppedColor,
      "#f472b6",
      "#38bdf8",
      "#fb923c",
      "#2dd4bf",
    ],
  };
}

export function resolveWebSubagentGraphTheme(
  themeId: SubagentGraphThemeId,
  view?: Window,
): SubagentGraphThemePalette {
  if (themeId !== "t3-adaptive") {
    return resolveStaticSubagentGraphTheme(themeId);
  }
  return resolveAdaptivePalette(view);
}
