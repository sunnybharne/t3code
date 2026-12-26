import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import {
  isAtomCommandInterrupted,
  isAtomCommandOutcomeUnknown,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, type ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ServerProvider } from "@t3tools/contracts/server";
import { useNavigate } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  SplitIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useState } from "react";

import { openSideThread } from "~/lib/sideChatPane";
import { cn, newMessageId, newThreadId, randomUUID } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import {
  readThreadShell,
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useQuietThreadShell,
  useReopenedRemoteTasks,
  useThreadRelationshipShells,
  waitForThreadShell,
} from "~/state/entities";
import {
  useEnvironmentConnected,
  useEnvironmentProvidersIgnoringCheckedAt,
} from "~/state/environments";
import { useEnvironmentScope } from "~/state/session";
import { threadEnvironment, threadFamilies } from "~/state/threads";
import { useAtomCommand } from "~/state/use-atom-command";
import { useOrchestrationCommand } from "~/state/use-orchestration-command";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import {
  selectThreadWorkflowSplitChecks,
  selectThreadWorkflowState,
  useThreadWorkflowStore,
} from "~/threadWorkflowStore";

import { useOpenThreadFamily } from "../ThreadRouteView";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import { stackedThreadToast, toastManager } from "../ui/toast";
import {
  buildThreadWorkflowTree,
  resolveWorkflowSubagentTitle,
  workflowAccentColor,
  type WorkflowDiagramNode,
  type WorkflowDiagramNodeStatus,
} from "./threadWorkflowPanel.logic";
import {
  buildWorkflowSplitCheckPrompt,
  buildWorkflowSplitCheckTitle,
  deriveWorkflowSplitCheckView,
  formatWorkflowSplitModelLabel,
  resolveWorkflowSplitForkSourceThreadId,
  resolveWorkflowSplitModelSelection,
  WORKFLOW_SPLIT_ALL_KEY,
  type WorkflowSplitCheckTarget,
  type WorkflowSplitCheckView,
} from "./threadWorkflowSplit.logic";

const ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.3] as const;
const DEFAULT_ZOOM_INDEX = 2;
const EMPTY_SPLIT_CHECK_VIEWS: Readonly<Record<string, WorkflowSplitCheckView>> = {};
const EMPTY_PROVIDERS: ReadonlyArray<ServerProvider> = [];

function statusDotClass(status: WorkflowDiagramNodeStatus): string {
  switch (status) {
    case "running":
    case "in_progress":
      return "bg-info";
    case "completed":
    case "done":
      return "bg-success";
    case "error":
    case "blocked":
      return "bg-destructive";
    case "todo":
    case "idle":
      return "bg-muted-foreground/50";
  }
}

function statusLabel(status: WorkflowDiagramNodeStatus, gt: ReturnType<typeof useGT>): string {
  switch (status) {
    case "todo":
      return gt`To do`;
    case "in_progress":
      return gt`In progress`;
    case "done":
      return gt`Done`;
    case "blocked":
      return gt`Blocked`;
    case "running":
      return gt`Running`;
    case "completed":
      return gt`Completed`;
    case "error":
      return gt`Failed`;
    case "idle":
      return gt`Active chat`;
  }
}

function focusOpenedPanelThread(parentRef: ScopedThreadRef, childThreadId: ThreadId) {
  const kind = sideThreadKindOf(
    readThreadShell(scopeThreadRef(parentRef.environmentId, childThreadId))?.source ?? null,
  );
  requestWorkspaceFocus(
    kind !== null && sideThreadComposer(kind) === "composer"
      ? {
          area: "panel",
          selector: `[data-side-chat-pane="${CSS.escape(childThreadId)}"] [data-workspace-area="composer"] [contenteditable="true"]`,
        }
      : { area: "panel" },
  );
}

function DownArrowStem() {
  return (
    <svg className="block h-5 w-3 shrink-0 text-border" viewBox="0 0 12 20" aria-hidden="true">
      <line x1="6" y1="0" x2="6" y2="15" stroke="currentColor" strokeWidth="2" />
      <polygon points="2,13 10,13 6,19" fill="currentColor" />
    </svg>
  );
}

interface InlineDraftBoxProps {
  readonly placeholder: string;
  readonly onSubmit: (title: string) => void;
  readonly onCancel: () => void;
}

