import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { OrchestrationV2ThreadShell } from "@t3tools/contracts/orchestrationV2";
import {
  isProviderAvailable,
  type ServerProvider,
  type ServerProviderModel,
} from "@t3tools/contracts/server";
import { createModelSelection, formatModelSlugName } from "@t3tools/shared/model";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";

import type { WorkflowDiagramNode, WorkflowDiagramNodeStatus } from "./threadWorkflowPanel.logic";

export const WORKFLOW_SPLIT_ALL_KEY = "workflow";

const REASONING_OPTION_IDS = new Set(["thought_level", "reasoningEffort", "effort"]);
const MEDIUM_EFFORT = "medium";
const DEFAULT_ANTIGRAVITY_FALLBACK_MODEL = "gemini-helium";
const MAX_TITLE_LENGTH = 60;
const MAX_PROMPT_SNIPPET_LENGTH = 500;

export type WorkflowSplitCheckTarget =
  | { readonly scope: "workflow" }
  | { readonly scope: "node"; readonly node: WorkflowDiagramNode };

export type WorkflowSplitCheckStatus = "idle" | "launching" | "running" | "completed" | "error";

export interface WorkflowSplitCheckView {
  readonly status: WorkflowSplitCheckStatus;
  readonly threadId?: ThreadId | undefined;
  readonly summary?: string | undefined;
}

