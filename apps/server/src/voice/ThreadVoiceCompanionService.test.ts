import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  MessageId,
  NodeId,
  PlanId,
  PositiveInt,
  ProjectId,
  RunId,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2AppThread,
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2Subagent,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerSettings } from "@t3tools/contracts/settings";
import type { DeepPartial } from "@t3tools/shared/Struct";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";

import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettingsModule from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as ThreadVoiceCompanionService from "./ThreadVoiceCompanionService.ts";

const PROJECT_ID = ProjectId.make("project-voice");
const THREAD_ID = ThreadId.make("thread-voice");
const CODEX_ID = ProviderInstanceId.make("codex");
const ANTIGRAVITY_ID = ProviderInstanceId.make("antigravity");

const at = (iso: string) => DateTime.makeUnsafe(iso);

function makeThread(): OrchestrationV2AppThread {
  const now = at("2027-01-01T00:00:00.000Z");
  return {
    id: THREAD_ID,
    projectId: PROJECT_ID,
    title: "Voice Companion thread",
    providerInstanceId: CODEX_ID,
    modelSelection: { instanceId: CODEX_ID, model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/voice",
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: THREAD_ID,
    },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
}

function makeRun(ordinal: number, overrides: Partial<OrchestrationV2Run> = {}): OrchestrationV2Run {
  const ts = at(`2027-01-01T00:0${ordinal}:00.000Z`);
  return {
    id: RunId.make(`run-${ordinal}`),
    threadId: THREAD_ID,
    ordinal: PositiveInt.make(ordinal),
    providerInstanceId: CODEX_ID,
    modelSelection: { instanceId: CODEX_ID, model: "gpt-5.4" },
    providerThreadId: null,
    userMessageId: MessageId.make(`msg-user-${ordinal}`),
    rootNodeId: null,
    activeAttemptId: null,
    status: "completed",
    requestedAt: ts,
    startedAt: ts,
    completedAt: ts,
    checkpointId: null,
    contextHandoffId: null,
    ...overrides,
  };
}

function makeMessage(
  id: string,
  role: "user" | "assistant",
  text: string,
  overrides: Partial<OrchestrationV2ConversationMessage> = {},
): OrchestrationV2ConversationMessage {
  const ts = at("2027-01-01T00:10:00.000Z");
  return {
    id: MessageId.make(id),
    threadId: THREAD_ID,
    runId: RunId.make("run-1"),
    nodeId: null,
    role,
    text,
    attachments: [],
    streaming: false,
    createdBy: role === "user" ? "user" : "agent",
    creationSource: "web",
    createdAt: ts,
    updatedAt: ts,
    ...overrides,
  };
}

function makeBaseItem(id: string, runId: RunId | null, ordinal: number, updatedIso: string) {
  const ts = at(updatedIso);
  return {
    id: TurnItemId.make(id),
    threadId: THREAD_ID,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: ts,
    completedAt: ts,
    updatedAt: ts,
  };
}

function makeSubagent(
  id: string,
  overrides: Partial<OrchestrationV2Subagent> = {},
): OrchestrationV2Subagent {
  const ts = at("2027-01-01T00:10:00.000Z");
  return {
    id: NodeId.make(id),
    threadId: THREAD_ID,
    runId: RunId.make("run-1"),
    parentNodeId: NodeId.make("root-1"),
    origin: "app_owned",
    createdBy: "agent",
    driver: ProviderDriverKind.make("antigravity"),
    providerInstanceId: ANTIGRAVITY_ID,
    providerThreadId: null,
    childThreadId: null,
    nativeTaskRef: null,
    prompt: "Implement fixes",
    title: "Server worker",
    model: "gemini-4-neon",
    status: "completed",
    result: "Done",
    startedAt: ts,
    completedAt: ts,
    updatedAt: ts,
    ...overrides,
  };
}

interface SnapshotState {
  thread: OrchestrationV2AppThread;
  runs: Array<OrchestrationV2Run>;
  messages: Array<OrchestrationV2ConversationMessage>;
  turnItems: Array<OrchestrationV2TurnItem>;
  runtimeRequests: Array<OrchestrationV2RuntimeRequest>;
  subagents: Array<OrchestrationV2Subagent>;
}

function makeTestLayer(
  state: SnapshotState,
  recordedCalls: Array<{ readonly modelSelection: ModelSelection; readonly prompt: string }>,
  settingsOverrides: DeepPartial<ServerSettings> = {},
) {
  const threadManagement = {
    getThreadRecords: () =>
      Effect.sync(() => ({
        thread: state.thread,
        messages: [...state.messages],
        runs: [...state.runs],
        turnItems: [...state.turnItems],
        runtimeRequests: [...state.runtimeRequests],
        subagents: [...state.subagents],
      })),
  } as unknown as ThreadManagementService.ThreadManagementService["Service"];

  const projectStore = {
    get: () => Effect.succeedNone,
  } as unknown as ProjectStore.ProjectStoreV2["Service"];

  const textGeneration = {
    generateVoiceCompanionReply: (input: {
      readonly modelSelection: ModelSelection;
      readonly prompt: string;
    }) =>
      Effect.sync(() => {
        recordedCalls.push({ modelSelection: input.modelSelection, prompt: input.prompt });
        return {
          answer: `Answer #${recordedCalls.length}`,
          spokenText: `Spoken #${recordedCalls.length}`,
        };
      }),
  } as unknown as TextGeneration.TextGeneration["Service"];

  return ThreadVoiceCompanionService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeServices.layer,
        ServerSettingsModule.layerTest(settingsOverrides),
        Layer.succeed(ThreadManagementService.ThreadManagementService, threadManagement),
        Layer.succeed(ProjectStore.ProjectStoreV2, projectStore),
        Layer.succeed(TextGeneration.TextGeneration, textGeneration),
      ),
    ),
  );
}

