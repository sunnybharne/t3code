import { resolveSubagentMetadata } from "@t3tools/client-runtime/state/subagent-display";
import type {
  ThreadSubagentOverviewRow,
  ThreadSubagentsOverview,
} from "@t3tools/client-runtime/state/thread-subagents";
import { adaptThreadSubagentsToGraphInput } from "@t3tools/client-runtime/subagent-graph/adapter";
import { buildSubagentGraphData } from "@t3tools/client-runtime/subagent-graph/graph-data";
import {
  DEFAULT_SUBAGENT_GRAPH_SETTINGS,
  resolveStaticSubagentGraphTheme,
  type SubagentGraphSettings,
} from "@t3tools/client-runtime/subagent-graph/themes";
import type { SubagentGraphNode } from "@t3tools/client-runtime/subagent-graph/types";
import type { ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { msg, part, plural } from "gt-i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { View } from "nitro-ui-renderer";

import { useMessages } from "../../i18n/messages.ts";
import { useTheme } from "../../ui/theme.ts";
import { type PostToPage, WebView } from "../../ui/WebView.tsx";
import {
  buildSubagentGraphHtml,
  parseSubagentGraphMessage,
  type NitroSubagentGraphNodeKind,
  type NitroSubagentGraphSnapshot,
  type NitroSubagentGraphSnapshotEdge,
  type NitroSubagentGraphSnapshotNode,
} from "./subagentGraphDocument.ts";

const GRAPH_SETTINGS: SubagentGraphSettings = {
  ...DEFAULT_SUBAGENT_GRAPH_SETTINGS,
  showClusterNodes: false,
  showWaveLinks: false,
};

const ALLOWED_URLS = ["about:blank"] as const;
const FILL_LAYOUT = { flex: 1 } as const;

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
  readonly onOpenWorkflowMember: (childThreadId: ThreadId, title: string) => void;
  readonly onStopRow?: ((row: ThreadSubagentOverviewRow) => void) | undefined;
}

function toSnapshotNodeKind(kind: SubagentGraphNode["kind"]): NitroSubagentGraphNodeKind {
  return kind === "cluster" ? "hub" : kind;
}

