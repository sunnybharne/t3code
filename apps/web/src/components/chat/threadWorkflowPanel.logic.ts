import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItemStatus } from "@t3tools/contracts/orchestrationV2";
import { formatSubagentDisplayTitle } from "@t3tools/client-runtime/state/subagent-display";
import { promptTitle } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ThreadSubagentOverviewRow } from "@t3tools/client-runtime/state/thread-subagents";

import type { ThreadWorkflowCustomNode, WorkflowNodeStatus } from "../../threadWorkflowStore";

function nonEmptyTitle(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

export function resolveWorkflowSubagentTitle(
  row: ThreadSubagentOverviewRow,
  fallback: string,
): string {
  return formatSubagentDisplayTitle(
    nonEmptyTitle(row.workflowGroup?.workflow.workflowName) ??
      nonEmptyTitle(row.childShell?.title) ??
      nonEmptyTitle(row.subagent?.title) ??
      (row.subagent && row.subagent.prompt.trim().length > 0
        ? promptTitle(row.subagent.prompt)
        : null) ??
      fallback,
  );
}

export type WorkflowDiagramNodeStatus =
  | WorkflowNodeStatus
  | "idle"
  | "running"
  | "completed"
  | "error";

export interface WorkflowDiagramNode {
  readonly id: string;
  readonly kind: "root" | "subagent" | "custom";
  readonly title: string;
  readonly status: WorkflowDiagramNodeStatus;
  readonly colorIndex: number;
  readonly badge?: string | undefined;
  readonly targetThreadId?: ThreadId | undefined;
  readonly parentThreadId?: ThreadId | undefined;
  readonly origin?: "app_owned" | "provider_native" | undefined;
  readonly promptPreview?: string | undefined;
  readonly children: ReadonlyArray<WorkflowDiagramNode>;
}

export interface BuildThreadWorkflowTreeInput {
  readonly threadTitle: string | null | undefined;
  readonly fallbackTitle: string;
  readonly threadActive: boolean;
  readonly subagentRows: ReadonlyArray<ThreadSubagentOverviewRow>;
  readonly customNodes: ReadonlyArray<ThreadWorkflowCustomNode>;
  readonly resolveSubagentTitle: (row: ThreadSubagentOverviewRow) => string;
}

function mapSubagentStatus(
  status: OrchestrationV2TurnItemStatus,
  active: boolean,
): WorkflowDiagramNodeStatus {
  if (active) return "running";
  if (status === "failed" || status === "cancelled") return "error";
  if (status === "completed") return "completed";
  return "idle";
}

function buildSubagentChildren(
  rows: ReadonlyArray<ThreadSubagentOverviewRow>,
  resolveSubagentTitle: (row: ThreadSubagentOverviewRow) => string,
): ReadonlyArray<WorkflowDiagramNode> {
  if (rows.length === 0) return [];

  interface MutableSubagentNode {
    readonly id: string;
    readonly title: string;
    readonly status: WorkflowDiagramNodeStatus;
    readonly colorIndex: number;
    readonly targetThreadId: ThreadId | undefined;
    readonly parentThreadId: ThreadId;
    readonly origin: "app_owned" | "provider_native" | undefined;
    readonly promptPreview: string | undefined;
    readonly children: MutableSubagentNode[];
  }

  const byThreadId = new Map<ThreadId, MutableSubagentNode>();
  const topLevel: MutableSubagentNode[] = [];

  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]!;
    const rawOrigin = row.subagent?.origin ?? row.rawSubagent?.origin;
    const rawPrompt = row.subagent?.prompt ?? row.rawSubagent?.prompt;
    const promptPreview = nonEmptyTitle(rawPrompt) ?? undefined;
    const node: MutableSubagentNode = {
      id: `subagent:${row.key}`,
      title: resolveSubagentTitle(row),
      status: mapSubagentStatus(row.status, row.active || row.subtreeActive),
      colorIndex: (index + 1) % 6,
      targetThreadId: row.childThreadId ?? undefined,
      parentThreadId: row.parentThreadId,
      origin: rawOrigin === "app_owned" || rawOrigin === "provider_native" ? rawOrigin : undefined,
      promptPreview,
      children: [],
    };
    if (row.childThreadId !== null) byThreadId.set(row.childThreadId, node);
    const parent = row.depth > 0 ? byThreadId.get(row.parentThreadId) : undefined;
    if (parent) parent.children.push(node);
    else topLevel.push(node);
  }

  const freeze = (node: MutableSubagentNode): WorkflowDiagramNode => ({
    id: node.id,
    kind: "subagent",
    title: node.title,
    status: node.status,
    colorIndex: node.colorIndex,
    ...(node.targetThreadId === undefined ? {} : { targetThreadId: node.targetThreadId }),
    parentThreadId: node.parentThreadId,
    ...(node.origin === undefined ? {} : { origin: node.origin }),
    ...(node.promptPreview === undefined ? {} : { promptPreview: node.promptPreview }),
    children: node.children.map(freeze),
  });

  return topLevel.map(freeze);
}

function buildCustomChildren(
  customNodes: ReadonlyArray<ThreadWorkflowCustomNode>,
): ReadonlyArray<WorkflowDiagramNode> {
  if (customNodes.length === 0) return [];

  const byId = new Map<string, ThreadWorkflowCustomNode>();
  for (const node of customNodes) byId.set(node.id, node);

  const childrenByParent = new Map<string | null, ThreadWorkflowCustomNode[]>();
  for (const node of customNodes) {
    const parentId = node.parentId !== null && byId.has(node.parentId) ? node.parentId : null;
    const list = childrenByParent.get(parentId);
    if (list) list.push(node);
    else childrenByParent.set(parentId, [node]);
  }

  const visited = new Set<string>();
  const build = (node: ThreadWorkflowCustomNode): WorkflowDiagramNode => {
    visited.add(node.id);
    const children = (childrenByParent.get(node.id) ?? [])
      .filter((child) => !visited.has(child.id))
      .map(build);
    return {
      id: node.id,
      kind: "custom",
      title: node.title,
      status: node.status,
      colorIndex: node.colorIndex % 6,
      children,
    };
  };

  return (childrenByParent.get(null) ?? []).map(build);
}

export function buildThreadWorkflowTree(input: BuildThreadWorkflowTreeInput): WorkflowDiagramNode {
  const title = input.threadTitle?.trim() || input.fallbackTitle;
  const subagentChildren = buildSubagentChildren(input.subagentRows, input.resolveSubagentTitle);
  const customChildren = buildCustomChildren(input.customNodes);
  return {
    id: "root",
    kind: "root",
    title,
    status: input.threadActive ? "running" : "idle",
    colorIndex: 0,
    children: [...subagentChildren, ...customChildren],
  };
}

export function countWorkflowDescendants(node: WorkflowDiagramNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countWorkflowDescendants(child);
  }
  return count;
}

const CHART_ACCENT_VARS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
  "var(--chart-6)",
] as const;

export function workflowAccentColor(colorIndex: number): string {
  const normalized =
    ((colorIndex % CHART_ACCENT_VARS.length) + CHART_ACCENT_VARS.length) % CHART_ACCENT_VARS.length;
  return CHART_ACCENT_VARS[normalized] ?? CHART_ACCENT_VARS[0];
}