it.effect(
  "builds prompt with 6-run scope, command outputs, tools, notifications, stale todos, streaming text, and compacted delegated wakes",
  () =>
    Effect.sync(() => {
      const runs = [1, 2, 3, 4, 5, 6].map((ordinal) => makeRun(ordinal));
      const longPassedOutput = `${"x".repeat(500)} ALL_WINDOWS_CHECKS_PASSED`;
      const longSubagentResult = `${"R".repeat(540)} SUBAGENT_TAIL`;
      const longDelegatedText = `Delegated task "Worker A" [completed]: ${"D".repeat(900)} DELEGATED_END`;
      const turnItems: ReadonlyArray<OrchestrationV2TurnItem> = [
        {
          ...makeBaseItem("item-todo", runs[1]!.id, 0, "2027-01-01T00:02:00.000Z"),
          type: "todo_list",
          planId: PlanId.make("plan-1"),
          steps: [{ id: "step-1", text: "Run Windows checks", status: "pending" }],
        },
        {
          ...makeBaseItem("item-file", runs[0]!.id, 1, "2027-01-01T00:01:00.000Z"),
          type: "file_change",
          fileName: "apps/server/src/voice/ThreadVoiceCompanionService.ts",
          additions: 40,
          deletions: 10,
          operation: "edit",
        },
        {
          ...makeBaseItem("item-cmd-pass", runs[0]!.id, 2, "2027-01-01T00:01:30.000Z"),
          type: "command_execution",
          input: "vp run check",
          description: "Windows checks",
          status: "completed",
          exitCode: 0,
          output: longPassedOutput,
        },
        {
          ...makeBaseItem("item-cmd-running", runs[5]!.id, 3, "2027-01-01T00:06:00.000Z"),
          type: "command_execution",
          input: "vp test run",
          status: "running",
          completedAt: null,
          output: "Running unit tests...",
        },
        {
          ...makeBaseItem("item-tool", runs[5]!.id, 4, "2027-01-01T00:06:10.000Z"),
          type: "dynamic_tool",
          toolName: "delegate_task",
          status: "completed",
          input: { role: "implementation" },
          output: { taskId: "task-123", status: "started" },
        },
        {
          ...makeBaseItem("item-notif", runs[5]!.id, 5, "2027-01-01T00:06:20.000Z"),
          type: "notification",
          source: { kind: "delegated_task", taskIds: [NodeId.make("sub-1")] },
          outcome: "completed",
          summary: "Worker A finished",
          detail: "Edited server voice companion",
        },
      ];
      const messages: ReadonlyArray<OrchestrationV2ConversationMessage> = [
        makeMessage("m-1", "user", "Please fix voice companion."),
        makeMessage("m-2", "user", longDelegatedText, {
          createdBy: "agent",
          creationSource: "server",
          delegatedCompletion: {
            parentRunId: runs[0]!.id,
            generation: PositiveInt.make(1),
            taskIds: [NodeId.make("sub-1")],
          },
        }),
        makeMessage("m-3", "assistant", "Still writing the final summary...", {
          streaming: true,
        }),
      ];

      const prompt = ThreadVoiceCompanionService.buildThreadVoiceCompanionPrompt({
        thread: makeThread(),
        projectTitle: "T3 Code",
        status: "running",
        latestRun: runs[5],
        messages,
        runs,
        turnItems,
        pendingRequests: [],
        subagents: [makeSubagent("sub-1", { result: longSubagentResult })],
        question: undefined,
        history: [],
        autoBriefing: false,
      });

      expect(prompt).toContain(
        "Use ONLY the thread snapshot provided below. Do NOT call any tools, read files, or run commands.",
      );
      expect(prompt).toContain("apps/server/src/voice/ThreadVoiceCompanionService.ts");
      expect(prompt).toContain("[completed, exit 0] Windows checks");
      expect(prompt).toContain("ALL_WINDOWS_CHECKS_PASSED");
      expect(prompt).toContain("[running] vp test run (output: Running unit tests...)");
      expect(prompt).toContain('Tool calls:\n- [completed] delegate_task: {"taskId":"task-123"');
      expect(prompt).toContain(
        "Notifications:\n- [delegated_task/completed] Worker A finished: Edited server voice companion",
      );
      expect(prompt).toContain(
        "Checklist / plan steps (from an earlier run; verify against newer messages and commands):",
      );
      expect(prompt).toContain("SUBAGENT_TAIL");
      expect(prompt).toContain("Assistant (still streaming):\nStill writing the final summary...");
      expect(prompt).toContain("Delegated task update:\n");
      expect(prompt).not.toContain("DELEGATED_END");
    }),
);

