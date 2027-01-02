import * as DateTime from "effect/DateTime";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import type { ServerProvider } from "@t3tools/contracts/server";
import { truncate } from "@t3tools/shared/String";
import { mSource, msg, type M } from "gt-i18n";

import {
  formatSubagentDisplayTitle,
  resolveSubagentMetadata,
  subagentCardDetail,
  subagentDetailPreview,
} from "../state/subagentDisplay.ts";
import {
  isTerminalSubagentStatus,
  promptTitle,
  workflowMemberCachedLabel,
  workflowMemberModelSelection,
  type RuntimeSubagent,
} from "../state/subagentRuntime.ts";
import type {
  ThreadSubagentOverviewRow,
  ThreadSubagentsOverview,
} from "../state/threadSubagents.ts";
import type {
  SubagentGraphItem,
  SubagentGraphRemoteChild,
  SubagentGraphStatus,
  SubagentGraphSummary,
} from "./types.ts";

const PREVIEW_MAX_LENGTH = 280;
const STEP_LABEL_MAX_LENGTH = 80;
const SHORT_STEP_LABEL_MAX_LENGTH = 28;
const EMPTY_ROWS: ReadonlyArray<ThreadSubagentOverviewRow> = [];

export interface AdaptThreadSubagentsInput {
  readonly overview: ThreadSubagentsOverview;
  readonly currentThreadId: ThreadId;
  readonly mainThreadTitle?: string | null | undefined;
  readonly mainThreadActive?: boolean | undefined;
  readonly mainModelLabel?: string | null | undefined;
  readonly currentThread?:
    | Pick<OrchestrationV2ThreadShell, "projectId" | "worktreePath" | "branch">
    | null
    | undefined;
  readonly currentProject?: Pick<OrchestrationProjectShell, "workspaceRoot"> | null | undefined;
  readonly projectsById?:
    | ReadonlyMap<string, Pick<OrchestrationProjectShell, "id" | "title" | "workspaceRoot">>
    | undefined;
  readonly providersByInstanceId?:
    | ReadonlyMap<string, Pick<ServerProvider, "instanceId" | "driver" | "models">>
    | undefined;
  readonly nowMs?: number | undefined;
  readonly resolveStop?:
    | ((row: ThreadSubagentOverviewRow) => {
        readonly canStop: boolean;
        readonly stopKey: string | null;
      })
    | undefined;
  readonly resolveAttention?: ((row: ThreadSubagentOverviewRow) => string | null) | undefined;
  readonly resolve?: M | undefined;
}

export interface AdaptedSubagentGraphData {
  readonly mainLabel: string;
  readonly mainStatus: SubagentGraphStatus;
  readonly mainModelLabel: string | null;
  readonly items: readonly SubagentGraphItem[];
  readonly summary: SubagentGraphSummary;
  readonly rowByNodeId: ReadonlyMap<string, ThreadSubagentOverviewRow>;
  readonly workflowMemberThreadIdByNodeId: ReadonlyMap<string, ThreadId>;
}

export function mapOrchestrationStatusToGraphStatus(
  status: string | null | undefined,
): SubagentGraphStatus {
  switch (status) {
    case "pending":
    case "running":
    case "waiting":
    case "in_progress":
      return "running";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "stopped";
    default:
      return "done";
  }
}

function nonEmpty(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : null;
}

function dateTimeToEpochMs(value: DateTime.Utc | null | undefined): number | null {
  return value == null ? null : DateTime.toEpochMillis(value);
}