function InlineDraftBox({ placeholder, onSubmit, onCancel }: InlineDraftBoxProps) {
  const gt = useGT();
  const [draft, setDraft] = useState("");

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draft.trim();
    if (trimmed.length === 0) return;
    onSubmit(trimmed);
  };

  return (
    <form
      onSubmit={handleSubmit}
      style={{
        borderTopWidth: "3px",
        borderTopColor: "var(--chart-2)",
      }}
      className="relative flex min-h-26 w-48 flex-col justify-center gap-2.5 rounded-xl border border-border bg-card px-4 py-4 shadow-sm"
    >
      <input
        autoFocus
        type="text"
        value={draft}
        placeholder={placeholder}
        aria-label={placeholder}
        dir={textDirection(draft) ?? "auto"}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Escape") onCancel();
        }}
        className="w-full rounded-sm border border-border bg-background px-2 py-1 text-center text-xs text-foreground outline-none focus:border-ring"
      />
      <div className="flex items-center justify-center gap-1.5">
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>
          {gt`Cancel`}
        </Button>
        <Button type="submit" size="xs" variant="default" disabled={draft.trim().length === 0}>
          {gt`Add`}
        </Button>
      </div>
    </form>
  );
}

interface NodeSplitCheckControlsProps {
  readonly node: WorkflowDiagramNode;
  readonly check: WorkflowSplitCheckView | undefined;
  readonly enabled: boolean;
  readonly modelLabel: string | null;
  readonly onRequestSplitCheck: (target: WorkflowSplitCheckTarget) => void;
  readonly onOpenSplitCheck: (threadId: ThreadId) => void;
}

function NodeSplitCheckControls({
  node,
  check,
  enabled,
  modelLabel,
  onRequestSplitCheck,
  onOpenSplitCheck,
}: NodeSplitCheckControlsProps) {
  const gt = useGT();
  const status = check?.status ?? "idle";
  const isChecking = status === "launching" || status === "running";
  const checkThreadId = check?.threadId;
  const hasSettledResult =
    checkThreadId !== undefined && (status === "completed" || status === "error");

  const splitLabel = isChecking
    ? checkThreadId !== undefined
      ? gt`Checking if task can be split (open analyzer)`
      : gt`Starting task split check`
    : modelLabel !== null
      ? gt`Check if this task can be split (${{ model: modelLabel }})`
      : gt`Check if this task can be split`;

  const resultTooltip =
    check?.summary ??
    (status === "error" ? gt`Split check failed. Open thread.` : gt`View split check result`);

  return (
    <>
      {hasSettledResult ? (
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-micro"
              variant="ghost"
              data-workflow-split-view={node.id}
              aria-label={gt`View split check result`}
              onClick={(event) => {
                event.stopPropagation();
                onOpenSplitCheck(checkThreadId);
              }}
            >
              {status === "error" ? (
                <AlertCircleIcon className="size-3 text-destructive" />
              ) : (
                <CheckIcon className="size-3 text-success" />
              )}
            </Button>
          }
          label={resultTooltip}
        />
      ) : null}
      <SharedTooltipTrigger
        render={
          <Button
            type="button"
            size="icon-micro"
            variant="ghost"
            data-workflow-split-action={node.id}
            aria-label={splitLabel}
            disabled={isChecking ? checkThreadId === undefined : !enabled}
            onClick={(event) => {
              event.stopPropagation();
              if (isChecking && checkThreadId !== undefined) {
                onOpenSplitCheck(checkThreadId);
                return;
              }
              onRequestSplitCheck({ scope: "node", node });
            }}
          >
            {isChecking ? <Spinner size="xs" /> : <SplitIcon className="size-3" />}
          </Button>
        }
        label={splitLabel}
      />
    </>
  );
}

interface WorkflowNodeCardProps {
  readonly node: WorkflowDiagramNode;
  readonly isAddingChild: boolean;
  readonly isEditing: boolean;
  readonly onStartAddChild: (parentId: string | null) => void;
  readonly onSubmitAddChild: (parentId: string | null, title: string) => void;
  readonly onCancelAddChild: () => void;
  readonly onStartEdit: (nodeId: string) => void;
  readonly onSubmitEdit: (nodeId: string, title: string) => void;
  readonly onCancelEdit: () => void;
  readonly onCycleStatus: (nodeId: string) => void;
  readonly onRemove: (nodeId: string) => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly addingParentId: string | null | undefined;
  readonly editingNodeId: string | null;
  readonly splitCheckEnabled: boolean;
  readonly splitCheckModelLabel: string | null;
  readonly splitChecksByKey: Readonly<Record<string, WorkflowSplitCheckView>>;
  readonly onRequestSplitCheck?: ((target: WorkflowSplitCheckTarget) => void) | undefined;
  readonly onOpenSplitCheck?: ((threadId: ThreadId) => void) | undefined;
}