it.effect(
  "routes via resolveVoiceCompanionModelSelection, honors forceRefresh, tracks progress in cacheKey, and does not treat active first runs as empty",
  () =>
    Effect.gen(function* () {
      const voiceSelection: ModelSelection = {
        instanceId: ANTIGRAVITY_ID,
        model: "gemini-helium",
        options: [{ id: "thought_level", value: "low" }],
      };
      const calls: Array<{ readonly modelSelection: ModelSelection; readonly prompt: string }> = [];
      const state: SnapshotState = {
        thread: makeThread(),
        runs: [],
        messages: [],
        turnItems: [],
        runtimeRequests: [],
        subagents: [],
      };
      const layer = makeTestLayer(state, calls, {
        providerInstances: {
          [ANTIGRAVITY_ID]: { driver: ProviderDriverKind.make("antigravity"), enabled: true },
        },
        voiceCompanionModelSelection: voiceSelection,
      });

      yield* Effect.gen(function* () {
        const service = yield* ThreadVoiceCompanionService.ThreadVoiceCompanionService;

        // Truly empty thread returns without invoking model.
        const empty = yield* service.ask({ threadId: THREAD_ID });
        expect(empty.answer).toContain("There are no updates");
        expect(calls).toHaveLength(0);

        // Active first run with streaming assistant message bypasses empty-thread guard.
        const run1 = makeRun(1, { status: "running", completedAt: null });
        state.runs.push(run1);
        state.messages.push(
          makeMessage("m-stream", "assistant", "Working on step 1", {
            runId: run1.id,
            streaming: true,
            updatedAt: at("2027-01-01T00:01:05.000Z"),
          }),
        );

        const first = yield* service.ask({ threadId: THREAD_ID });
        expect(first.cached).toBe(false);
        expect(calls).toHaveLength(1);
        expect(calls[0]!.modelSelection).toEqual(voiceSelection);

        // Identical state hits cache.
        const cached = yield* service.ask({ threadId: THREAD_ID });
        expect(cached.cached).toBe(true);
        expect(calls).toHaveLength(1);

        // autoBriefing uses a separate cache key.
        const auto = yield* service.ask({ threadId: THREAD_ID, autoBriefing: true });
        expect(auto.cached).toBe(false);
        expect(calls).toHaveLength(2);

        // forceRefresh bypasses cache.
        const forced = yield* service.ask({ threadId: THREAD_ID, forceRefresh: true });
        expect(forced.cached).toBe(false);
        expect(calls).toHaveLength(3);

        // Streaming message growth invalidates cache.
        state.messages[0] = makeMessage("m-stream", "assistant", "Working on step 1 and step 2", {
          runId: run1.id,
          streaming: true,
          updatedAt: at("2027-01-01T00:01:10.000Z"),
        });
        const grown = yield* service.ask({ threadId: THREAD_ID });
        expect(grown.cached).toBe(false);
        expect(calls).toHaveLength(4);

        // TurnItem addition and output update invalidate cache.
        state.turnItems.push({
          ...makeBaseItem("cmd-1", run1.id, 0, "2027-01-01T00:01:12.000Z"),
          type: "command_execution",
          input: "vp run check",
          status: "running",
          completedAt: null,
          output: "Checking...",
        });
        const withCmd = yield* service.ask({ threadId: THREAD_ID });
        expect(withCmd.cached).toBe(false);
        expect(calls).toHaveLength(5);

        state.turnItems[0] = {
          ...makeBaseItem("cmd-1", run1.id, 0, "2027-01-01T00:01:20.000Z"),
          type: "command_execution",
          input: "vp run check",
          status: "completed",
          exitCode: 0,
          output: "Checking... ok",
        };
        const cmdDone = yield* service.ask({ threadId: THREAD_ID });
        expect(cmdDone.cached).toBe(false);
        expect(calls).toHaveLength(6);

        // Subagent progress/result update invalidates cache.
        state.subagents.push(
          makeSubagent("sub-1", {
            status: "running",
            progress: "Step 1",
            result: null,
            updatedAt: at("2027-01-01T00:01:25.000Z"),
          }),
        );
        const withSub = yield* service.ask({ threadId: THREAD_ID });
        expect(withSub.cached).toBe(false);
        expect(calls).toHaveLength(7);

        state.subagents[0] = makeSubagent("sub-1", {
          status: "running",
          progress: "Step 2 finished",
          result: null,
          updatedAt: at("2027-01-01T00:01:30.000Z"),
        });
        const subProgressed = yield* service.ask({ threadId: THREAD_ID });
        expect(subProgressed.cached).toBe(false);
        expect(calls).toHaveLength(8);
      }).pipe(Effect.provide(layer));
    }),
);
