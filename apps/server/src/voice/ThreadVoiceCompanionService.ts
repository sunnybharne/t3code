import { TextGenerationError } from "@t3tools/contracts/git";
import {
  orchestrationV2SubagentDisplayStatus,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type OrchestrationV2Run,
  type OrchestrationV2RuntimeRequest,
  type OrchestrationV2Subagent,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  ThreadVoiceCompanionError,
  type ThreadVoiceCompanionAskInput,
  type ThreadVoiceCompanionAskResult,
  type ThreadVoiceCompanionTurn,
} from "@t3tools/contracts/threadVoiceCompanion";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveVoiceCompanionModelSelection } from "@t3tools/shared/serverSettings";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import { ProjectionStoreThreadNotFoundError } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";

const COMPANION_RESPONSE_TIMEOUT = "60 seconds" as const;
const BRIEFING_CACHE_TTL_MS = 10 * 60_000;
const BRIEFING_CACHE_MAX_ENTRIES = 64;
const MAX_RECENT_MESSAGES = 20;
const MAX_LATEST_MESSAGE_CHARS = 6_000;
const MAX_OLDER_MESSAGE_CHARS = 1_400;
const MAX_DELEGATED_COMPLETION_MESSAGE_CHARS = 400;
const MAX_TOTAL_CONVERSATION_CHARS = 18_000;
const MAX_COMMAND_OUTPUT_SNIPPET_CHARS = 350;
const MAX_TOOL_OUTPUT_SNIPPET_CHARS = 240;
const MAX_NOTIFICATION_DETAIL_CHARS = 260;
const MAX_SUBAGENT_RESULT_CHARS = 600;
const MAX_SUBAGENT_PROGRESS_CHARS = 260;
const MAX_TOOL_LINES = 30;
const MAX_HISTORY_TURNS = 12;

const isProjectionStoreThreadNotFoundError = Schema.is(ProjectionStoreThreadNotFoundError);
const isTextGenerationError = Schema.is(TextGenerationError);