function toSnapshotNode(
  node: SubagentGraphNode,
  edgeParentId: string | null,
  rowByNodeId: ReadonlyMap<string, ThreadSubagentOverviewRow>,
  workflowMemberThreadIdByNodeId: ReadonlyMap<string, ThreadId>,
  canInvokeStop: boolean,
): NitroSubagentGraphSnapshotNode {
  const item = node.item;
  const row = rowByNodeId.get(node.id);
  const canOpen =
    workflowMemberThreadIdByNodeId.has(node.id) ||
    (row !== undefined &&
      (row.childThreadId !== null ||
        row.subagent?.remoteChild !== undefined ||
        row.rawSubagent?.remoteChild !== undefined));
  return {
    id: node.id,
    parentId: node.kind === "hub" ? null : (item?.parentId ?? edgeParentId),
    label: node.label,
    status: node.status,
    kind: toSnapshotNodeKind(node.kind),
    stepLabel: item === null ? node.stepLabel : node.shortStepLabel,
    modelLabel: node.modelLabel,
    previewText: item?.previewText ?? null,
    canOpen,
    canStop: canInvokeStop && row !== undefined && item?.canStop === true,
    waveIndex: node.waveIndex,
    color: node.color,
  };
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
    onStopRow,
  } = props;
  const theme = useTheme();
  const m = useMessages();
  const isDark = theme.appearance === "dark";

  const [source] = useState(() => ({ html: buildSubagentGraphHtml() }));
  const [mountedAt] = useState(() => Date.now());
  const [generation, setGeneration] = useState(0);
  const postRef = useRef<PostToPage | null>(null);
  const readyRef = useRef(false);

  const graphTheme = useMemo(
    () => resolveStaticSubagentGraphTheme(isDark ? "nebula-violet" : "t3-adaptive"),
    [isDark],
  );

  const projectsByStringId = useMemo(
    () => new Map<string, OrchestrationProjectShell>(projectsById),
    [projectsById],
  );

  const currentProject = parentShell ? (projectsById.get(parentShell.projectId) ?? null) : null;

  const mainModelLabel = useMemo(() => {
    if (parentShell === null) return null;
    const provider = providersByInstanceId.get(parentShell.providerInstanceId);
    const metadata = resolveSubagentMetadata(
      {
        model: parentShell.modelSelection.model,
        modelSelection: parentShell.modelSelection,
        provider,
      },
      m,
    );
    return metadata.modelSlug !== null ? metadata.modelLabel : null;
  }, [m, parentShell, providersByInstanceId]);

  const { adapted, labelByNodeId, snapshot } = useMemo(() => {
    const adaptedData = adaptThreadSubagentsToGraphInput({
      overview,
      currentThreadId,
      mainThreadTitle: mainThreadTitle ?? parentShell?.title ?? null,
      mainThreadActive,
      mainModelLabel,
      currentThread: parentShell,
      currentProject,
      projectsById: projectsByStringId,
      providersByInstanceId,
      nowMs: mountedAt,
      resolveStop: onStopRow === undefined ? () => ({ canStop: false, stopKey: null }) : undefined,
      resolve: m,
    });

    let latestActivityMs = mountedAt;
    for (const item of adaptedData.items) {
      if (item.lastActivityAt > latestActivityMs) latestActivityMs = item.lastActivityAt;
    }

    const graphModel = buildSubagentGraphData({
      items: adaptedData.items,
      summary: adaptedData.summary,
      mainLabel: adaptedData.mainLabel,
      mainStatus: adaptedData.mainStatus,
      mainModelLabel: adaptedData.mainModelLabel,
      now: latestActivityMs,
      settings: GRAPH_SETTINGS,
      theme: graphTheme,
      scope: "global",
      localCenterId: null,
      searchQuery: "",
      resolve: m,
    });

    const nextLabelByNodeId = new Map<string, string>();
    const hasItems = adaptedData.items.length > 0;
    const parentByTargetId = new Map<string, string>();
    for (const edge of graphModel.edges) {
      if (!parentByTargetId.has(edge.targetId)) {
        parentByTargetId.set(edge.targetId, edge.sourceId);
      }
    }

    const nodes: NitroSubagentGraphSnapshotNode[] = hasItems
      ? graphModel.nodes.map((node) => {
          nextLabelByNodeId.set(node.id, node.label);
          return toSnapshotNode(
            node,
            parentByTargetId.get(node.id) ?? null,
            adaptedData.rowByNodeId,
            adaptedData.workflowMemberThreadIdByNodeId,
            onStopRow !== undefined,
          );
        })
      : [];

    const edges: NitroSubagentGraphSnapshotEdge[] = hasItems
      ? graphModel.edges.map((edge) => ({
          sourceId: edge.sourceId,
          targetId: edge.targetId,
          isRunning: edge.isRunning,
          kind: edge.kind,
        }))
      : [];

    const nodesCount =
      adaptedData.summary.running > 0
        ? m(
            msg`${{ running: adaptedData.summary.running }}/${{ total: adaptedData.summary.total }} running`,
          )
        : m(
            msg`${plural(
              { count: adaptedData.summary.total },
              {
                one: part`${{ count: adaptedData.summary.total }} agent`,
                other: part`${{ count: adaptedData.summary.total }} agents`,
              },
            )}`,
          );

    const nextSnapshot: NitroSubagentGraphSnapshot = {
      themeMode: isDark ? "dark" : "light",
      nodes,
      edges,
      summary: {
        total: adaptedData.summary.total,
        running: adaptedData.summary.running,
        done: adaptedData.summary.done,
        failed: adaptedData.summary.failed,
      },
      labels: {
        open: m(msg({ context: "verb, opens an agent thread" })`Open`),
        stop: m(msg({ context: "verb, button" })`Stop`),
        fit: m(msg({ context: "verb, fit graph to view" })`Fit`),
        layout: m(msg("Layout")),
        nodesCount,
        empty: m(msg("No agents yet")),
      },
    };

    return {
      adapted: adaptedData,
      labelByNodeId: nextLabelByNodeId,
      snapshot: nextSnapshot,
    };
  }, [
    currentProject,
    currentThreadId,
    graphTheme,
    isDark,
    m,
    mainModelLabel,
    mainThreadActive,
    mainThreadTitle,
    mountedAt,
    onStopRow,
    overview,
    parentShell,
    projectsByStringId,
    providersByInstanceId,
  ]);

  const latestRef = useRef({
    snapshot,
    adapted,
    labelByNodeId,
    onOpenRow,
    onOpenWorkflowMember,
    onStopRow,
    m,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      snapshot,
      adapted,
      labelByNodeId,
      onOpenRow,
      onOpenWorkflowMember,
      onStopRow,
      m,
    };
  });

  useEffect(() => {
    if (!readyRef.current) return;
    postRef.current?.(snapshot);
  }, [snapshot]);

  return (
    <View layout={FILL_LAYOUT} style={{ background: theme.screen }}>
      <WebView
        key={generation}
        source={source}
        allowedURLs={ALLOWED_URLS}
        javaScriptEnabled
        ephemeral
        nested
        scrollEnabled={false}
        layout={FILL_LAYOUT}
        onAttach={(post) => {
          postRef.current = post;
          return () => {
            if (postRef.current === post) {
              postRef.current = null;
              readyRef.current = false;
            }
          };
        }}
        onLoadEnd={() => {
          readyRef.current = true;
          postRef.current?.(latestRef.current.snapshot);
        }}
        onTerminate={() => {
          readyRef.current = false;
          setGeneration((current) => current + 1);
        }}
        onMessage={(data) => {
          const message = parseSubagentGraphMessage(data);
          if (message === null) return;
          const current = latestRef.current;
          if (message.type === "ready") {
            readyRef.current = true;
            postRef.current?.(current.snapshot);
            return;
          }
          if (message.type === "open") {
            const row = current.adapted.rowByNodeId.get(message.nodeId);
            if (row !== undefined) {
              current.onOpenRow(row);
              return;
            }
            const threadId = current.adapted.workflowMemberThreadIdByNodeId.get(message.nodeId);
            if (threadId !== undefined) {
              const label = current.labelByNodeId.get(message.nodeId) ?? current.m(msg("Subagent"));
              current.onOpenWorkflowMember(threadId, label);
            }
            return;
          }
          if (message.type === "stop") {
            const row = current.adapted.rowByNodeId.get(message.nodeId);
            if (row !== undefined) {
              current.onStopRow?.(row);
            }
          }
        }}
      />
    </View>
  );
}
