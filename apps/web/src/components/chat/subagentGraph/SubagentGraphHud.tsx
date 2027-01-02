/* oxlint-disable shadcn/no-unknown-classes -- the subagent graph HUD owns its stylesheet in subagentGraph.css */
import {
  formatGraphDuration,
  getConnectedSubagentNodes,
} from "@t3tools/client-runtime/subagent-graph/graph-data";
import {
  SUBAGENT_GRAPH_THEME_LIST,
  type SubagentGraphColorMode,
  type SubagentGraphLayoutMode,
  type SubagentGraphSettings,
  type SubagentGraphThemePalette,
} from "@t3tools/client-runtime/subagent-graph/themes";
import type {
  SubagentGraphFilter,
  SubagentGraphItem,
  SubagentGraphModel,
  SubagentGraphNode,
  SubagentGraphSummary,
} from "@t3tools/client-runtime/subagent-graph/types";
import { type M, type Msg, msg, T, useGT, useMessages, Var } from "gt-react";
import {
  ArrowUpRightIcon,
  ExternalLinkIcon,
  GitBranchIcon,
  SearchIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import type { CSSProperties, RefObject } from "react";

import { SharedTooltipTrigger } from "~/components/ui/shared-tooltip";
import { textDirection } from "~/textDirection";

import {
  FitViewIcon,
  FocusTargetIcon,
  GlobeIcon,
  InspectorIcon,
  KeyboardMiniIcon,
  PathTraceIcon,
  PauseIcon,
  PinIcon,
  PlayIcon,
  SlidersIcon,
  SparkleIcon,
} from "./SubagentGraphIcons";

export interface SubagentGraphTooltipState {
  readonly node: SubagentGraphNode;
  readonly sx: number;
  readonly sy: number;
}

export interface SubagentGraphHudProps {
  readonly model: SubagentGraphModel;
  readonly summary: SubagentGraphSummary;
  readonly settings: SubagentGraphSettings;
  readonly theme: SubagentGraphThemePalette;
  readonly now: number;
  readonly stageWidth: number;
  readonly stageHeight: number;
  readonly paused: boolean;
  readonly scope: "global" | "local";
  readonly filter: SubagentGraphFilter;
  readonly searchQuery: string;
  readonly selectedNode: SubagentGraphNode | null;
  readonly inspectorOpen: boolean;
  readonly drawerOpen: boolean;
  readonly hotkeysOpen: boolean;
  readonly tooltip: SubagentGraphTooltipState | null;
  readonly pathOrderedIds: readonly string[] | null;
  readonly hoveredClusterId: string | null;
  readonly stoppingId: string | null;
  readonly onUpdateSettings: (patch: Partial<SubagentGraphSettings>) => void;
  readonly onTogglePaused: () => void;
  readonly onToggleScope: (centerId?: string) => void;
  readonly onSetFilter: (filter: SubagentGraphFilter) => void;
  readonly onSetSearchQuery: (query: string) => void;
  readonly onSearchFly: () => void;
  readonly onFitView: () => void;
  readonly onToggleInspector: () => void;
  readonly onCloseInspector: () => void;
  readonly onToggleDrawer: () => void;
  readonly onToggleHotkeys: () => void;
  readonly onSelectAndFlyNode: (nodeId: string) => void;
  readonly onHoverNodeId: (nodeId: string | null) => void;
  readonly onHoverClusterId: (clusterId: string | null) => void;
  readonly onTracePath: (nodeId: string) => void;
  readonly onClearPath: () => void;
  readonly onTogglePin: (nodeId: string) => void;
  readonly onOpenNode: (node: SubagentGraphNode) => void;
  readonly onOpenNodeInMain: (node: SubagentGraphNode) => void;
  readonly onStopNode: (node: SubagentGraphNode) => void;
  readonly searchInputRef: RefObject<HTMLInputElement | null>;
}

const LAYOUT_OPTIONS: readonly {
  readonly id: SubagentGraphLayoutMode;
  readonly label: string | Msg;
}[] = [
  { id: "constellation", label: msg("Constellation") },
  { id: "orbital", label: msg("Orbital") },
  { id: "galaxy", label: msg("Wave galaxy") },
  { id: "helix", label: msg("DNA helix") },
  { id: "solar", label: msg("Solar system") },
  { id: "sphere", label: msg("Neural sphere") },
];

const COLOR_MODE_OPTIONS: readonly {
  readonly id: SubagentGraphColorMode;
  readonly label: string | Msg;
}[] = [
  { id: "status", label: msg({ context: "graph color mode" })`Status` },
  { id: "clusters", label: msg("Wave clusters") },
  { id: "recency", label: msg("Recency") },
  { id: "activity", label: msg("Activity") },
];

type BooleanSettingKey =
  | "showClusterNebulae"
  | "animatePulses"
  | "adaptivePulses"
  | "showWaveLinks"
  | "showArrows"
  | "showStarfield"
  | "showHubRings"
  | "customNodeShapes"
  | "avoidLabelOverlap"
  | "showClusterNodes"
  | "autoOrbit3d"
  | "followActive";

const LAYER_TOGGLES: readonly {
  readonly key: BooleanSettingKey;
  readonly label: string | Msg;
}[] = [
  { key: "showClusterNebulae", label: msg("Cluster nebulae") },
  { key: "animatePulses", label: msg("Energy pulses") },
  { key: "adaptivePulses", label: msg("Adaptive pulses") },
  { key: "showWaveLinks", label: msg("Wave links") },
  { key: "showArrows", label: msg("Arrows") },
  { key: "showStarfield", label: msg("Starfield") },
  { key: "showHubRings", label: msg("Hub rings") },
  { key: "customNodeShapes", label: msg("Node shapes") },
  { key: "avoidLabelOverlap", label: msg("Clean labels") },
  { key: "showClusterNodes", label: msg("Cluster nodes") },
  { key: "autoOrbit3d", label: msg("Auto-orbit 3D") },
  { key: "followActive", label: msg("Follow active") },
];

interface HotkeyRow {
  readonly id: string;
  readonly keycap?: string;
  readonly keyLabel?: string | Msg;
  readonly desc: string | Msg;
}

const HOTKEY_ROWS: readonly HotkeyRow[] = [
  {
    id: "click",
    keyLabel: msg({ context: "mouse gesture" })`Click`,
    desc: msg("Select node & focus neighborhood"),
  },
  {
    id: "dblclick",
    keyLabel: msg({ context: "mouse gesture" })`Dbl-click`,
    desc: msg("Open subagent / Fit view"),
  },
  {
    id: "drag",
    keyLabel: msg({ context: "mouse gesture" })`Drag node`,
    desc: msg("Reposition node in 2D / 3D"),
  },
  {
    id: "shift-click",
    keyLabel: msg({ context: "mouse gesture" })`Shift+Click`,
    desc: msg("Trace shortest path between nodes"),
  },
  {
    id: "dim",
    keycap: "3",
    desc: msg("Toggle 2D / 3D orbital mode"),
  },
  {
    id: "space",
    keycap: "Space",
    desc: msg("Pause / resume physics"),
  },
  {
    id: "fit",
    keycap: "F / R",
    desc: msg("Fit & reset camera"),
  },
  {
    id: "search",
    keycap: "/",
    desc: msg("Focus search (Enter to fly)"),
  },
  {
    id: "panels",
    keycap: "I / G",
    desc: msg("Toggle Inspector / Controls"),
  },
  {
    id: "trace",
    keycap: "T",
    desc: msg("Trace path for selected node"),
  },
  {
    id: "hotkeys",
    keycap: "? / Esc",
    desc: msg("Hotkeys / clear selection"),
  },
];

function computeItemElapsedMs(item: SubagentGraphItem, now: number): number {
  return item.status === "running"
    ? Math.max(0, now - item.startedAt)
    : Math.max(0, (item.endedAt ?? item.lastActivityAt) - item.startedAt);
}

function badgeForNode(
  node: SubagentGraphNode,
  resolve: M,
): { readonly text: string; readonly tone: string } {
  if (node.kind === "hub") {
    return { text: resolve(msg({ context: "graph node badge" })`HUB`), tone: "hub" };
  }
  if (node.kind === "cluster") {
    return { text: resolve(msg({ context: "graph node badge" })`WAVE`), tone: "cluster" };
  }
  if (node.kind === "workflow") {
    return { text: resolve(msg({ context: "graph node badge" })`WORKFLOW`), tone: "workflow" };
  }
  switch (node.status) {
    case "running":
      return { text: resolve(msg({ context: "graph node badge" })`RUNNING`), tone: "running" };
    case "failed":
      return { text: resolve(msg({ context: "graph node badge" })`FAILED`), tone: "failed" };
    case "stopped":
      return { text: resolve(msg({ context: "graph node badge" })`STOPPED`), tone: "stopped" };
    case "done":
      return { text: resolve(msg({ context: "graph node badge" })`DONE`), tone: "done" };
  }
}

export function SubagentGraphHud(props: SubagentGraphHudProps) {
  const gt = useGT();
  const m = useMessages();

  const {
    model,
    summary,
    settings,
    theme,
    now,
    stageWidth,
    stageHeight,
    paused,
    scope,
    filter,
    searchQuery,
    selectedNode,
    inspectorOpen,
    drawerOpen,
    hotkeysOpen,
    tooltip,
    pathOrderedIds,
    hoveredClusterId,
    stoppingId,
    onUpdateSettings,
    onTogglePaused,
    onToggleScope,
    onSetFilter,
    onSetSearchQuery,
    onSearchFly,
    onFitView,
    onToggleInspector,
    onCloseInspector,
    onToggleDrawer,
    onToggleHotkeys,
    onSelectAndFlyNode,
    onHoverNodeId,
    onHoverClusterId,
    onTracePath,
    onClearPath,
    onTogglePin,
    onOpenNode,
    onOpenNodeInMain,
    onStopNode,
    searchInputRef,
  } = props;

  const hudVars = {
    "--ag-hud-bg": theme.hudBg,
    "--ag-hud-border": theme.hudBorder,
    "--ag-accent": theme.accent,
    "--ag-label": theme.labelColor,
    "--ag-label-dim": theme.labelDimColor,
  } as CSSProperties;

  const pathLabels =
    pathOrderedIds !== null && pathOrderedIds.length > 0
      ? pathOrderedIds.map((id) => model.nodeMap.get(id)?.label ?? id).join(" → ")
      : null;

  let tooltipStyle: CSSProperties | undefined;
  if (tooltip !== null) {
    const tipW = 248;
    const tipH = 98;
    const margin = 14;
    let left = tooltip.sx + 18;
    if (left + tipW > stageWidth - margin) {
      left = Math.max(margin, tooltip.sx - tipW - 18);
    }
    let top = tooltip.sy - tipH * 0.5;
    top = Math.max(54, Math.min(stageHeight - tipH - 44, top));
    tooltipStyle = {
      transform: `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`,
    };
  }

  const tooltipBadge = tooltip !== null ? badgeForNode(tooltip.node, m) : null;

  const filterOptions: readonly {
    readonly id: SubagentGraphFilter;
    readonly label: string;
    readonly count: number;
  }[] = [
    { id: "all", label: gt({ context: "graph status filter" })`All`, count: summary.total },
    {
      id: "running",
      label: gt({ context: "graph status filter" })`Running`,
      count: summary.running,
    },
    { id: "done", label: gt({ context: "graph status filter" })`Done`, count: summary.done },
    { id: "failed", label: gt({ context: "graph status filter" })`Failed`, count: summary.failed },
  ];

  const dimensionLabel = settings.is3d ? "3D" : "2D";
  const scopeTelemetryLabel =
    scope === "global"
      ? gt({ context: "graph telemetry scope" })`GLOBAL`
      : gt({ context: "graph telemetry scope" })`LOCAL`;

  return (
    <div className="t3-ag-hud" data-theme-light={theme.isLight ? "true" : "false"} style={hudVars}>
      <div className="t3-ag-topbar-left">
        <span className="t3-ag-brand">
          <SparkleIcon className="t3-ag-brand-icon" />
          <span>
            <T>Subagents 3D</T>
          </span>
        </span>
        {summary.total > 0 ? (
          <span
            className="t3-ag-status-pill"
            data-state={summary.running > 0 ? "running" : summary.failed > 0 ? "failed" : "done"}
          >
            {summary.running > 0 ? <span aria-hidden="true" className="t3-ag-live-dot" /> : null}
            <span>
              {summary.running > 0 ? (
                <T>
                  <Var>{summary.running}</Var>/<Var>{summary.total}</Var> running
                </T>
              ) : summary.failed > 0 ? (
                <T>
                  <Var>{summary.failed}</Var>/<Var>{summary.total}</Var> failed
                </T>
              ) : (
                <T>
                  <Var>{summary.total}</Var> done
                </T>
              )}
            </span>
          </span>
        ) : null}
      </div>

      {pathLabels !== null ? (
        <div className="t3-ag-path-banner" data-ag-path-banner="">
          <PathTraceIcon />
          <SharedTooltipTrigger
            label={pathLabels}
            render={
              <span className="t3-ag-path-text" dir="auto">
                {pathLabels}
              </span>
            }
            side="bottom"
          />
          <button
            aria-label={gt`Clear traced path`}
            className="t3-ag-icon-btn t3-ag-icon-btn-xs"
            onClick={onClearPath}
            type="button"
          >
            <XIcon />
          </button>
        </div>
      ) : null}

      <div className="t3-ag-pill-bar" data-ag-pill-bar="">
        <div className="t3-ag-segmented">
          <SharedTooltipTrigger
            label={gt`2D planar view (3)`}
            render={
              <button
                aria-pressed={!settings.is3d}
                className={`t3-ag-seg-btn${!settings.is3d ? " is-active" : ""}`}
                data-ag-dim="2d"
                onClick={() => onUpdateSettings({ is3d: false })}
                type="button"
              >
                2D
              </button>
            }
            side="bottom"
          />
          <SharedTooltipTrigger
            label={gt`3D orbital view (3)`}
            render={
              <button
                aria-pressed={settings.is3d}
                className={`t3-ag-seg-btn${settings.is3d ? " is-active" : ""}`}
                data-ag-dim="3d"
                onClick={() => onUpdateSettings({ is3d: true })}
                type="button"
              >
                3D
              </button>
            }
            side="bottom"
          />
        </div>

        <SharedTooltipTrigger
          label={
            scope === "global"
              ? gt`Switch to local neighborhood graph`
              : gt`Return to global subagent graph`
          }
          render={
            <button
              aria-pressed={scope === "local"}
              className={`t3-ag-icon-btn t3-ag-scope-pill${scope === "local" ? " is-active" : ""}`}
              data-ag-scope={scope}
              onClick={() => onToggleScope()}
              type="button"
            >
              <span className="t3-ag-scope-icon">
                {scope === "global" ? <GlobeIcon /> : <FocusTargetIcon />}
              </span>
              <span>
                {scope === "global" ? (
                  <T context="graph scope">Global</T>
                ) : (
                  <T context="graph scope">Local</T>
                )}
              </span>
            </button>
          }
          side="bottom"
        />

        <SharedTooltipTrigger
          label={paused ? gt`Resume physics (Space)` : gt`Pause physics (Space)`}
          render={
            <button
              aria-label={paused ? gt`Resume physics` : gt`Pause physics`}
              aria-pressed={paused}
              className={`t3-ag-icon-btn${paused ? " is-active" : ""}`}
              data-ag-pause=""
              onClick={onTogglePaused}
              type="button"
            >
              {paused ? <PlayIcon /> : <PauseIcon />}
            </button>
          }
          side="bottom"
        />

        <SharedTooltipTrigger
          label={gt`Fit camera to constellation (F)`}
          render={
            <button
              aria-label={gt`Fit and reset camera`}
              className="t3-ag-icon-btn"
              data-ag-fit=""
              onClick={onFitView}
              type="button"
            >
              <FitViewIcon />
            </button>
          }
          side="bottom"
        />

        <SharedTooltipTrigger
          label={gt`Toggle node inspector (I)`}
          render={
            <button
              aria-label={gt`Toggle node inspector`}
              aria-pressed={inspectorOpen}
              className={`t3-ag-icon-btn${inspectorOpen ? " is-active" : ""}`}
              data-ag-inspector-toggle=""
              onClick={onToggleInspector}
              type="button"
            >
              <InspectorIcon />
            </button>
          }
          side="bottom"
        />

        <SharedTooltipTrigger
          label={gt`Toggle graph controls (G)`}
          render={
            <button
              aria-label={gt`Toggle graph controls`}
              aria-pressed={drawerOpen}
              className={`t3-ag-icon-btn${drawerOpen ? " is-active" : ""}`}
              data-ag-drawer-toggle=""
              onClick={onToggleDrawer}
              type="button"
            >
              <SlidersIcon />
            </button>
          }
          side="bottom"
        />
      </div>

      {inspectorOpen && selectedNode !== null ? (
        <SubagentNodeInspectorCard
          model={model}
          node={selectedNode}
          now={now}
          onClose={onCloseInspector}
          onHoverNodeId={onHoverNodeId}
          onOpenNode={onOpenNode}
          onOpenNodeInMain={onOpenNodeInMain}
          onSelectAndFlyNode={onSelectAndFlyNode}
          onStopNode={onStopNode}
          onTogglePin={onTogglePin}
          onToggleScope={onToggleScope}
          onTracePath={onTracePath}
          pathActive={pathOrderedIds?.includes(selectedNode.id) ?? false}
          scope={scope}
          stoppingId={stoppingId}
          summary={summary}
        />
      ) : null}

      <aside
        aria-label={gt`Graph controls`}
        className={`t3-ag-drawer${drawerOpen ? "" : " is-collapsed"}`}
        data-ag-drawer=""
        data-open={drawerOpen ? "true" : "false"}
      >
        <div className="t3-ag-search-wrap">
          <span aria-hidden="true" className="t3-ag-search-icon">
            <SearchIcon />
          </span>
          <input
            aria-label={gt`Search subagents`}
            className="t3-ag-search-input"
            data-ag-search=""
            onChange={(event) => onSetSearchQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onSearchFly();
              } else if (event.key === "Escape") {
                event.preventDefault();
                onSetSearchQuery("");
              }
            }}
            placeholder={gt`Search nodes… (/ to focus)`}
            ref={searchInputRef}
            type="text"
            value={searchQuery}
          />
          {searchQuery !== "" ? (
            <button
              aria-label={gt`Clear search`}
              className="t3-ag-search-clear"
              onClick={() => onSetSearchQuery("")}
              type="button"
            >
              <XIcon />
            </button>
          ) : null}
        </div>

        <div className="t3-ag-section t3-ag-section-first">
          <div className="t3-ag-section-label">
            <T>Status filter</T>
          </div>
          <div className="t3-ag-chip-grid">
            {filterOptions.map((opt) => (
              <button
                aria-pressed={filter === opt.id}
                className={`t3-ag-chip-btn${filter === opt.id ? " is-active" : ""}`}
                data-ag-filter={opt.id}
                key={opt.id}
                onClick={() => onSetFilter(opt.id)}
                type="button"
              >
                <span>{opt.label}</span>
                <span className="t3-ag-chip-count">{opt.count}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="t3-ag-section">
          <div className="t3-ag-section-label">
            <T>Layout geometry</T>
          </div>
          <div className="t3-ag-chip-grid">
            {LAYOUT_OPTIONS.map((opt) => (
              <button
                aria-pressed={settings.layoutMode === opt.id}
                className={`t3-ag-chip-btn${settings.layoutMode === opt.id ? " is-active" : ""}`}
                data-ag-layout={opt.id}
                key={opt.id}
                onClick={() => onUpdateSettings({ layoutMode: opt.id })}
                type="button"
              >
                {m(opt.label)}
              </button>
            ))}
          </div>
        </div>

        <div className="t3-ag-section">
          <div className="t3-ag-section-label">
            <T>Color mode</T>
          </div>
          <div className="t3-ag-chip-grid">
            {COLOR_MODE_OPTIONS.map((opt) => (
              <button
                aria-pressed={settings.colorMode === opt.id}
                className={`t3-ag-chip-btn${settings.colorMode === opt.id ? " is-active" : ""}`}
                data-ag-color-mode={opt.id}
                key={opt.id}
                onClick={() => onUpdateSettings({ colorMode: opt.id })}
                type="button"
              >
                {m(opt.label)}
              </button>
            ))}
          </div>
        </div>

        <div className="t3-ag-section">
          <div className="t3-ag-section-label">
            <T>Color theme</T>
          </div>
          <div className="t3-ag-chip-grid">
            {SUBAGENT_GRAPH_THEME_LIST.map((palette) => (
              <SharedTooltipTrigger
                key={palette.id}
                label={m(palette.description)}
                render={
                  <button
                    aria-pressed={settings.themeId === palette.id}
                    className={`t3-ag-theme-chip${settings.themeId === palette.id ? " is-active" : ""}`}
                    data-ag-theme={palette.id}
                    onClick={() => onUpdateSettings({ themeId: palette.id })}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="t3-ag-dot"
                      style={{
                        backgroundColor: palette.accent,
                        boxShadow: `0 0 7px ${palette.accent}`,
                      }}
                    />
                    <span>{m(palette.name)}</span>
                  </button>
                }
                side="left"
              />
            ))}
          </div>
        </div>

        <div className="t3-ag-section">
          <div className="t3-ag-section-label">
            <T>Layers and effects</T>
          </div>
          <div className="t3-ag-chip-grid">
            {LAYER_TOGGLES.map((toggle) => {
              const active = settings[toggle.key];
              return (
                <button
                  aria-pressed={active}
                  className={`t3-ag-chip-btn${active ? " is-active" : ""}`}
                  data-ag-layer={toggle.key}
                  key={toggle.key}
                  onClick={() => onUpdateSettings({ [toggle.key]: !active })}
                  type="button"
                >
                  {m(toggle.label)}
                </button>
              );
            })}
          </div>
        </div>

        <div className="t3-ag-section">
          <div className="t3-ag-section-label">
            <T>Tuning</T>
          </div>
          <TuningSlider
            label={gt`Glow intensity`}
            max={2.0}
            min={0}
            onChange={(value) => onUpdateSettings({ glowIntensity: value })}
            step={0.05}
            value={settings.glowIntensity}
          />
          <TuningSlider
            label={gt`Node scale`}
            max={1.8}
            min={0.6}
            onChange={(value) => onUpdateSettings({ nodeScale: value })}
            step={0.05}
            value={settings.nodeScale}
          />
          <TuningSlider
            label={gt`Pulse speed`}
            max={2.4}
            min={0.2}
            onChange={(value) => onUpdateSettings({ pulseSpeed: value })}
            step={0.05}
            value={settings.pulseSpeed}
          />
          <TuningSlider
            label={gt`Link opacity`}
            max={0.85}
            min={0.1}
            onChange={(value) => onUpdateSettings({ linkOpacity: value })}
            step={0.02}
            value={settings.linkOpacity}
          />
          <TuningSlider
            label={gt`Repulsion`}
            max={2.0}
            min={0.5}
            onChange={(value) => onUpdateSettings({ repulsionForce: value })}
            step={0.05}
            value={settings.repulsionForce}
          />
        </div>

        {model.clusters.length > 0 ? (
          <div className="t3-ag-section">
            <div className="t3-ag-section-label">
              <T>
                Clusters (<Var>{model.clusters.length}</Var>)
              </T>
            </div>
            <div className="t3-ag-chip-grid">
              {model.clusters.map((cluster) => {
                const firstTarget = model.nodeMap.has(`cluster:${cluster.id}`)
                  ? `cluster:${cluster.id}`
                  : cluster.nodeIds[0];
                return (
                  <button
                    className={`t3-ag-cluster-chip${hoveredClusterId === cluster.id ? " is-active" : ""}`}
                    key={cluster.id}
                    onClick={() => {
                      if (firstTarget !== undefined) onSelectAndFlyNode(firstTarget);
                    }}
                    onMouseEnter={() => onHoverClusterId(cluster.id)}
                    onMouseLeave={() => onHoverClusterId(null)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="t3-ag-dot"
                      style={{
                        backgroundColor: cluster.color,
                        boxShadow: `0 0 6px ${cluster.color}`,
                      }}
                    />
                    <span dir={textDirection(cluster.label)}>{cluster.label}</span>
                    <span className="t3-ag-chip-count">{cluster.nodeIds.length}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </aside>

      {tooltip !== null && tooltipStyle !== undefined && tooltipBadge !== null ? (
        <div className="t3-ag-tooltip" style={tooltipStyle}>
          <div className="t3-ag-tip-header">
            <span
              aria-hidden="true"
              className="t3-ag-dot"
              style={{
                backgroundColor: tooltip.node.color,
                boxShadow: `0 0 8px ${tooltip.node.color}`,
              }}
            />
            <span className="t3-ag-tip-title" dir={textDirection(tooltip.node.label)}>
              {tooltip.node.label}
            </span>
            <span className="t3-ag-badge" data-tone={tooltipBadge.tone}>
              {tooltipBadge.text}
            </span>
          </div>
          <div className="t3-ag-tip-step" dir="auto">
            {tooltip.node.stepLabel}
          </div>
          <div className="t3-ag-tip-stats">
            {tooltip.node.item !== null ? (
              <>
                <span>{formatGraphDuration(computeItemElapsedMs(tooltip.node.item, now))}</span>
                {tooltip.node.modelLabel !== null ? <span>· {tooltip.node.modelLabel}</span> : null}
                {tooltip.node.branchLabel !== null ? (
                  <span dir="ltr">· {tooltip.node.branchLabel}</span>
                ) : null}
                {tooltip.node.item.remoteLabel !== null ? (
                  <span>· {gt`on ${{ host: tooltip.node.item.remoteLabel }}`}</span>
                ) : null}
              </>
            ) : (
              <span>
                <T>
                  <Var>{tooltip.node.inDegree}</Var> in · <Var>{tooltip.node.outDegree}</Var> out
                </T>
              </span>
            )}
          </div>
        </div>
      ) : null}

      <div
        className={`t3-ag-hotkeys-card${hotkeysOpen ? "" : " is-collapsed"}`}
        data-ag-hotkeys-card=""
        data-open={hotkeysOpen ? "true" : "false"}
      >
        <div className="t3-ag-hk-header">
          <span className="t3-ag-section-label">
            <T>Hotkeys & Gestures</T>
          </span>
          <button
            aria-label={gt`Close hotkeys`}
            className="t3-ag-icon-btn t3-ag-icon-btn-xs"
            onClick={onToggleHotkeys}
            type="button"
          >
            <XIcon />
          </button>
        </div>
        <div className="t3-ag-hk-grid">
          {HOTKEY_ROWS.map((row) => (
            <div className="t3-ag-hk-row" key={row.id}>
              <span className="t3-ag-hk-key">
                {row.keyLabel !== undefined ? m(row.keyLabel) : row.keycap}
              </span>
              <span className="t3-ag-hk-desc">{m(row.desc)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="t3-ag-bottom-bar">
        <div className="t3-ag-telemetry" data-ag-telemetry="">
          <T>
            <Var>{model.nodes.length}</Var> NODES · <Var>{model.edges.length}</Var> LINKS ·{" "}
            <Var>{model.clusters.length}</Var> CLUSTERS · <Var>{dimensionLabel}</Var> ·{" "}
            <Var>{scopeTelemetryLabel}</Var>
          </T>
        </div>
        <button
          aria-pressed={hotkeysOpen}
          className={`t3-ag-hotkeys-btn${hotkeysOpen ? " is-active" : ""}`}
          data-ag-hotkeys-btn=""
          onClick={onToggleHotkeys}
          type="button"
        >
          <KeyboardMiniIcon />
          <span>
            <T>Hotkeys</T>
          </span>
        </button>
      </div>
    </div>
  );
}

function TuningSlider(props: {
  readonly label: string;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly value: number;
  readonly onChange: (value: number) => void;
}) {
  const { label, min, max, step, value, onChange } = props;
  return (
    <div className="t3-ag-slider-row">
      <div className="t3-ag-slider-header">
        <span>{label}</span>
        <span className="t3-ag-slider-val">{value.toFixed(2)}</span>
      </div>
      <input
        aria-label={label}
        className="t3-ag-slider-input"
        max={max}
        min={min}
        onChange={(event) => onChange(Number(event.target.value))}
        step={step}
        type="range"
        value={value}
      />
    </div>
  );
}

function SubagentNodeInspectorCard(props: {
  readonly model: SubagentGraphModel;
  readonly node: SubagentGraphNode;
  readonly summary: SubagentGraphSummary;
  readonly now: number;
  readonly scope: "global" | "local";
  readonly pathActive: boolean;
  readonly stoppingId: string | null;
  readonly onClose: () => void;
  readonly onSelectAndFlyNode: (nodeId: string) => void;
  readonly onHoverNodeId: (nodeId: string | null) => void;
  readonly onToggleScope: (centerId?: string) => void;
  readonly onTracePath: (nodeId: string) => void;
  readonly onTogglePin: (nodeId: string) => void;
  readonly onOpenNode: (node: SubagentGraphNode) => void;
  readonly onOpenNodeInMain: (node: SubagentGraphNode) => void;
  readonly onStopNode: (node: SubagentGraphNode) => void;
}) {
  const gt = useGT();
  const m = useMessages();

  const {
    model,
    node,
    summary,
    now,
    scope,
    pathActive,
    stoppingId,
    onClose,
    onSelectAndFlyNode,
    onHoverNodeId,
    onToggleScope,
    onTracePath,
    onTogglePin,
    onOpenNode,
    onOpenNodeInMain,
    onStopNode,
  } = props;

  const item = node.item;
  const connections = getConnectedSubagentNodes(model, node.id);
  const badge = badgeForNode(node, m);
  const isRunning = item !== null && item.status === "running";
  const elapsedMs = item !== null ? computeItemElapsedMs(item, now) : null;

  const metaParts: string[] = [];
  if (node.modelLabel !== null) metaParts.push(node.modelLabel);
  if (node.branchLabel !== null) metaParts.push(node.branchLabel);
  if (item !== null && item.remoteLabel !== null) {
    metaParts.push(gt`on ${{ host: item.remoteLabel }}`);
  }
  if (elapsedMs !== null) metaParts.push(formatGraphDuration(elapsedMs));
  if (item === null) {
    metaParts.push(gt`${{ incoming: node.inDegree }} in · ${{ outgoing: node.outDegree }} out`);
  }
  const metaText = metaParts.join(" · ");

  const canOpen = item !== null && (item.childThreadId !== null || item.remoteChild !== null);
  const canOpenInMain = item !== null && item.childThreadId !== null;
  const canStop = item !== null && item.canStop;

  return (
    <section
      aria-label={gt`Inspector for ${{ label: node.label }}`}
      className="t3-ag-inspector"
      data-ag-inspector={node.id}
      data-status={node.status}
    >
      <div className="t3-ag-insp-head">
        <span
          aria-hidden="true"
          className="t3-ag-dot t3-ag-dot-lg"
          style={{
            backgroundColor: node.color,
            boxShadow: `0 0 10px ${node.color}`,
          }}
        />
        <SharedTooltipTrigger
          label={node.label}
          render={
            <strong className="t3-ag-insp-title" dir={textDirection(node.label)}>
              {node.label}
            </strong>
          }
          side="top"
        />
        <span className="t3-ag-badge" data-tone={badge.tone}>
          {badge.text}
        </span>
        <button
          aria-label={gt`Close inspector`}
          className="t3-ag-icon-btn t3-ag-icon-btn-xs"
          onClick={onClose}
          type="button"
        >
          <XIcon />
        </button>
      </div>

      {metaText.length > 0 ? (
        <SharedTooltipTrigger
          label={metaText}
          render={<div className="t3-ag-insp-meta">{metaText}</div>}
          side="top"
        />
      ) : null}

      <div className="t3-ag-insp-sec">
        <div className="t3-ag-section-label">
          {item !== null ? (
            <T>Live activity</T>
          ) : node.kind === "hub" ? (
            <T>Session overview</T>
          ) : (
            <T>Cluster details</T>
          )}
        </div>

        {item !== null ? (
          <div className="t3-ag-insp-rows">
            <div className="t3-ag-insp-row">
              <span className="t3-ag-insp-row-k">
                {item.attentionLabel !== null ? (
                  <T context="inspector row label">Attention</T>
                ) : (
                  <T context="inspector row label">Step</T>
                )}
              </span>
              <SharedTooltipTrigger
                label={item.attentionLabel ?? item.stepLabel}
                render={
                  <span className="t3-ag-insp-row-v" dir="auto">
                    {item.attentionLabel ?? item.stepLabel}
                  </span>
                }
                side="top"
              />
              {item.isForked || item.branchLabel !== null ? (
                <SharedTooltipTrigger
                  label={
                    item.branchLabel !== null
                      ? gt`Branch: ${{ branch: item.branchLabel }}`
                      : gt`Forked`
                  }
                  render={
                    <span className="t3-ag-inline-tag">
                      <GitBranchIcon />
                    </span>
                  }
                  side="top"
                />
              ) : null}
            </div>

            {item.attentionLabel !== null && item.stepLabel !== item.attentionLabel ? (
              <div className="t3-ag-insp-row">
                <span className="t3-ag-insp-row-k">
                  <T context="inspector row label">Step</T>
                </span>
                <SharedTooltipTrigger
                  label={item.stepLabel}
                  render={
                    <span className="t3-ag-insp-row-v" dir="auto">
                      {item.stepLabel}
                    </span>
                  }
                  side="top"
                />
              </div>
            ) : null}

            <div className="t3-ag-insp-stream">
              {item.status === "failed" ? (
                <div className="t3-ag-stream-error" dir="auto">
                  {item.failureText ?? item.previewText ?? (
                    <T>Subagent failed without error details.</T>
                  )}
                </div>
              ) : item.previewText !== null ? (
                <div className="t3-ag-stream-snippet" dir="auto">
                  {item.previewText}
                </div>
              ) : (
                <div className="t3-ag-stream-empty">
                  {isRunning ? <T>Waiting for output…</T> : <T>No output preview yet.</T>}
                </div>
              )}
            </div>
          </div>
        ) : node.kind === "hub" ? (
          <div className="t3-ag-insp-rows">
            <div className="t3-ag-insp-row">
              <span className="t3-ag-insp-row-k">
                <T context="inspector row label">State</T>
              </span>
              <span className="t3-ag-insp-row-v">{node.stepLabel}</span>
            </div>
            <div className="t3-ag-insp-row">
              <span className="t3-ag-insp-row-k">
                <T context="inspector row label">Agents</T>
              </span>
              <span className="t3-ag-insp-row-v">
                <T>
                  <Var>{summary.running}</Var> running · <Var>{summary.done}</Var> done
                </T>
              </span>
            </div>
            <div className="t3-ag-insp-row">
              <span className="t3-ag-insp-row-k">
                <T context="inspector row label">Halted</T>
              </span>
              <span className="t3-ag-insp-row-v">
                <T>
                  <Var>{summary.failed}</Var> failed · <Var>{summary.stopped}</Var> stopped
                </T>
              </span>
            </div>
          </div>
        ) : (
          <div className="t3-ag-insp-rows">
            <div className="t3-ag-insp-row">
              <span className="t3-ag-insp-row-k">
                <T context="inspector row label">Group</T>
              </span>
              <span className="t3-ag-insp-row-v">{node.stepLabel}</span>
            </div>
          </div>
        )}
      </div>

      {connections.length > 0 ? (
        <div className="t3-ag-insp-sec">
          <div className="t3-ag-section-label">
            <T>
              Connections (<Var>{connections.length}</Var>)
            </T>
          </div>
          <div className="t3-ag-conn-grid">
            {connections.slice(0, 14).map((conn) => (
              <SharedTooltipTrigger
                key={conn.node.id}
                label={gt`Fly to ${{ label: conn.node.label }}`}
                render={
                  <button
                    className="t3-ag-conn-chip"
                    onClick={() => onSelectAndFlyNode(conn.node.id)}
                    onMouseEnter={() => onHoverNodeId(conn.node.id)}
                    onMouseLeave={() => onHoverNodeId(null)}
                    type="button"
                  >
                    <span
                      aria-hidden="true"
                      className="t3-ag-dot"
                      style={{
                        backgroundColor: conn.node.color,
                        boxShadow: `0 0 6px ${conn.node.color}`,
                      }}
                    />
                    <span className="t3-ag-conn-label" dir={textDirection(conn.node.label)}>
                      {conn.node.label}
                    </span>
                  </button>
                }
                side="top"
              />
            ))}
          </div>
        </div>
      ) : null}

      <div className="t3-ag-insp-actions">
        {canOpen ? (
          <button
            className="t3-ag-act-btn t3-ag-act-primary"
            onClick={() => onOpenNode(node)}
            type="button"
          >
            <ArrowUpRightIcon />
            <span>
              <T context="verb, opens a subagent">Open</T>
            </span>
          </button>
        ) : null}

        {canOpenInMain ? (
          <SharedTooltipTrigger
            label={gt`Open in main view`}
            render={
              <button
                className="t3-ag-act-btn"
                onClick={() => onOpenNodeInMain(node)}
                type="button"
              >
                <ExternalLinkIcon />
                <span>
                  <T context="verb, opens subagent in main chat view">Main</T>
                </span>
              </button>
            }
            side="top"
          />
        ) : null}

        {canStop ? (
          <button
            className="t3-ag-act-btn t3-ag-act-danger"
            disabled={stoppingId !== null}
            onClick={() => onStopNode(node)}
            type="button"
          >
            <SquareIcon />
            <span>
              <T context="verb, stops a running subagent">Stop</T>
            </span>
          </button>
        ) : null}

        <button
          aria-pressed={scope === "local"}
          className={`t3-ag-act-btn${scope === "local" ? " is-active" : ""}`}
          onClick={() => onToggleScope(node.id)}
          type="button"
        >
          <span>
            <T context="graph scope">Local</T>
          </span>
        </button>

        {node.id !== "main" ? (
          <button
            aria-pressed={pathActive}
            className={`t3-ag-act-btn${pathActive ? " is-active" : ""}`}
            data-ag-trace-btn=""
            onClick={() => onTracePath(node.id)}
            type="button"
          >
            <span>
              <T>Trace path</T>
            </span>
          </button>
        ) : (
          <button
            aria-pressed={node.pinned}
            className={`t3-ag-act-btn${node.pinned ? " is-active" : ""}`}
            onClick={() => onTogglePin(node.id)}
            type="button"
          >
            <PinIcon />
            <span>
              {node.pinned ? (
                <T context="graph node pin state">Pinned</T>
              ) : (
                <T context="verb, pins a graph node">Pin</T>
              )}
            </span>
          </button>
        )}
      </div>
    </section>
  );
}