function WorkflowNodeBranch(props: WorkflowNodeCardProps) {
  const { node } = props;
  const gt = useGT();
  const [editValue, setEditValue] = useState(node.title);

  const isRoot = node.kind === "root";
  const isCustom = node.kind === "custom";
  const isSubagent = node.kind === "subagent";
  const accentColor = workflowAccentColor(node.colorIndex);
  const childCount = node.children.length + (props.isAddingChild ? 1 : 0);
  const canOpenSubagent = isSubagent && node.targetThreadId !== undefined;
  const addTargetParentId = isRoot ? null : node.id;
  const canSplitNode =
    (isRoot || isSubagent) &&
    props.onRequestSplitCheck !== undefined &&
    props.onOpenSplitCheck !== undefined;
  const nodeSplitCheck = props.splitChecksByKey[node.id];
  const pinOverlayVisible = nodeSplitCheck !== undefined && nodeSplitCheck.status !== "idle";

  const commitEdit = () => {
    const trimmed = editValue.trim();
    if (trimmed.length > 0 && trimmed !== node.title) {
      props.onSubmitEdit(node.id, trimmed);
    } else {
      props.onCancelEdit();
    }
  };

  return (
    <div className="flex flex-col items-center">
      <div
        data-workflow-node={node.id}
        data-workflow-node-kind={node.kind}
        style={{
          borderTopWidth: "3px",
          borderTopColor: accentColor,
        }}
        className={cn(
          "group/wf-node relative flex flex-col items-center justify-center rounded-xl border border-border bg-card text-center transition-colors",
          isRoot
            ? "min-h-28 w-56 px-5 py-5"
            : isSubagent
              ? "min-h-26 w-48 px-4 pt-7 pb-4"
              : "min-h-26 w-48 px-4 py-4",
          canOpenSubagent && "cursor-pointer hover:border-ring",
        )}
        onClick={
          canOpenSubagent && node.targetThreadId
            ? () => props.onOpenThread(node.targetThreadId!)
            : undefined
        }
        onDoubleClick={
          isCustom
            ? () => {
                setEditValue(node.title);
                props.onStartEdit(node.id);
              }
            : undefined
        }
      >
        {isRoot && canSplitNode ? (
          <div
            className={cn(
              "absolute top-1.5 right-2 flex items-center gap-0.5 transition-opacity",
              pinOverlayVisible
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 group-hover/wf-node:pointer-events-auto group-hover/wf-node:opacity-100 group-focus-within/wf-node:pointer-events-auto group-focus-within/wf-node:opacity-100",
            )}
          >
            <NodeSplitCheckControls
              node={node}
              check={nodeSplitCheck}
              enabled={props.splitCheckEnabled}
              modelLabel={props.splitCheckModelLabel}
              onRequestSplitCheck={props.onRequestSplitCheck!}
              onOpenSplitCheck={props.onOpenSplitCheck!}
            />
          </div>
        ) : null}

        {!isRoot ? (
          <div
            className={cn(
              "absolute inset-x-2 top-1.5 flex items-center justify-between gap-1 transition-opacity",
              pinOverlayVisible
                ? "pointer-events-auto opacity-100"
                : isSubagent
                  ? "pointer-events-auto opacity-75 group-hover/wf-node:opacity-100 group-focus-within/wf-node:opacity-100"
                  : "pointer-events-none opacity-0 pointer-coarse:pointer-events-auto pointer-coarse:opacity-100 group-hover/wf-node:pointer-events-auto group-hover/wf-node:opacity-100 group-focus-within/wf-node:pointer-events-auto group-focus-within/wf-node:opacity-100",
            )}
          >
            {isCustom ? (
              <SharedTooltipTrigger
                render={
                  <button
                    type="button"
                    aria-label={gt`Change status (${{ status: statusLabel(node.status, gt) }})`}
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onCycleStatus(node.id);
                    }}
                    className="inline-flex cursor-pointer items-center gap-1 rounded-sm px-1 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                  >
                    <span
                      className={cn("size-2 shrink-0 rounded-full", statusDotClass(node.status))}
                      aria-hidden
                    />
                  </button>
                }
                label={statusLabel(node.status, gt)}
              />
            ) : (
              <span
                className={cn("ml-1 size-2 shrink-0 rounded-full", statusDotClass(node.status))}
                aria-hidden
              />
            )}

            <div className="flex items-center gap-0.5">
              {canSplitNode ? (
                <NodeSplitCheckControls
                  node={node}
                  check={nodeSplitCheck}
                  enabled={props.splitCheckEnabled}
                  modelLabel={props.splitCheckModelLabel}
                  onRequestSplitCheck={props.onRequestSplitCheck!}
                  onOpenSplitCheck={props.onOpenSplitCheck!}
                />
              ) : null}
              {canOpenSubagent ? (
                <ArrowUpRightIcon className="size-3.5 text-muted-foreground" aria-hidden />
              ) : null}
              {isCustom ? (
                <>
                  <SharedTooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="ghost"
                        aria-label={gt`Add child box`}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onStartAddChild(node.id);
                        }}
                      >
                        <PlusIcon className="size-3" />
                      </Button>
                    }
                    label={gt`Add child box`}
                  />
                  <SharedTooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="ghost"
                        aria-label={gt`Rename box`}
                        onClick={(event) => {
                          event.stopPropagation();
                          setEditValue(node.title);
                          props.onStartEdit(node.id);
                        }}
                      >
                        <PencilIcon className="size-3" />
                      </Button>
                    }
                    label={gt`Rename`}
                  />
                  <SharedTooltipTrigger
                    render={
                      <Button
                        type="button"
                        size="icon-micro"
                        variant="ghost"
                        aria-label={gt`Delete box`}
                        onClick={(event) => {
                          event.stopPropagation();
                          props.onRemove(node.id);
                        }}
                      >
                        <Trash2Icon className="size-3" />
                      </Button>
                    }
                    label={gt`Delete`}
                  />
                </>
              ) : null}
            </div>
          </div>
        ) : null}

        {props.isEditing && isCustom ? (
          <form
            className="flex w-full items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              commitEdit();
            }}
          >
            <input
              autoFocus
              type="text"
              value={editValue}
              aria-label={gt`Box title`}
              dir={textDirection(editValue) ?? "auto"}
              onChange={(event) => setEditValue(event.target.value)}
              onKeyDown={(event) => {
                event.stopPropagation();
                if (event.key === "Escape") props.onCancelEdit();
              }}
              className="min-w-0 flex-1 rounded-sm border border-ring bg-background px-1.5 py-0.5 text-center text-xs text-foreground outline-none"
            />
            <Button type="submit" size="icon-micro" variant="ghost" aria-label={gt`Save`}>
              <CheckIcon className="size-3" />
            </Button>
            <Button
              type="button"
              size="icon-micro"
              variant="ghost"
              aria-label={gt`Cancel`}
              onClick={props.onCancelEdit}
            >
              <XIcon className="size-3" />
            </Button>
          </form>
        ) : (
          <div
            dir={textDirection(node.title)}
            className={cn(
              "min-w-0 break-words font-semibold leading-snug text-balance text-card-foreground",
              isRoot ? "text-sm" : "text-xs",
            )}
          >
            {node.title}
          </div>
        )}
      </div>

      {childCount > 0 ? (
        <div className="flex flex-col items-center">
          <div className="h-5 w-0.5 bg-border" aria-hidden />
          <div className="flex items-start justify-center">
            {node.children.map((child, index) => {
              const isFirst = index === 0;
              const isLast = index === childCount - 1;
              return (
                <div key={child.id} className="relative flex flex-col items-center px-2">
                  {childCount > 1 ? (
                    <>
                      {!isFirst ? (
                        <span
                          aria-hidden
                          className="absolute top-0 right-1/2 left-0 h-0.5 bg-border"
                        />
                      ) : null}
                      {!isLast ? (
                        <span
                          aria-hidden
                          className="absolute top-0 right-0 left-1/2 h-0.5 bg-border"
                        />
                      ) : null}
                    </>
                  ) : null}
                  <DownArrowStem />
                  <WorkflowNodeBranch
                    node={child}
                    isAddingChild={props.addingParentId === child.id}
                    isEditing={props.editingNodeId === child.id}
                    addingParentId={props.addingParentId}
                    editingNodeId={props.editingNodeId}
                    onStartAddChild={props.onStartAddChild}
                    onSubmitAddChild={props.onSubmitAddChild}
                    onCancelAddChild={props.onCancelAddChild}
                    onStartEdit={props.onStartEdit}
                    onSubmitEdit={props.onSubmitEdit}
                    onCancelEdit={props.onCancelEdit}
                    onCycleStatus={props.onCycleStatus}
                    onRemove={props.onRemove}
                    onOpenThread={props.onOpenThread}
                    splitCheckEnabled={props.splitCheckEnabled}
                    splitCheckModelLabel={props.splitCheckModelLabel}
                    splitChecksByKey={props.splitChecksByKey}
                    onRequestSplitCheck={props.onRequestSplitCheck}
                    onOpenSplitCheck={props.onOpenSplitCheck}
                  />
                </div>
              );
            })}

            {props.isAddingChild ? (
              <div className="relative flex flex-col items-center px-2">
                {childCount > 1 ? (
                  <span aria-hidden className="absolute top-0 right-1/2 left-0 h-0.5 bg-border" />
                ) : null}
                <DownArrowStem />
                <InlineDraftBox
                  placeholder={gt`Step or branch name`}
                  onSubmit={(title) => props.onSubmitAddChild(addTargetParentId, title)}
                  onCancel={props.onCancelAddChild}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export interface ThreadWorkflowCanvasProps {
  readonly tree: WorkflowDiagramNode;
  readonly hasCustomNodes: boolean;
  readonly onAddNode: (parentId: string | null, title: string) => void;
  readonly onRenameNode: (nodeId: string, title: string) => void;
  readonly onCycleNodeStatus: (nodeId: string) => void;
  readonly onRemoveNode: (nodeId: string) => void;
  readonly onResetCustomNodes: () => void;
  readonly onOpenThread: (threadId: ThreadId) => void;
  readonly splitCheckEnabled?: boolean | undefined;
  readonly splitCheckModelLabel?: string | null | undefined;
  readonly splitChecksByKey?: Readonly<Record<string, WorkflowSplitCheckView>> | undefined;
  readonly onRequestSplitCheck?: ((target: WorkflowSplitCheckTarget) => void) | undefined;
  readonly onOpenSplitCheck?: ((threadId: ThreadId) => void) | undefined;
}

export function ThreadWorkflowCanvas({
  tree,
  hasCustomNodes,
  onAddNode,
  onRenameNode,
  onCycleNodeStatus,
  onRemoveNode,
  onResetCustomNodes,
  onOpenThread,
  splitCheckEnabled = false,
  splitCheckModelLabel = null,
  splitChecksByKey = EMPTY_SPLIT_CHECK_VIEWS,
  onRequestSplitCheck,
  onOpenSplitCheck,
}: ThreadWorkflowCanvasProps) {
  const gt = useGT();
  // `undefined` = closed, `null` = adding directly under root, `string` = adding under that custom node id.
  const [addingParentId, setAddingParentId] = useState<string | null | undefined>(undefined);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);

  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;
  const workflowCheck = splitChecksByKey[WORKFLOW_SPLIT_ALL_KEY];
  const workflowStatus = workflowCheck?.status ?? "idle";
  const workflowChecking = workflowStatus === "launching" || workflowStatus === "running";
  const workflowCheckThreadId = workflowCheck?.threadId;
  const workflowHasResult =
    workflowCheckThreadId !== undefined &&
    (workflowStatus === "completed" || workflowStatus === "error");

  const topSplitTooltip = workflowChecking
    ? workflowCheckThreadId !== undefined
      ? gt`Checking workflow tasks for split opportunities. Click to open analyzer.`
      : gt`Starting task split check`
    : splitCheckModelLabel !== null
      ? gt`Check if running tasks can be split into parallel sub-tasks (${{ model: splitCheckModelLabel }})`
      : gt`Check if running tasks can be split into parallel sub-tasks`;

  const topResultTooltip =
    workflowCheck?.summary ??
    (workflowStatus === "error"
      ? gt`Split check failed. Click to view.`
      : gt`Open split check result`);

  return (
    <div
      data-testid="thread-workflow-panel"
      className="group/wf-canvas relative flex h-full min-h-0 flex-col"
    >
      {onRequestSplitCheck !== undefined && onOpenSplitCheck !== undefined ? (
        <div className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-lg border border-border/80 bg-card/90 p-1 shadow-sm backdrop-blur-sm">
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="xs"
                variant="ghost"
                data-workflow-split-action={WORKFLOW_SPLIT_ALL_KEY}
                disabled={
                  workflowChecking ? workflowCheckThreadId === undefined : !splitCheckEnabled
                }
                onClick={() => {
                  if (workflowChecking && workflowCheckThreadId !== undefined) {
                    onOpenSplitCheck(workflowCheckThreadId);
                    return;
                  }
                  onRequestSplitCheck({ scope: "workflow" });
                }}
              >
                {workflowChecking ? <Spinner size="xs" /> : <SplitIcon className="size-3.5" />}
                <span>{workflowChecking ? gt`Checking…` : gt`Check split`}</span>
              </Button>
            }
            label={topSplitTooltip}
          />
          {workflowHasResult ? (
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  data-workflow-split-view={WORKFLOW_SPLIT_ALL_KEY}
                  onClick={() => onOpenSplitCheck(workflowCheckThreadId)}
                >
                  {workflowStatus === "error" ? (
                    <AlertCircleIcon className="size-3 text-destructive" />
                  ) : (
                    <CheckIcon className="size-3 text-success" />
                  )}
                  <span>{gt`Result`}</span>
                  <ArrowUpRightIcon className="size-3 text-muted-foreground" />
                </Button>
              }
              label={topResultTooltip}
            />
          ) : null}
        </div>
      ) : null}

      <div className="scrollbar-gutter-both flex min-h-0 flex-1 overflow-auto">
        <div className="m-auto p-8">
          <div
            className="origin-center transition-transform duration-150"
            style={zoom === 1 ? undefined : { transform: `scale(${zoom})` }}
          >
            <WorkflowNodeBranch
              node={tree}
              isAddingChild={addingParentId === null}
              isEditing={false}
              addingParentId={addingParentId}
              editingNodeId={editingNodeId}
              onStartAddChild={(parentId) => {
                setEditingNodeId(null);
                setAddingParentId(parentId);
              }}
              onSubmitAddChild={(parentId, title) => {
                onAddNode(parentId, title);
                setAddingParentId(undefined);
              }}
              onCancelAddChild={() => setAddingParentId(undefined)}
              onStartEdit={(nodeId) => {
                setAddingParentId(undefined);
                setEditingNodeId(nodeId);
              }}
              onSubmitEdit={(nodeId, title) => {
                onRenameNode(nodeId, title);
                setEditingNodeId(null);
              }}
              onCancelEdit={() => setEditingNodeId(null)}
              onCycleStatus={onCycleNodeStatus}
              onRemove={(nodeId) => {
                if (editingNodeId === nodeId) setEditingNodeId(null);
                if (addingParentId === nodeId) setAddingParentId(undefined);
                onRemoveNode(nodeId);
              }}
              onOpenThread={onOpenThread}
              splitCheckEnabled={splitCheckEnabled}
              splitCheckModelLabel={splitCheckModelLabel}
              splitChecksByKey={splitChecksByKey}
              onRequestSplitCheck={onRequestSplitCheck}
              onOpenSplitCheck={onOpenSplitCheck}
            />
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute right-3 bottom-3 flex items-center gap-1 rounded-lg border border-border/80 bg-card/90 p-1 opacity-0 shadow-sm backdrop-blur-sm transition-opacity group-hover/wf-canvas:pointer-events-auto group-hover/wf-canvas:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100">
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Add box`}
              onClick={() => {
                setEditingNodeId(null);
                setAddingParentId(null);
              }}
            >
              <PlusIcon className="size-3.5" />
            </Button>
          }
          label={gt`Add box`}
        />
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Zoom out`}
              disabled={zoomIndex <= 0}
              onClick={() => setZoomIndex((current) => Math.max(0, current - 1))}
            >
              <MinusIcon className="size-3" />
            </Button>
          }
          label={gt`Zoom out`}
        />
        <Button
          type="button"
          size="xs"
          variant="ghost"
          aria-label={gt`Reset zoom`}
          onClick={() => setZoomIndex(DEFAULT_ZOOM_INDEX)}
        >
          <span className="tabular-nums">{Math.round(zoom * 100)}%</span>
        </Button>
        <SharedTooltipTrigger
          render={
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Zoom in`}
              disabled={zoomIndex >= ZOOM_STEPS.length - 1}
              onClick={() =>
                setZoomIndex((current) => Math.min(ZOOM_STEPS.length - 1, current + 1))
              }
            >
              <PlusIcon className="size-3" />
            </Button>
          }
          label={gt`Zoom in`}
        />
        {hasCustomNodes ? (
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={gt`Reset to chat box only`}
                onClick={() => {
                  setAddingParentId(undefined);
                  setEditingNodeId(null);
                  onResetCustomNodes();
                }}
              >
                <RotateCcwIcon className="size-3" />
              </Button>
            }
            label={gt`Reset to chat box only`}
          />
        ) : null}
      </div>
    </div>
  );
}

export function ThreadWorkflowPanel({ threadRef }: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { environmentId, threadId } = threadRef;

  useOpenThreadFamily(threadRef, true);
  const familyReadState = threadFamilyRead(
    useAtomValue(threadFamilies.familyAtom(environmentId, threadId)),
  );
  const currentShell = useQuietThreadShell(threadRef);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const descendantShells = useDescendantSubagentShells(threadRef);
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTasks = useReopenedRemoteTasks(threadRef);
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const connected = useEnvironmentConnected(environmentId);
  const providers =
    useEnvironmentProvidersIgnoringCheckedAt().get(environmentId) ?? EMPTY_PROVIDERS;
  const workflowState = useThreadWorkflowStore((state) =>
    selectThreadWorkflowState(state.byThreadKey, threadRef),
  );
  const splitCheckThreads = useThreadWorkflowStore((state) =>
    selectThreadWorkflowSplitChecks(state.splitChecksByThreadKey, threadRef),
  );
  const [launchingKeys, setLaunchingKeys] = useState<ReadonlySet<string>>(() => new Set());

  const forkSourceThreadId = resolveWorkflowSplitForkSourceThreadId({
    currentThreadId: threadId,
    currentShell: currentShell?.source ?? null,
    readShell: (id) => readThreadShell(scopeThreadRef(environmentId, id))?.source ?? null,
  });
  const relationshipShells = useThreadRelationshipShells(
    forkSourceThreadId === null ? threadRef : scopeThreadRef(environmentId, forkSourceThreadId),
  );
  const relationshipShellsById = new Map(relationshipShells.map((shell) => [shell.id, shell]));

  const forkSideChat = useAtomCommand(threadEnvironment.forkSideChat, { reportFailure: false });
  const deleteThread = useAtomCommand(threadEnvironment.delete, { reportFailure: false });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden: (targetId) => hiddenKeys.has(threadKey({ environmentId, threadId: targetId })),
    childShellsComplete: familyReadState === "settled",
    resolve: m,
  });

  const subagentFallback = gt`Subagent`;
  const tree = buildThreadWorkflowTree({
    threadTitle: projection?.thread.title ?? currentShell?.title,
    fallbackTitle: gt`New thread`,
    threadActive: threadRuntimeIsActive(currentShell?.runtime),
    subagentRows: overview.rows,
    customNodes: workflowState.nodes,
    resolveSubagentTitle: (row) => resolveWorkflowSubagentTitle(row, subagentFallback),
  });

  const splitModelSelection = resolveWorkflowSplitModelSelection({
    providers,
    fallbackSelection: currentShell?.modelSelection ?? null,
  });
  const splitCheckModelLabel = formatWorkflowSplitModelLabel(splitModelSelection, providers);
  const splitCheckEnabled = canOperate && connected && forkSourceThreadId !== null;

  const splitChecksByKey: Record<string, WorkflowSplitCheckView> = {};
  const allCheckKeys = new Set([...Object.keys(splitCheckThreads), ...launchingKeys]);
  for (const key of allCheckKeys) {
    const checkThreadId = splitCheckThreads[key];
    splitChecksByKey[key] = deriveWorkflowSplitCheckView({
      isLaunching: launchingKeys.has(key),
      threadId: checkThreadId,
      shell: checkThreadId === undefined ? undefined : relationshipShellsById.get(checkThreadId),
    });
  }

  const handleOpenThread = (targetThreadId: ThreadId) => {
    const target = openSideThread({
      threadRef: scopeThreadRef(environmentId, targetThreadId),
      panelRef: threadRef,
      intent: "panel",
      navigate: (ref) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: buildThreadRouteParams(ref),
        }),
    });
    if (target === "panel") focusOpenedPanelThread(threadRef, targetThreadId);
  };

  const handleRequestSplitCheck = async (target: WorkflowSplitCheckTarget) => {
    const checkKey = target.scope === "workflow" ? WORKFLOW_SPLIT_ALL_KEY : target.node.id;
    if (!splitCheckEnabled || forkSourceThreadId === null || launchingKeys.has(checkKey)) return;

    const existing = splitChecksByKey[checkKey];
    if (
      existing !== undefined &&
      (existing.status === "running" || existing.status === "launching") &&
      existing.threadId !== undefined
    ) {
      handleOpenThread(existing.threadId);
      return;
    }

    setLaunchingKeys((current) => {
      const next = new Set(current);
      next.add(checkKey);
      return next;
    });

    const clearLaunching = () => {
      setLaunchingKeys((current) => {
        if (!current.has(checkKey)) return current;
        const next = new Set(current);
        next.delete(checkKey);
        return next;
      });
    };

    const targetThreadId = newThreadId();
    const title = buildWorkflowSplitCheckTitle(target, tree.title);
    const fork = await forkSideChat({
      environmentId,
      input: {
        commandId: CommandId.make(randomUUID()),
        sourceThreadId: forkSourceThreadId,
        targetThreadId,
        title,
      },
    });
    if (fork._tag === "Failure") {
      clearLaunching();
      if (!isAtomCommandInterrupted(fork)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not start task split check")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(fork), m) ?? m(msg("An error occurred.")),
          }),
        );
      }
      return;
    }

    const targetRef = scopeThreadRef(environmentId, targetThreadId);
    if (!(await waitForThreadShell(targetRef))) {
      clearLaunching();
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not start task split check")),
          description: m(msg("The analyzer thread was created, but it did not reach this client.")),
        }),
      );
      return;
    }

    const sideChat = readThreadShell(targetRef);
    if (sideChat === null || sideChat.archivedAt !== null) {
      clearLaunching();
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not start task split check")),
          description: m(msg("The analyzer thread is no longer available.")),
        }),
      );
      return;
    }

    const prompt = buildWorkflowSplitCheckPrompt({
      target,
      rootThreadId: threadId,
      rootTitle: tree.title,
      rootStatus: tree.status,
      tree,
    });

    const turn = await startThreadTurn({
      environmentId,
      input: {
        commandId: CommandId.make(randomUUID()),
        threadId: targetThreadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: prompt,
          attachments: [],
        },
        ...(splitModelSelection === undefined ? {} : { modelSelection: splitModelSelection }),
        titleSeed: title,
        runtimeMode: sideChat.runtimeMode,
        interactionMode: "default",
        createdAt: new Date().toISOString(),
        resendAfterSocketLoss: false,
      },
    });

    if (turn._tag === "Failure") {
      clearLaunching();
      if (!isAtomCommandOutcomeUnknown(turn)) {
        void deleteThread({
          environmentId,
          input: { threadId: targetThreadId, onlyIfUnused: true },
        });
      }
      if (!isAtomCommandInterrupted(turn)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: m(msg("Could not start task split check")),
            description:
              thrownErrorMessage(squashAtomCommandFailure(turn), m) ?? m(msg("An error occurred.")),
          }),
        );
      }
      return;
    }

    useThreadWorkflowStore.getState().setSplitCheckThread(threadRef, checkKey, targetThreadId);
    clearLaunching();
  };

  return (
    <ThreadWorkflowCanvas
      tree={tree}
      hasCustomNodes={workflowState.nodes.length > 0}
      onAddNode={(parentId, title) =>
        useThreadWorkflowStore.getState().addNode(threadRef, { parentId, title })
      }
      onRenameNode={(nodeId, title) =>
        useThreadWorkflowStore.getState().renameNode(threadRef, nodeId, title)
      }
      onCycleNodeStatus={(nodeId) =>
        useThreadWorkflowStore.getState().cycleNodeStatus(threadRef, nodeId)
      }
      onRemoveNode={(nodeId) => useThreadWorkflowStore.getState().removeNode(threadRef, nodeId)}
      onResetCustomNodes={() => useThreadWorkflowStore.getState().resetThread(threadRef)}
      onOpenThread={handleOpenThread}
      splitCheckEnabled={splitCheckEnabled}
      splitCheckModelLabel={splitCheckModelLabel}
      splitChecksByKey={splitChecksByKey}
      onRequestSplitCheck={(target) => {
        void handleRequestSplitCheck(target);
      }}
      onOpenSplitCheck={handleOpenThread}
    />
  );
}