function truncateText(text: string, maxChars: number): string {
  const normalized = text.trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`;
}

function compactLine(text: string, maxChars: number): string {
  return truncateText(text.replace(/\s+/g, " "), maxChars);
}

function compactTail(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) return "";
  const window = trimmed.length > maxChars * 8 ? trimmed.slice(-(maxChars * 8)) : trimmed;
  const normalized = window.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars && window.length === trimmed.length) return normalized;
  const tail = normalized
    .slice(Math.max(0, normalized.length - Math.max(0, maxChars - 1)))
    .trimStart();
  return `…${tail}`;
}

function formatUnknownSnippet(value: unknown, maxChars: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return compactLine(value, maxChars);
  try {
    const serialized = JSON.stringify(value);
    return serialized ? compactLine(serialized, maxChars) : "";
  } catch {
    return compactLine(String(value), maxChars);
  }
}

function turnItemOutputLength(item: OrchestrationV2TurnItem): number {
  switch (item.type) {
    case "command_execution":
      return item.output?.length ?? 0;
    case "dynamic_tool":
      if (typeof item.output === "string") return item.output.length;
      if (item.output !== undefined) {
        try {
          return JSON.stringify(item.output).length;
        } catch {
          return 1;
        }
      }
      return 0;
    case "assistant_message":
    case "user_message":
    case "reasoning":
      return item.text.length;
    case "proposed_plan":
      return item.markdown.length;
    case "notification":
      return item.summary.length + (item.detail?.length ?? 0);
    case "todo_list":
      return item.steps.length;
    case "subagent":
      return (item.result?.length ?? 0) + (item.progress?.length ?? 0);
    default:
      return 0;
  }
}

function turnItemCacheSignature(item: OrchestrationV2TurnItem | undefined): string {
  if (!item) return "none";
  const exitCode = item.type === "command_execution" ? String(item.exitCode ?? "") : "";
  return `${item.id}:${item.type}:${item.status}:${exitCode}:${turnItemOutputLength(item)}:${DateTime.toEpochMillis(item.updatedAt)}`;
}

function isDelegatedCompletionMessage(message: OrchestrationV2ConversationMessage): boolean {
  if (message.role !== "user") return false;
  if (message.delegatedCompletion !== undefined) return true;
  if (message.notification?.source.kind === "delegated_task") return true;
  const trimmed = message.text.trimStart();
  if (trimmed.startsWith('Delegated task "')) return true;
  return (
    message.createdBy !== "user" &&
    (trimmed.startsWith("Delegated task ") || trimmed.startsWith("Delegated tasks "))
  );
}

function formatThreadStatus(
  latestRun: OrchestrationV2Run | undefined,
  pendingRequests: ReadonlyArray<OrchestrationV2RuntimeRequest>,
): string {
  if (pendingRequests.length > 0) {
    const kinds = [...new Set(pendingRequests.map((request) => request.kind))];
    if (kinds.includes("user_input")) return "waiting_for_input";
    return "waiting_for_approval";
  }
  return latestRun?.status ?? "idle";
}

function buildActivityDigest(
  runs: ReadonlyArray<OrchestrationV2Run>,
  turnItems: ReadonlyArray<OrchestrationV2TurnItem>,
  pendingRequests: ReadonlyArray<OrchestrationV2RuntimeRequest>,
  subagents: ReadonlyArray<OrchestrationV2Subagent>,
): string {
  const latestRun = runs.at(-1);
  const recentRunIds = new Set(runs.slice(-6).map((run) => run.id));
  const pendingRequestIds = new Set(pendingRequests.map((request) => request.id));
  const scopedItems =
    recentRunIds.size > 0
      ? turnItems.filter(
          (item) =>
            (item.runId !== null && recentRunIds.has(item.runId)) ||
            (item.runId === null && item.type === "notification"),
        )
      : turnItems.slice(-60);

  const sections: string[] = [];

  let latestTodo: Extract<OrchestrationV2TurnItem, { type: "todo_list" }> | undefined;
  for (let index = turnItems.length - 1; index >= 0; index--) {
    const candidate = turnItems[index];
    if (candidate?.type === "todo_list") {
      latestTodo = candidate;
      break;
    }
  }
  if (latestTodo && latestTodo.steps.length > 0) {
    const lines = latestTodo.steps.map(
      (step) => `- [${step.status}] ${compactLine(step.text, 180)}`,
    );
    const heading =
      latestRun === undefined
        ? "Checklist / plan steps:"
        : latestTodo.runId === latestRun.id
          ? "Checklist / plan steps (from latest run):"
          : "Checklist / plan steps (from an earlier run; verify against newer messages and commands):";
    sections.push(`${heading}\n${lines.join("\n")}`);
  }

  const pendingLines: string[] = [];
  for (const item of turnItems) {
    if (item.type === "approval_request" && pendingRequestIds.has(item.requestId)) {
      const detail = compactLine(item.prompt ?? item.reason ?? item.requestKind, 240);
      pendingLines.push(`- Approval needed (${item.requestKind}): ${detail}`);
    } else if (item.type === "user_input_request" && pendingRequestIds.has(item.requestId)) {
      const questions = item.questions
        .map((question) => `${question.header}: ${question.question}`)
        .join(" | ");
      pendingLines.push(`- Input needed: ${compactLine(questions, 300)}`);
    }
  }
  if (pendingLines.length > 0) {
    sections.push(`Pending requests waiting on user:\n${pendingLines.join("\n")}`);
  }

  const fileEdits = new Map<string, { additions: number; deletions: number; operation?: string }>();
  for (const item of scopedItems) {
    if (item.type !== "file_change") continue;
    const prev = fileEdits.get(item.fileName) ?? { additions: 0, deletions: 0 };
    fileEdits.set(item.fileName, {
      additions: prev.additions + (item.additions ?? 0),
      deletions: prev.deletions + (item.deletions ?? 0),
      ...(item.operation !== undefined ? { operation: item.operation } : {}),
    });
  }
  if (fileEdits.size > 0) {
    const lines = [...fileEdits.entries()].slice(0, MAX_TOOL_LINES).map(([fileName, stats]) => {
      const op = stats.operation ? ` (${stats.operation})` : "";
      const delta =
        stats.additions > 0 || stats.deletions > 0
          ? ` +${stats.additions}/-${stats.deletions}`
          : "";
      return `- ${fileName}${op}${delta}`;
    });
    sections.push(`Files touched in recent run(s):\n${lines.join("\n")}`);
  }

  const commandLines: string[] = [];
  const toolLines: string[] = [];
  const notificationLines: string[] = [];
  const errorLines: string[] = [];
  let latestPlan: string | undefined;
  for (const item of scopedItems) {
    if (item.type === "command_execution") {
      const failed =
        item.status === "failed" ||
        item.outputIndicatesFailure === true ||
        (item.exitCode !== undefined && item.exitCode !== 0);
      const commandText = item.description?.trim() ? item.description : item.input;
      const label = compactLine(commandText, 160);
      const statusParts = [
        item.status,
        ...(item.exitCode !== undefined ? [`exit ${item.exitCode}`] : []),
        ...(failed &&
        item.status !== "failed" &&
        (item.exitCode === undefined || item.exitCode === 0)
          ? ["output indicates failure"]
          : []),
      ];
      const outputSnippet = item.output
        ? compactTail(item.output, MAX_COMMAND_OUTPUT_SNIPPET_CHARS)
        : "";
      const snippet = outputSnippet ? ` (output: ${outputSnippet})` : "";
      commandLines.push(`- [${statusParts.join(", ")}] ${label}${snippet}`);
    } else if (item.type === "dynamic_tool") {
      const label = compactLine(item.toolName ?? item.title ?? "tool", 120);
      const outputSnippet = formatUnknownSnippet(item.output, MAX_TOOL_OUTPUT_SNIPPET_CHARS);
      const detail = outputSnippet ? `: ${outputSnippet}` : "";
      toolLines.push(`- [${item.status}] ${label}${detail}`);
    } else if (item.type === "notification") {
      const summary = compactLine(item.summary, 180);
      const detail = item.detail?.trim()
        ? `: ${compactLine(item.detail, MAX_NOTIFICATION_DETAIL_CHARS)}`
        : "";
      notificationLines.push(`- [${item.source.kind}/${item.outcome}] ${summary}${detail}`);
    } else if (item.type === "error") {
      errorLines.push(`- [${item.failure.class}] ${compactLine(item.failure.message, 260)}`);
    } else if (item.type === "system_notice" && item.level === "error") {
      errorLines.push(`- [notice] ${compactLine(item.message, 220)}`);
    } else if (item.type === "proposed_plan" && !item.streaming && item.markdown.trim()) {
      latestPlan = truncateText(item.markdown, 900);
    }
  }
  if (commandLines.length > 0) {
    sections.push(`Commands run:\n${commandLines.slice(-15).join("\n")}`);
  }
  if (toolLines.length > 0) {
    sections.push(`Tool calls:\n${toolLines.slice(-15).join("\n")}`);
  }
  if (notificationLines.length > 0) {
    sections.push(`Notifications:\n${notificationLines.slice(-10).join("\n")}`);
  }
  if (errorLines.length > 0) {
    sections.push(`Errors encountered:\n${errorLines.slice(-8).join("\n")}`);
  }
  if (latestPlan) {
    sections.push(`Latest proposed plan excerpt:\n${latestPlan}`);
  }

  if (subagents.length > 0) {
    const lines = subagents.slice(-10).map((subagent) => {
      const status = orchestrationV2SubagentDisplayStatus(subagent);
      const label = compactLine(subagent.title ?? subagent.prompt, 120);
      const detail = subagent.result
        ? `: ${compactLine(subagent.result, MAX_SUBAGENT_RESULT_CHARS)}`
        : subagent.progress
          ? `: ${compactLine(subagent.progress, MAX_SUBAGENT_PROGRESS_CHARS)}`
          : "";
      return `- [${status}] ${label}${detail}`;
    });
    sections.push(`Subagents:\n${lines.join("\n")}`);
  }

  return sections.join("\n\n");
}

function buildConversationTranscript(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
): string {
  const visible = messages.filter(
    (message) =>
      (message.role === "user" || message.role === "assistant") && message.text.trim().length > 0,
  );
  if (visible.length === 0) return "(No visible conversation messages yet.)";

  const recent = visible.slice(-MAX_RECENT_MESSAGES);
  const formatted: string[] = [];
  let remaining = MAX_TOTAL_CONVERSATION_CHARS;

  // Walk newest-first so the most recent exchange always keeps the largest share of context.
  for (let index = recent.length - 1; index >= 0; index--) {
    const message = recent[index]!;
    const isDelegated = isDelegatedCompletionMessage(message);
    const isLatestExchange = index >= recent.length - 2;
    const perMessageLimit = Math.min(
      remaining,
      isDelegated
        ? MAX_DELEGATED_COMPLETION_MESSAGE_CHARS
        : isLatestExchange
          ? MAX_LATEST_MESSAGE_CHARS
          : MAX_OLDER_MESSAGE_CHARS,
    );
    if (perMessageLimit < 120) break;
    const roleLabel =
      message.role === "user"
        ? isDelegated
          ? "Delegated task update"
          : "User"
        : message.streaming
          ? "Assistant (still streaming)"
          : "Assistant";
    const body = isDelegated
      ? compactLine(message.text, perMessageLimit)
      : truncateText(message.text, perMessageLimit);
    const entry = `${roleLabel}:\n${body}`;
    formatted.push(entry);
    remaining -= entry.length + 2;
  }

  formatted.reverse();
  const omittedCount = visible.length - formatted.length;
  const prefix =
    omittedCount > 0 ? `(Earlier ${omittedCount} message(s) omitted for brevity.)\n\n` : "";
  return `${prefix}${formatted.join("\n\n")}`;
}

export function buildThreadVoiceCompanionPrompt(input: {
  readonly thread: OrchestrationV2AppThread;
  readonly projectTitle: string | null;
  readonly status: string;
  readonly latestRun: OrchestrationV2Run | undefined;
  readonly messages: ReadonlyArray<OrchestrationV2ConversationMessage>;
  readonly runs: ReadonlyArray<OrchestrationV2Run>;
  readonly turnItems: ReadonlyArray<OrchestrationV2TurnItem>;
  readonly pendingRequests: ReadonlyArray<OrchestrationV2RuntimeRequest>;
  readonly subagents: ReadonlyArray<OrchestrationV2Subagent>;
  readonly question: string | undefined;
  readonly history: ReadonlyArray<ThreadVoiceCompanionTurn>;
  readonly autoBriefing: boolean;
}): string {
  const question = input.question?.trim() ?? "";
  const isInitialBriefing = question.length === 0;
  const transcript = buildConversationTranscript(input.messages);
  const activity = buildActivityDigest(
    input.runs,
    input.turnItems,
    input.pendingRequests,
    input.subagents,
  );
  const metadataLines = [
    `Thread title: ${input.thread.title}`,
    ...(input.projectTitle ? [`Project: ${input.projectTitle}`] : []),
    ...(input.thread.branch ? [`Branch: ${input.thread.branch}`] : []),
    `Current status: ${input.status}`,
    ...(input.latestRun?.status ? [`Latest run status: ${input.latestRun.status}`] : []),
  ];

  const companionHistory =
    input.history.length > 0
      ? input.history
          .slice(-MAX_HISTORY_TURNS)
          .map(
            (turn) =>
              `${turn.role === "user" ? "User" : "Voice Companion"}: ${truncateText(turn.text, 1_000)}`,
          )
          .join("\n")
      : "";

  const instructions = isInitialBriefing
    ? [
        "You are a smart voice companion AI inspecting a coding-agent chat thread so the user does not have to read the whole response.",
        "Use ONLY the thread snapshot provided below. Do NOT call any tools, read files, or run commands.",
        "Give a clear, direct update of the latest state of this chat.",
        "Cover:",
        "1. What was completed or changed.",
        "2. What was NOT done, skipped, left pending, or failed (if anything; check checklist steps, failed commands, errors, and caveats).",
        "3. Whether the chat is waiting on user input, approval, or a next decision.",
        input.autoBriefing
          ? "This is an automatic completion briefing, so keep spokenText crisp and natural (2 to 4 sentences)."
          : "Keep spokenText crisp and conversational (2 to 5 sentences) while still mentioning the real substance.",
        "Never read raw markdown syntax, fenced code blocks, bullet symbols, or long directory paths in spokenText; mention filenames naturally when relevant.",
        "Ground every claim strictly in the chat context below. Never invent work or results that are not shown.",
      ]
    : [
        "You are a smart voice companion AI inspecting a coding-agent chat thread on behalf of the user.",
        "Use ONLY the thread snapshot provided below. Do NOT call any tools, read files, or run commands.",
        "Answer the user's question directly using ONLY the chat messages, tool activity, checklist steps, errors, pending requests, and subagents below.",
        "If the chat does not contain the answer, say so clearly and briefly.",
        "Write `answer` as a clear, concise readable response for the companion panel.",
        "Write `spokenText` as a natural conversational version to speak aloud (no markdown syntax, bullet characters, fenced code blocks, or long raw file paths).",
      ];

  const blocks = [
    instructions.join("\n"),
    `## Thread Metadata\n${metadataLines.join("\n")}`,
    ...(activity ? [`## Thread Activity & State\n${activity}`] : []),
    `## Conversation Messages\n${transcript}`,
    ...(companionHistory ? [`## Prior Voice Companion Q&A\n${companionHistory}`] : []),
    isInitialBriefing
      ? "## User Request\nGive me the latest spoken update on this chat: what was done, what was not done, and if anything needs my attention."
      : `## User Question\n${question}`,
  ];

  return blocks.join("\n\n");
}