function normalizeText(value: string | null | undefined): string {
  return value?.replace(/\s+/g, " ").trim() ?? "";
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`;
}

function isHeliumModel(model: Pick<ServerProviderModel, "slug" | "name">): boolean {
  return /\bhelium\b/i.test(model.slug) || /\bhelium\b/i.test(model.name);
}

function isNeonModel(model: Pick<ServerProviderModel, "slug" | "name">): boolean {
  return /\bneon\b/i.test(model.slug) || /\bneon\b/i.test(model.name);
}

function resolveMediumReasoningOptions(
  provider: ServerProvider,
  model: ServerProviderModel | undefined,
  existingOptions?: ModelSelection["options"],
): ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> {
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const reasoningDescriptor = descriptors.find(
    (descriptor) =>
      descriptor.type === "select" &&
      (descriptor.role === "reasoning" || REASONING_OPTION_IDS.has(descriptor.id)),
  );
  if (reasoningDescriptor && reasoningDescriptor.type === "select") {
    const mediumChoice = reasoningDescriptor.options.find(
      (choice) =>
        choice.id.toLowerCase() === MEDIUM_EFFORT || choice.label.toLowerCase() === MEDIUM_EFFORT,
    );
    const preserved = (existingOptions ?? []).filter(
      (option) => option.id !== reasoningDescriptor.id,
    );
    if (mediumChoice) {
      return [...preserved, { id: reasoningDescriptor.id, value: mediumChoice.id }];
    }
    return preserved;
  }

  // Antigravity lazily advertises `thought_level` after opening a session, so set medium directly.
  if (provider.driver === "antigravity") {
    const preserved = (existingOptions ?? []).filter(
      (option) => !REASONING_OPTION_IDS.has(option.id),
    );
    return [...preserved, { id: "thought_level", value: MEDIUM_EFFORT }];
  }

  return existingOptions ?? [];
}

function pickAntigravitySplitModel(
  providers: ReadonlyArray<ServerProvider>,
  now: number,
): ModelSelection | null {
  const antigravityProviders = providers.filter(
    (provider) =>
      provider.enabled && provider.driver === "antigravity" && isProviderAvailable(provider),
  );
  if (antigravityProviders.length === 0) return null;

  const findMatch = (
    predicate: (provider: ServerProvider, model: ServerProviderModel) => boolean,
    allowExhausted: boolean,
  ): ModelSelection | null => {
    for (const provider of antigravityProviders) {
      const match = provider.models.find(
        (model) =>
          model.slug !== ANTIGRAVITY_DEFAULT_MODEL &&
          predicate(provider, model) &&
          (allowExhausted || !exhaustedUsageWindow(provider, now, model.slug)),
      );
      if (match) {
        return createModelSelection(
          provider.instanceId,
          match.slug,
          resolveMediumReasoningOptions(provider, match),
        );
      }
    }
    return null;
  };

  // Prefer Helium Medium, then Neon Medium, then any non-exhausted concrete Antigravity model.
  const picked =
    findMatch((_provider, model) => isHeliumModel(model), false) ??
    findMatch((_provider, model) => isNeonModel(model), false) ??
    findMatch(() => true, false) ??
    findMatch((_provider, model) => isHeliumModel(model), true) ??
    findMatch((_provider, model) => isNeonModel(model), true) ??
    findMatch(() => true, true);
  if (picked) return picked;

  const firstProvider = antigravityProviders[0]!;
  return createModelSelection(
    firstProvider.instanceId,
    DEFAULT_ANTIGRAVITY_FALLBACK_MODEL,
    resolveMediumReasoningOptions(firstProvider, undefined),
  );
}

export function resolveWorkflowSplitModelSelection(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly fallbackSelection?: ModelSelection | null | undefined;
  readonly now?: number | undefined;
}): ModelSelection | undefined {
  const now = input.now ?? Date.now();
  const antigravity = pickAntigravitySplitModel(input.providers, now);
  if (antigravity !== null) return antigravity;

  const available = input.providers.filter(
    (provider) => provider.enabled && isProviderAvailable(provider),
  );
  if (input.fallbackSelection) {
    const provider = available.find(
      (candidate) => candidate.instanceId === input.fallbackSelection!.instanceId,
    );
    if (provider) {
      const model = provider.models.find(
        (candidate) => candidate.slug === input.fallbackSelection!.model,
      );
      return createModelSelection(
        provider.instanceId,
        input.fallbackSelection.model,
        resolveMediumReasoningOptions(provider, model, input.fallbackSelection.options),
      );
    }
  }

  for (const provider of available) {
    const model =
      provider.models.find((candidate) => candidate.isDefault) ?? provider.models[0] ?? undefined;
    if (model) {
      return createModelSelection(
        provider.instanceId,
        model.slug,
        resolveMediumReasoningOptions(provider, model),
      );
    }
  }

  return input.fallbackSelection ?? undefined;
}

export function formatWorkflowSplitModelLabel(
  selection: ModelSelection | undefined,
  providers: ReadonlyArray<ServerProvider>,
): string | null {
  if (!selection) return null;
  const provider = providers.find((candidate) => candidate.instanceId === selection.instanceId);
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  const modelName = model?.name ?? formatModelSlugName(selection.model);
  const effortOption = selection.options?.find(
    (option) =>
      typeof option.value === "string" &&
      (REASONING_OPTION_IDS.has(option.id) ||
        model?.capabilities?.optionDescriptors?.some(
          (descriptor) => descriptor.id === option.id && descriptor.role === "reasoning",
        )),
  );
  if (!effortOption || typeof effortOption.value !== "string") return modelName;
  const effortLabel =
    effortOption.value.slice(0, 1).toUpperCase() + effortOption.value.slice(1).toLowerCase();
  return `${modelName} · ${effortLabel}`;
}

export function resolveWorkflowSplitForkSourceThreadId(input: {
  readonly currentThreadId: ThreadId;
  readonly currentShell: Pick<
    OrchestrationV2ThreadShell,
    "id" | "lineage" | "delegatedFrom"
  > | null;
  readonly readShell: (
    threadId: ThreadId,
  ) => Pick<OrchestrationV2ThreadShell, "id" | "lineage" | "delegatedFrom"> | null;
}): ThreadId | null {
  const { currentShell } = input;
  if (currentShell === null) return null;
  const canFork = (shell: Pick<OrchestrationV2ThreadShell, "lineage" | "delegatedFrom">) =>
    shell.lineage.sideChat !== true &&
    shell.lineage.relationshipToParent !== "subagent" &&
    shell.delegatedFrom === undefined;
  if (canFork(currentShell)) return currentShell.id;
  const rootId = currentShell.lineage.rootThreadId;
  if (rootId === currentShell.id) return null;
  const rootShell = input.readShell(rootId);
  return rootShell !== null && canFork(rootShell) ? rootShell.id : null;
}

function collectSubagentNodes(
  nodes: ReadonlyArray<WorkflowDiagramNode>,
  out: WorkflowDiagramNode[] = [],
): WorkflowDiagramNode[] {
  for (const node of nodes) {
    if (node.kind === "subagent") out.push(node);
    if (node.children.length > 0) collectSubagentNodes(node.children, out);
  }
  return out;
}

function formatNodeLine(
  node: WorkflowDiagramNode,
  rootThreadId: ThreadId,
  includePrompt = true,
): string {
  const sendability =
    node.kind === "root"
      ? "sendable (root thread)"
      : node.origin === "provider_native"
        ? "read-only provider-native subagent (t3_thread_send refuses it; steer its parent thread instead)"
        : node.targetThreadId !== undefined
          ? "sendable delegated subagent"
          : "threadless subagent (inspect and steer its parent thread)";
  const parts = [
    `- "${node.title}"`,
    `status: ${node.status}`,
    node.kind === "root"
      ? `threadId: ${rootThreadId}`
      : node.targetThreadId !== undefined
        ? `threadId: ${node.targetThreadId}`
        : "threadId: none",
    ...(node.kind === "subagent" ? [`parentThreadId: ${node.parentThreadId ?? rootThreadId}`] : []),
    sendability,
  ];
  const snippet = includePrompt ? normalizeText(node.promptPreview) : "";
  if (snippet.length > 0) {
    parts.push(`task brief: "${truncateText(snippet, MAX_PROMPT_SNIPPET_LENGTH)}"`);
  }
  return parts.join(" | ");
}

export function buildWorkflowSplitCheckTitle(
  target: WorkflowSplitCheckTarget,
  rootTitle: string,
): string {
  const subject =
    normalizeText(target.scope === "node" ? target.node.title : rootTitle) || "Workflow";
  return truncateText(`Split check: ${subject}`, MAX_TITLE_LENGTH);
}

export function buildWorkflowSplitCheckPrompt(input: {
  readonly target: WorkflowSplitCheckTarget;
  readonly rootThreadId: ThreadId;
  readonly rootTitle: string;
  readonly rootStatus: WorkflowDiagramNodeStatus;
  readonly tree: WorkflowDiagramNode;
}): string {
  const allSubagents = collectSubagentNodes(input.tree.children);
  const lines: string[] = [
    "You are a fast workflow task-splitting reviewer triggered by the user from the Workflow view.",
    "Your job is to inspect what the target agent is currently doing, decide whether its remaining work should be divided into multiple parallel sub-tasks, and steer it (or its parent) if a split will genuinely speed up delivery without file/state conflicts.",
    "",
    `Root workflow thread: "${input.rootTitle}" (threadId: ${input.rootThreadId}, status: ${input.rootStatus})`,
  ];

  if (input.target.scope === "node") {
    const targetNode = input.target.node;
    lines.push("", "Target agent to check:");
    lines.push(formatNodeLine(targetNode, input.rootThreadId, true));
    const others = allSubagents.filter((candidate) => candidate.id !== targetNode.id);
    if (others.length > 0) {
      lines.push("", "Other subagents already in this workflow (do not duplicate their work):");
      for (const sibling of others) {
        lines.push(formatNodeLine(sibling, input.rootThreadId, false));
      }
    }
  } else {
    lines.push("", "Scope: Check the entire workflow.");
    if (allSubagents.length > 0) {
      const running = allSubagents.filter((node) => node.status === "running");
      const list = running.length > 0 ? running : allSubagents;
      lines.push(
        running.length > 0
          ? "Currently running subagents to inspect:"
          : "Subagents in this workflow:",
      );
      for (const subagent of list) {
        lines.push(formatNodeLine(subagent, input.rootThreadId, true));
      }
      if (running.length > 0 && running.length < allSubagents.length) {
        lines.push("", "Other non-running subagents already in this workflow:");
        for (const other of allSubagents) {
          if (other.status !== "running") {
            lines.push(formatNodeLine(other, input.rootThreadId, false));
          }
        }
      }
    } else {
      lines.push(
        "No subagents have been spawned yet. Inspect the root thread itself to see whether its current task should be split into parallel subagents.",
      );
    }
  }

  lines.push(
    "",
    "Instructions:",
    '1. Use `t3_thread_read` (if deferred, discover `t3_thread_read` and `t3_thread_send` via `tool_search` and call them with `tool_call`) with `view: "activity"`, `limit: 20`, and `maxCharsPerItem: 1200` on the target thread(s) above so you can see the exact task, recent tool calls, what is already done, and what remains.',
    "2. Decide strictly whether splitting is worthwhile:",
    "   - SPLIT when an agent is serially handling 2+ genuinely independent remaining deliverables/workstreams (e.g., separate assets, scenes, files, modules, or research tracks) with clean non-overlapping ownership, AND has not already delegated them or nearly finished.",
    "   - DO NOT SPLIT when the work is atomic, tightly coupled to the same files/state, already nearly finished (>75% done), or already adequately parallelized across existing subagents.",
    "3. Take action ONLY when a split is clearly worthwhile:",
    '   - If the target thread is sendable (root thread or app-owned delegated subagent), call `t3_thread_send` on that thread (`mode: "steer"` if running, else `"auto"`) telling it: (a) what to keep doing itself, (b) the exact independent remaining sub-tasks to delegate right now in parallel with non-overlapping file/asset boundaries, and (c) not to redo completed work.',
    '   - If the target is a read-only provider-native subagent (or threadless), do NOT call `t3_thread_send` on it. Instead, call `t3_thread_send` (`mode: "steer"` if running, else `"auto"`) on its parent thread naming the subagent, explaining which independent deliverables remain untouched, and recommending that the parent narrow that subagent (using its native subagent messaging tool if supported) and spawn separate parallel subagents for the untouched deliverables.',
    "   - If NO split is warranted, do NOT send any message to any thread.",
    "4. Reply with a short, scannable verdict:",
    "   - First line: `Verdict: Split triggered` or `Verdict: No split needed`",
    "   - What the inspected agent(s) are doing right now",
    "   - Proposed/triggered sub-tasks with clear boundaries (or why keeping it single-agent is better)",
    "   - Exact action taken (include the thread `link` if you sent a steer, or `None`).",
  );

  return lines.join("\n");
}

function summarizeAssistantVerdict(
  latestVisibleMessage: OrchestrationV2ThreadShell["latestVisibleMessage"],
): string | undefined {
  if (!latestVisibleMessage || latestVisibleMessage.role !== "assistant") return undefined;
  const firstNonEmptyLine = latestVisibleMessage.text
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/[*`_#]+/g, "")
        .replace(/^[>\s-]+/, "")
        .trim(),
    )
    .find((line) => line.length > 0);
  if (!firstNonEmptyLine) return undefined;
  return truncateText(firstNonEmptyLine, 120);
}