function isoToEpochMs(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function cleanPreview(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^Requested model [^;\n]+;\s*the provider reported running [^\n]+?\.(?=\s|$)\s*/i, "")
    .replace(
      /\[([^\]]+)(?:$|\](?:(\([^)\s]*(?:\)|$))|\((?:[^)\s]*\]\()?)?)/g,
      (match, label: string, destination?: string) => (destination === undefined ? match : label),
    )
    .replace(/[*`#]+/g, "")
    .trim();
  const detail = subagentCardDetail(cleaned.length > 0 ? cleaned : raw);
  if (detail === null) return null;
  return detail.length > PREVIEW_MAX_LENGTH ? truncate(detail, PREVIEW_MAX_LENGTH) : detail;
}

function uniqueTags(candidates: ReadonlyArray<string | null | undefined>): readonly string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const candidate of candidates) {
    const trimmed = nonEmpty(candidate);
    if (trimmed === null || seen.has(trimmed)) continue;
    seen.add(trimmed);
    tags.push(trimmed);
  }
  return tags;
}

function resolveStatusText(rawStatus: string, status: SubagentGraphStatus, resolve: M): string {
  switch (rawStatus) {
    case "pending":
    case "queued":
    case "preparing":
    case "starting":
      return resolve(msg({ context: "agent status" })`Queued`);
    case "running":
    case "in_progress":
      return resolve(msg({ context: "agent status" })`Running`);
    case "waiting":
    case "blocked":
      return resolve(msg({ context: "agent status" })`Waiting`);
    case "completed":
      return resolve(msg({ context: "agent status" })`Done`);
    case "failed":
    case "error":
      return resolve(msg({ context: "agent status" })`Failed`);
    case "cancelled":
    case "interrupted":
      return resolve(msg({ context: "agent status" })`Stopped`);
    case "idle":
      return resolve(msg({ context: "agent status" })`Idle`);
    default:
      switch (status) {
        case "running":
          return resolve(msg({ context: "agent status" })`Running`);
        case "failed":
          return resolve(msg({ context: "agent status" })`Failed`);
        case "stopped":
          return resolve(msg({ context: "agent status" })`Stopped`);
        case "done":
          return resolve(msg({ context: "agent status" })`Done`);
      }
  }
}

function resolveStepLabels(input: {
  readonly rawStatus: string;
  readonly status: SubagentGraphStatus;
  readonly parked: boolean;
  readonly attentionLabel: string | null;
  readonly previewText: string | null;
  readonly cached?: boolean | undefined;
  readonly resolve: M;
}): { readonly stepLabel: string; readonly shortStepLabel: string } {
  if (input.attentionLabel !== null) {
    return {
      stepLabel: truncate(input.attentionLabel, STEP_LABEL_MAX_LENGTH),
      shortStepLabel: truncate(input.attentionLabel, SHORT_STEP_LABEL_MAX_LENGTH),
    };
  }
  if (input.parked) {
    const waiting = input.resolve(msg({ context: "agent status" })`Waiting`);
    return { stepLabel: waiting, shortStepLabel: waiting };
  }
  const baseStatus =
    input.cached === true && input.status === "done"
      ? workflowMemberCachedLabel(input.resolve)
      : resolveStatusText(input.rawStatus, input.status, input.resolve);
  const stepSource = input.previewText ?? baseStatus;
  const shortSource =
    input.status === "running" && input.previewText !== null ? input.previewText : baseStatus;
  return {
    stepLabel: truncate(stepSource, STEP_LABEL_MAX_LENGTH),
    shortStepLabel: truncate(shortSource, SHORT_STEP_LABEL_MAX_LENGTH),
  };
}

export function adaptThreadSubagentsToGraphInput(
  input: AdaptThreadSubagentsInput,
): AdaptedSubagentGraphData {
  const resolve = input.resolve ?? mSource;
  const nowMs = input.nowMs ?? DateTime.toEpochMillis(DateTime.nowUnsafe());
  const { overview } = input;
  const items: SubagentGraphItem[] = [];
  const rowByNodeId = new Map<string, ThreadSubagentOverviewRow>();
  const workflowMemberThreadIdByNodeId = new Map<string, ThreadId>();
  const visitedWorkflowMemberThreads = new Set<ThreadId>([input.currentThreadId]);

  const emitWorkflowMember = (params: {
    readonly member: RuntimeSubagent;
    readonly phaseTitle: string | null;
    readonly parentRow: ThreadSubagentOverviewRow;
    readonly parentId: string;
    readonly parentDepth: number;
    readonly parentStartedAt: number;
    readonly parentLastActivityAt: number;
    readonly providerInstanceId:
      | NonNullable<ThreadSubagentOverviewRow["subagent"]>["providerInstanceId"]
      | undefined;
    readonly provider: Pick<ServerProvider, "instanceId" | "driver" | "models"> | undefined;
  }): void => {
    const { member, parentRow, parentId, provider, providerInstanceId } = params;
    const memberNodeId = `${parentId}:member:${member.id}`;
    const memberDepth = params.parentDepth + 1;
    const memberStatus = mapOrchestrationStatusToGraphStatus(member.status);
    const memberThreadId = member.childThreadId as ThreadId | null;

    const descendants =
      memberThreadId !== null && !visitedWorkflowMemberThreads.has(memberThreadId)
        ? (overview.workflowMemberDescendants.get(memberThreadId) ?? EMPTY_ROWS)
        : EMPTY_ROWS;
    const descendantBaseDepth =
      descendants.length === 0
        ? 1
        : descendants.reduce(
            (min, descendant) => Math.min(min, descendant.depth),
            descendants[0]!.depth,
          );
    const directDescendantCount =
      descendants.length === 0
        ? 0
        : descendants.filter((descendant) => descendant.depth === descendantBaseDepth).length;

    const startedAtMs = isoToEpochMs(member.startedAt);
    const firstSeenAtMs = isoToEpochMs(member.firstSeenAt);
    const completedAtMs = isoToEpochMs(member.completedAt);
    const updatedAtMs = isoToEpochMs(member.updatedAt);
    const startedAt =
      startedAtMs ?? firstSeenAtMs ?? updatedAtMs ?? completedAtMs ?? params.parentStartedAt;
    const endedAt = memberStatus === "running" ? null : (completedAtMs ?? updatedAtMs ?? null);
    const lastActivityAt =
      updatedAtMs ?? completedAtMs ?? startedAtMs ?? firstSeenAtMs ?? params.parentLastActivityAt;

    const memberModelSelection =
      providerInstanceId !== undefined
        ? workflowMemberModelSelection(member, providerInstanceId)
        : undefined;
    const memberMetadata =
      member.model !== null && member.model.trim().length > 0
        ? resolveSubagentMetadata(
            {
              model: member.model,
              modelSelection: memberModelSelection,
              provider,
            },
            resolve,
          )
        : null;
    const modelLabel =
      memberMetadata !== null && memberMetadata.modelSlug !== null
        ? memberMetadata.modelLabel
        : null;

    const previewText = cleanPreview(
      isTerminalSubagentStatus(member.status)
        ? (member.error ?? member.result ?? member.progress)
        : (member.progress ?? member.result),
    );
    const failureText = memberStatus === "failed" ? (previewText ?? resolve(msg("Failed"))) : null;
    const { stepLabel, shortStepLabel } = resolveStepLabels({
      rawStatus: member.status,
      status: memberStatus,
      parked: false,
      attentionLabel: null,
      previewText,
      cached: member.cached,
      resolve,
    });

    const resolvedPhaseTitle = nonEmpty(params.phaseTitle) ?? nonEmpty(member.phaseTitle);
    const tags = uniqueTags([
      resolvedPhaseTitle,
      member.role,
      member.cached === true ? workflowMemberCachedLabel(resolve) : null,
    ]);

    items.push({
      id: memberNodeId,
      parentId,
      label: formatSubagentDisplayTitle(nonEmpty(member.title) ?? resolve(msg("Subagent"))),
      status: memberStatus,
      rawStatus: member.status,
      isWorkflow: false,
      isRemote: false,
      remoteLabel: null,
      isForked: false,
      depth: memberDepth,
      startedAt,
      endedAt,
      lastActivityAt,
      childCount: directDescendantCount,
      modelLabel,
      branchLabel: null,
      stepLabel,
      shortStepLabel,
      previewText,
      failureText,
      attentionLabel: null,
      tags,
      childThreadId: member.childThreadId,
      remoteChild: null,
      canStop: false,
      stopKey: null,
      rowKey: parentRow.key,
    });

    if (memberThreadId !== null) {
      workflowMemberThreadIdByNodeId.set(memberNodeId, memberThreadId);
    }

    if (memberThreadId !== null && descendants.length > 0) {
      visitedWorkflowMemberThreads.add(memberThreadId);
      const descendantStack: Array<{ readonly depth: number; readonly id: string }> = [];
      for (const descendant of descendants) {
        while (descendantStack.length > 0 && descendantStack.at(-1)!.depth >= descendant.depth) {
          descendantStack.pop();
        }
        const descendantParentId = descendantStack.at(-1)?.id ?? memberNodeId;
        const descendantDepth =
          memberDepth + 1 + Math.max(0, descendant.depth - descendantBaseDepth);
        emitRow(descendant, descendantParentId, descendantDepth);
        descendantStack.push({ depth: descendant.depth, id: descendant.key });
      }
    }
  };

  const emitRow = (
    row: ThreadSubagentOverviewRow,
    parentId: string | null,
    depth: number,
  ): void => {
    const { subagent, rawSubagent, childShell, workflowGroup } = row;
    const id = row.key;
    const status = mapOrchestrationStatusToGraphStatus(row.status);
    const active = row.active || status === "running";

    const label = formatSubagentDisplayTitle(
      nonEmpty(workflowGroup?.workflow.workflowName) ??
        nonEmpty(childShell?.title) ??
        nonEmpty(subagent?.title) ??
        (subagent?.prompt.trim() ? promptTitle(subagent.prompt) : null) ??
        resolve(msg("Subagent")),
    );

    const startedAtMs = dateTimeToEpochMs(row.startedAt);
    const completedAtMs = dateTimeToEpochMs(row.completedAt);
    const updatedAtMs = dateTimeToEpochMs(row.updatedAt);
    const startedAt = startedAtMs ?? updatedAtMs ?? completedAtMs ?? nowMs;
    const endedAt = active ? null : (completedAtMs ?? updatedAtMs ?? null);
    const lastActivityAt = updatedAtMs ?? completedAtMs ?? startedAtMs ?? nowMs;

    const reportedModel = nonEmpty(subagent?.executedModel) ?? nonEmpty(subagent?.model);
    const metadataSelection =
      subagent?.modelSelection ?? (reportedModel !== null ? undefined : childShell?.modelSelection);
    const providerInstanceId =
      metadataSelection?.instanceId ??
      subagent?.providerInstanceId ??
      childShell?.providerInstanceId;
    const provider =
      providerInstanceId !== undefined
        ? input.providersByInstanceId?.get(providerInstanceId)
        : undefined;
    const childProject =
      childShell?.projectId !== undefined
        ? input.projectsById?.get(childShell.projectId)
        : undefined;
    const metadata = resolveSubagentMetadata(
      {
        model: reportedModel,
        modelSelection: metadataSelection,
        provider,
        parentThread: input.currentThread,
        childThread: childShell,
        parentProject: input.currentProject,
        childProject,
      },
      resolve,
    );
    const modelLabel = metadata.modelSlug !== null ? metadata.modelLabel : null;
    const branchLabel =
      childShell?.branch && childShell.branch !== input.currentThread?.branch
        ? childShell.branch
        : null;

    const remoteSource = subagent?.remoteChild ?? rawSubagent?.remoteChild ?? null;
    const remoteChild: SubagentGraphRemoteChild | null =
      remoteSource === null
        ? null
        : {
            environmentId: remoteSource.environmentId,
            threadId: remoteSource.threadId,
            label: remoteSource.label,
          };
    const isRemote = remoteChild !== null;
    const remoteLabel = remoteChild === null ? null : nonEmpty(remoteChild.label);
    const isForked =
      childShell !== null &&
      (childShell.lineage.relationshipToParent === "fork" ||
        childShell.forkedFrom?.type === "run" ||
        childShell.forkedFrom?.type === "provider_thread");

    const attentionLabel = nonEmpty(input.resolveAttention?.(row));
    const previewText =
      (subagent ? cleanPreview(subagentDetailPreview(subagent)) : null) ??
      (childShell?.latestVisibleMessage?.role === "assistant"
        ? cleanPreview(childShell.latestVisibleMessage.text)
        : null);
    const failureText = status === "failed" ? (previewText ?? resolve(msg("Failed"))) : null;
    const parked = row.status === "idle" && rawSubagent?.parked === true;
    const { stepLabel, shortStepLabel } = resolveStepLabels({
      rawStatus: row.status,
      status,
      parked,
      attentionLabel,
      previewText,
      resolve,
    });

    const stop =
      input.resolveStop !== undefined
        ? input.resolveStop(row)
        : {
            canStop: row.stopTarget !== null,
            stopKey: row.stopTarget === null ? null : row.key,
          };

    const workflowMemberCount =
      workflowGroup === null
        ? 0
        : workflowGroup.phases.reduce((sum, phase) => sum + phase.members.length, 0) +
          workflowGroup.unphasedMembers.length;

    const tags = uniqueTags([
      ...(childShell?.tags ?? []),
      workflowGroup !== null ? resolve(msg("Workflow")) : null,
      remoteLabel,
      isForked ? resolve(msg("Forked")) : null,
    ]);

    items.push({
      id,
      parentId,
      label,
      status,
      rawStatus: row.status,
      isWorkflow: workflowGroup !== null,
      isRemote,
      remoteLabel,
      isForked,
      depth,
      startedAt,
      endedAt,
      lastActivityAt,
      childCount: row.childCount + workflowMemberCount,
      modelLabel,
      branchLabel,
      stepLabel,
      shortStepLabel,
      previewText,
      failureText,
      attentionLabel,
      tags,
      childThreadId: row.childThreadId,
      remoteChild,
      canStop: stop.canStop,
      stopKey: stop.stopKey,
      rowKey: row.key,
    });

    rowByNodeId.set(id, row);

    if (workflowGroup !== null) {
      for (const phase of workflowGroup.phases) {
        for (const member of phase.members) {
          emitWorkflowMember({
            member,
            phaseTitle: phase.title,
            parentRow: row,
            parentId: id,
            parentDepth: depth,
            parentStartedAt: startedAt,
            parentLastActivityAt: lastActivityAt,
            providerInstanceId,
            provider,
          });
        }
      }
      for (const member of workflowGroup.unphasedMembers) {
        emitWorkflowMember({
          member,
          phaseTitle: member.phaseTitle,
          parentRow: row,
          parentId: id,
          parentDepth: depth,
          parentStartedAt: startedAt,
          parentLastActivityAt: lastActivityAt,
          providerInstanceId,
          provider,
        });
      }
    }
  };

  const depthStack: Array<{ readonly depth: number; readonly id: string }> = [];
  for (const row of overview.rows) {
    while (depthStack.length > 0 && depthStack.at(-1)!.depth >= row.depth) {
      depthStack.pop();
    }
    const parentId = row.depth > 0 ? (depthStack.at(-1)?.id ?? null) : null;
    depthStack.push({ depth: row.depth, id: row.key });
    emitRow(row, parentId, row.depth);
  }

  let running = 0;
  let done = 0;
  let failed = 0;
  let stopped = 0;
  let earliestStartAt: number | null = null;
  for (const item of items) {
    switch (item.status) {
      case "running":
        running += 1;
        break;
      case "done":
        done += 1;
        break;
      case "failed":
        failed += 1;
        break;
      case "stopped":
        stopped += 1;
        break;
    }
    if (earliestStartAt === null || item.startedAt < earliestStartAt) {
      earliestStartAt = item.startedAt;
    }
  }

  const summary: SubagentGraphSummary = {
    total: items.length,
    running,
    done,
    failed,
    stopped,
    earliestStartAt,
  };

  const mainStatus: SubagentGraphStatus =
    input.mainThreadActive === true || summary.running > 0
      ? "running"
      : summary.failed > 0
        ? "failed"
        : "done";

  return {
    mainLabel: nonEmpty(input.mainThreadTitle) ?? resolve(msg("Main thread")),
    mainStatus,
    mainModelLabel: nonEmpty(input.mainModelLabel),
    items,
    summary,
    rowByNodeId,
    workflowMemberThreadIdByNodeId,
  };
}