function normalizeSpokenFallback(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[\s>*#-]+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export class ThreadVoiceCompanionService extends Context.Service<
  ThreadVoiceCompanionService,
  {
    readonly ask: (
      input: ThreadVoiceCompanionAskInput,
    ) => Effect.Effect<ThreadVoiceCompanionAskResult, ThreadVoiceCompanionError>;
  }
>()("t3/voice/ThreadVoiceCompanionService") {}

interface CachedBriefing {
  readonly result: ThreadVoiceCompanionAskResult;
  readonly expiresAtMs: number;
}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const clock = yield* Clock.Clock;

  const briefingCache = new Map<string, CachedBriefing>();

  const readCache = (key: string, nowMs: number): ThreadVoiceCompanionAskResult | null => {
    const entry = briefingCache.get(key);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      briefingCache.delete(key);
      return null;
    }
    return entry.result;
  };

  const writeCache = (key: string, result: ThreadVoiceCompanionAskResult, nowMs: number) => {
    if (briefingCache.size >= BRIEFING_CACHE_MAX_ENTRIES) {
      const oldestKey = briefingCache.keys().next().value;
      if (oldestKey !== undefined) briefingCache.delete(oldestKey);
    }
    briefingCache.set(key, {
      result,
      expiresAtMs: nowMs + BRIEFING_CACHE_TTL_MS,
    });
  };

  const ask: ThreadVoiceCompanionService["Service"]["ask"] = Effect.fn(
    "ThreadVoiceCompanionService.ask",
  )(function* (input) {
    const records = yield* threads
      .getThreadRecords(input.threadId, [
        "messages",
        "runs",
        "turnItems",
        "runtimeRequests",
        "subagents",
      ])
      .pipe(
        Effect.mapError((cause) =>
          cause._tag === "OrchestratorProjectionError" &&
          isProjectionStoreThreadNotFoundError(cause.cause)
            ? new ThreadVoiceCompanionError({ reason: "thread-not-found", cause })
            : new ThreadVoiceCompanionError({ reason: "unavailable", cause }),
        ),
      );

    const projectOption = yield* projects
      .get(records.thread.projectId)
      .pipe(Effect.orElseSucceed(() => Option.none()));
    const projectTitle = Option.isSome(projectOption) ? projectOption.value.title : null;

    const latestRun = records.runs.at(-1);
    const pendingRequests = records.runtimeRequests.filter(
      (request) => request.status === "pending",
    );
    const status = formatThreadStatus(latestRun, pendingRequests);
    const visibleMessages = records.messages.filter(
      (message) =>
        (message.role === "user" || message.role === "assistant") &&
        (message.text.trim().length > 0 || message.streaming),
    );
    const latestMessage = visibleMessages.at(-1);
    const question = input.question?.trim() ?? "";
    const history = input.history ?? [];
    const isInitialBriefing = question.length === 0 && history.length === 0;
    const nowMs = clock.currentTimeMillisUnsafe();

    const lastTurnItem = records.turnItems.at(-1);
    let mostRecentlyUpdatedTurnItem: OrchestrationV2TurnItem | undefined;
    let maxTurnItemUpdatedAtMs = -1;
    for (const item of records.turnItems) {
      const updatedAtMs = DateTime.toEpochMillis(item.updatedAt);
      if (updatedAtMs >= maxTurnItemUpdatedAtMs) {
        maxTurnItemUpdatedAtMs = updatedAtMs;
        mostRecentlyUpdatedTurnItem = item;
      }
    }

    const latestRunProgress = latestRun
      ? [
          latestRun.id,
          latestRun.status,
          latestRun.activeAttemptId ?? "none",
          String(DateTime.toEpochMillis(latestRun.requestedAt)),
          latestRun.startedAt ? String(DateTime.toEpochMillis(latestRun.startedAt)) : "none",
          latestRun.completedAt ? String(DateTime.toEpochMillis(latestRun.completedAt)) : "none",
          latestRun.output?.submittedAt ?? "none",
        ].join(":")
      : "none";

    const cacheKey = [
      input.threadId,
      input.autoBriefing === true ? "auto" : "interactive",
      latestRunProgress,
      status,
      latestMessage?.id ?? "none",
      String(latestMessage?.text.length ?? 0),
      latestMessage?.streaming ? "streaming" : "final",
      latestMessage ? String(DateTime.toEpochMillis(latestMessage.updatedAt)) : "none",
      String(records.turnItems.length),
      turnItemCacheSignature(lastTurnItem),
      mostRecentlyUpdatedTurnItem && mostRecentlyUpdatedTurnItem.id !== lastTurnItem?.id
        ? turnItemCacheSignature(mostRecentlyUpdatedTurnItem)
        : "same",
      pendingRequests.map((request) => request.id).join(","),
      records.subagents
        .map(
          (subagent) =>
            `${subagent.id}:${orchestrationV2SubagentDisplayStatus(subagent)}:${DateTime.toEpochMillis(subagent.updatedAt)}:${subagent.result?.length ?? 0}:${subagent.progress?.length ?? 0}`,
        )
        .join(","),
    ].join("|");

    if (isInitialBriefing && input.forceRefresh !== true) {
      const cached = readCache(cacheKey, nowMs);
      if (cached) {
        return { ...cached, cached: true };
      }
    }

    if (
      isInitialBriefing &&
      visibleMessages.length === 0 &&
      records.turnItems.length === 0 &&
      pendingRequests.length === 0 &&
      records.subagents.length === 0 &&
      latestRun === undefined
    ) {
      const generatedAt = DateTime.formatIso(DateTime.makeUnsafe(nowMs));
      const text = `There are no updates in "${records.thread.title}" yet.`;
      return {
        threadId: records.thread.id,
        threadTitle: records.thread.title,
        runId: null,
        status,
        answer: text,
        spokenText: text,
        generatedAt,
        cached: false,
      };
    }

    const rawSettings = yield* serverSettings.getSettings.pipe(
      Effect.mapError((cause) => new ThreadVoiceCompanionError({ reason: "unavailable", cause })),
    );
    const resolvedSettings = resolveProjectSettings(rawSettings, records.thread.projectId).settings;
    const modelSelection = resolveVoiceCompanionModelSelection(resolvedSettings);
    const prompt = buildThreadVoiceCompanionPrompt({
      thread: records.thread,
      projectTitle,
      status,
      latestRun,
      messages: records.messages,
      runs: records.runs,
      turnItems: records.turnItems,
      pendingRequests,
      subagents: records.subagents,
      question: question.length > 0 ? question : undefined,
      history,
      autoBriefing: input.autoBriefing === true,
    });

    // Run in a scoped temp directory so the companion model answers from the thread snapshot without scanning the repo.
    const cwd = yield* fileSystem
      .makeTempDirectoryScoped({ prefix: "t3-voice-companion-" })
      .pipe(
        Effect.mapError((cause) => new ThreadVoiceCompanionError({ reason: "unavailable", cause })),
      );

    const generated = yield* textGeneration
      .generateVoiceCompanionReply({
        cwd,
        prompt,
        modelSelection,
        projectId: records.thread.projectId,
        responseTimeout: COMPANION_RESPONSE_TIMEOUT,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ThreadVoiceCompanionError({
              reason: "generation-failed",
              ...(isTextGenerationError(cause) && cause.detail.trim().length > 0
                ? { detail: cause.detail.trim() }
                : {}),
              cause,
            }),
        ),
      );

    const answer = generated.answer.trim() || generated.spokenText.trim();
    const spokenText =
      generated.spokenText.trim() || normalizeSpokenFallback(answer) || "The update is ready.";
    const generatedAt = DateTime.formatIso(DateTime.makeUnsafe(clock.currentTimeMillisUnsafe()));

    const result: ThreadVoiceCompanionAskResult = {
      threadId: records.thread.id,
      threadTitle: records.thread.title,
      runId: latestRun?.id ?? null,
      status,
      answer: answer || spokenText,
      spokenText,
      generatedAt,
      cached: false,
    };

    if (isInitialBriefing) {
      writeCache(cacheKey, result, clock.currentTimeMillisUnsafe());
    }

    return result;
  }, Effect.scoped);

  return ThreadVoiceCompanionService.of({ ask });
});

export const layer = Layer.effect(ThreadVoiceCompanionService, make);
