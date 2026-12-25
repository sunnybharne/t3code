import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sideThreadComposer, sideThreadKindOf } from "@t3tools/client-runtime/side-thread";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import { threadFamilyRead } from "@t3tools/client-runtime/state/threads";
import type { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CheckIcon,
  MinusIcon,
  PencilIcon,
  PlusIcon,
  RotateCcwIcon,
  Trash2Icon,
  WorkflowIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, useState } from "react";

import { openSideThread } from "~/lib/sideChatPane";
import { cn } from "~/lib/utils";
import { requestWorkspaceFocus } from "~/lib/workspaceFocus";
import {
  readThreadShell,
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useQuietThreadShell,
  useReopenedRemoteTasks,
} from "~/state/entities";
import { threadFamilies } from "~/state/threads";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { selectThreadWorkflowState, useThreadWorkflowStore } from "~/threadWorkflowStore";

import { useOpenThreadFamily } from "../ThreadRouteView";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import {
  buildThreadWorkflowTree,
  countWorkflowDescendants,
  resolveWorkflowSubagentTitle,
  workflowAccentColor,
  type WorkflowDiagramNode,
  type WorkflowDiagramNodeStatus,
} from "./threadWorkflowPanel.logic";

const ZOOM_STEPS = [0.75, 0.9, 1, 1.15, 1.3] as const;
const DEFAULT_ZOOM_INDEX = 2;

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
      className="relative flex w-48 flex-col gap-2 overflow-hidden rounded-(--radius) border border-ring bg-card p-3 shadow-sm"
    >
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-[3px]"
        style={{ backgroundColor: "var(--chart-2)" }}
      />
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
        className="w-full rounded-sm border border-border bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-ring"
      />
      <div className="flex items-center justify-end gap-1">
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
  const canAddChild = isRoot || isCustom;
  const addTargetParentId = isRoot ? null : node.id;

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
        className={cn(
          "group/wf-node relative flex flex-col overflow-hidden rounded-(--radius) border border-border bg-card text-center transition-colors",
          isRoot ? "w-64 min-w-52 max-w-72 px-5 pt-4 pb-4" : "w-48 px-3.5 pt-3.5 pb-3",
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
        <span
          aria-hidden
          className="absolute inset-x-0 top-0 h-[3px]"
          style={{ backgroundColor: accentColor }}
        />

        {!isRoot ? (
          <div className="mb-1.5 flex items-center justify-between gap-2">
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
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-sm px-1 py-0.5 text-2xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                  >
                    <span
                      className={cn("size-2 shrink-0 rounded-full", statusDotClass(node.status))}
                      aria-hidden
                    />
                    <span>{statusLabel(node.status, gt)}</span>
                  </button>
                }
                label={gt`Click to cycle status`}
              />
            ) : (
              <span className="inline-flex items-center gap-1.5 text-2xs text-muted-foreground">
                <span
                  className={cn("size-2 shrink-0 rounded-full", statusDotClass(node.status))}
                  aria-hidden
                />
                <span>{statusLabel(node.status, gt)}</span>
              </span>
            )}

            <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/wf-node:opacity-100 group-focus-within/wf-node:opacity-100">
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
            className="flex items-center gap-1"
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
              className="min-w-0 flex-1 rounded-sm border border-ring bg-background px-1.5 py-0.5 text-xs text-foreground outline-none"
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
              "min-w-0 break-words font-semibold text-balance text-card-foreground",
              isRoot ? "text-sm leading-snug" : "text-xs leading-snug",
            )}
          >
            {node.title}
          </div>
        )}

        {isRoot && canAddChild ? (
          <div className="absolute top-2 right-2 opacity-0 transition-opacity group-hover/wf-node:opacity-100 group-focus-within/wf-node:opacity-100">
            <SharedTooltipTrigger
              render={
                <Button
                  type="button"
                  size="icon-micro"
                  variant="ghost"
                  aria-label={gt`Add branch box`}
                  onClick={() => props.onStartAddChild(addTargetParentId)}
                >
                  <PlusIcon className="size-3.5" />
                </Button>
              }
              label={gt`Add branch box`}
            />
          </div>
        ) : null}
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
  const workflowState = useThreadWorkflowStore((state) =>
    selectThreadWorkflowState(state.byThreadKey, threadRef),
  );

  // `undefined` = closed, `null` = adding directly under root, `string` = adding under that custom node id.
  const [addingParentId, setAddingParentId] = useState<string | null | undefined>(undefined);
  const [editingNodeId, setEditingNodeId] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState(DEFAULT_ZOOM_INDEX);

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

  const totalBoxes = 1 + countWorkflowDescendants(tree);
  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;
  const hasCustomNodes = workflowState.nodes.length > 0;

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

  return (
    <div data-testid="thread-workflow-panel" className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <WorkflowIcon className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate tabular-nums">
            {gt`${plural(
              { count: totalBoxes },
              {
                one: part`${{ count: totalBoxes }} box`,
                other: part`${{ count: totalBoxes }} boxes`,
              },
            )}`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => {
              setEditingNodeId(null);
              setAddingParentId(null);
            }}
          >
            <PlusIcon className="size-3" />
            <span>{gt`Add box`}</span>
          </Button>

          <div className="flex items-center gap-0.5">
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
          </div>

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
                    useThreadWorkflowStore.getState().resetThread(threadRef);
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

      <ScrollArea scrollFade className="min-h-0 flex-1">
        <div className="flex min-h-full min-w-full items-center justify-center p-8">
          <div
            className="origin-top transition-transform duration-150"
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
                useThreadWorkflowStore.getState().addNode(threadRef, { parentId, title });
                setAddingParentId(undefined);
              }}
              onCancelAddChild={() => setAddingParentId(undefined)}
              onStartEdit={(nodeId) => {
                setAddingParentId(undefined);
                setEditingNodeId(nodeId);
              }}
              onSubmitEdit={(nodeId, title) => {
                useThreadWorkflowStore.getState().renameNode(threadRef, nodeId, title);
                setEditingNodeId(null);
              }}
              onCancelEdit={() => setEditingNodeId(null)}
              onCycleStatus={(nodeId) =>
                useThreadWorkflowStore.getState().cycleNodeStatus(threadRef, nodeId)
              }
              onRemove={(nodeId) => {
                if (editingNodeId === nodeId) setEditingNodeId(null);
                if (addingParentId === nodeId) setAddingParentId(undefined);
                useThreadWorkflowStore.getState().removeNode(threadRef, nodeId);
              }}
              onOpenThread={handleOpenThread}
            />
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