export function deriveWorkflowSplitCheckView(input: {
  readonly isLaunching: boolean;
  readonly threadId: ThreadId | undefined;
  readonly shell:
    | Pick<
        OrchestrationV2ThreadShell,
        "status" | "activeRunId" | "latestRunId" | "lastError" | "latestVisibleMessage"
      >
    | undefined;
}): WorkflowSplitCheckView {
  if (input.isLaunching) {
    return { status: "launching", ...(input.threadId ? { threadId: input.threadId } : {}) };
  }
  if (!input.threadId || !input.shell) {
    return { status: "idle" };
  }
  const { shell } = input;
  const summary = summarizeAssistantVerdict(shell.latestVisibleMessage);
  if (
    shell.activeRunId !== null ||
    shell.status === "preparing" ||
    shell.status === "queued" ||
    shell.status === "starting" ||
    shell.status === "running" ||
    shell.status === "waiting"
  ) {
    return { status: "running", threadId: input.threadId };
  }
  if (
    shell.status === "failed" ||
    shell.status === "cancelled" ||
    shell.status === "interrupted" ||
    (shell.lastError !== null && shell.lastError !== undefined && shell.lastError.trim().length > 0)
  ) {
    return {
      status: "error",
      threadId: input.threadId,
      ...(summary
        ? { summary }
        : shell.lastError
          ? { summary: truncateText(shell.lastError, 120) }
          : {}),
    };
  }
  if (shell.status === "completed" || shell.latestRunId !== null) {
    return {
      status: "completed",
      threadId: input.threadId,
      ...(summary ? { summary } : {}),
    };
  }
  return { status: "running", threadId: input.threadId };
}
