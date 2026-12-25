import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { threadKey } from "@t3tools/client-runtime/state/entities";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import { deriveThreadSubagentsOverview } from "@t3tools/client-runtime/state/thread-subagents";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT, useMessages } from "gt-react";
import { Maximize2Icon } from "lucide-react";

import { useRightPanelStore } from "~/rightPanelStore";
import {
  useDescendantSubagentShells,
  useHiddenThreadKeys,
  useQuietThreadProjection,
  useQuietThreadShell,
  useReopenedRemoteTasks,
} from "~/state/entities";
import { textDirection } from "~/textDirection";
import { selectThreadWorkflowState, useThreadWorkflowStore } from "~/threadWorkflowStore";

import {
  buildThreadWorkflowTree,
  resolveWorkflowSubagentTitle,
  workflowAccentColor,
} from "./threadWorkflowPanel.logic";

const MAX_PREVIEW_BRANCHES = 3;

export function ThreadDetailsWorkflowCard({
  environmentId,
  threadId,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const m = useMessages();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const currentShell = useQuietThreadShell(threadRef);
  const projection = useQuietThreadProjection(threadRef)?.projection ?? null;
  const descendantShells = useDescendantSubagentShells(threadRef);
  const hiddenKeys = useHiddenThreadKeys();
  const reopenedRemoteTasks = useReopenedRemoteTasks(threadRef);
  const workflowState = useThreadWorkflowStore((state) =>
    selectThreadWorkflowState(state.byThreadKey, threadRef),
  );

  const overview = deriveThreadSubagentsOverview({
    currentThreadId: threadId,
    projection,
    shells: descendantShells,
    reopenedRemoteTaskIds: reopenedRemoteTasks,
    isThreadHidden: (targetId) => hiddenKeys.has(threadKey({ environmentId, threadId: targetId })),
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

  const visibleChildren = tree.children.slice(0, MAX_PREVIEW_BRANCHES);
  const hiddenChildCount = Math.max(0, tree.children.length - visibleChildren.length);

  const openFullWorkflow = () => {
    useRightPanelStore.getState().open(threadRef, "workflow");
  };

  return (
    <div
      className="dropdown-glass isolate contain-paint overflow-hidden rounded-2xl"
      data-thread-details-card
      data-thread-workflow-card
    >
      <section aria-labelledby="thread-details-workflow-heading" className="px-2 pt-2 pb-2.5">
        <div className="mb-1.5 flex min-h-7 min-w-0 items-center justify-between gap-2 px-2.5">
          <h3
            id="thread-details-workflow-heading"
            className="min-w-0 truncate text-2xs font-medium text-muted-foreground select-none"
          >
            {gt`Workflow`}
          </h3>
          <button
            type="button"
            onClick={openFullWorkflow}
            aria-label={gt`Open workflow view`}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
          >
            <span>{gt`Open`}</span>
            <Maximize2Icon className="size-3" aria-hidden />
          </button>
        </div>

        <button
          type="button"
          onClick={openFullWorkflow}
          className="flex w-full cursor-pointer flex-col items-center rounded-xl px-2 py-2 text-center transition-colors hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
        >
          <div className="relative w-full overflow-hidden rounded-(--radius) border border-border bg-card px-3 pt-3 pb-2.5">
            <span
              aria-hidden
              className="absolute inset-x-0 top-0 h-[3px]"
              style={{ backgroundColor: workflowAccentColor(tree.colorIndex) }}
            />
            <div
              dir={textDirection(tree.title)}
              className="line-clamp-2 break-words text-xs font-semibold leading-snug text-card-foreground"
            >
              {tree.title}
            </div>
          </div>

          {visibleChildren.length > 0 ? (
            <div className="flex w-full flex-col items-center">
              <div className="h-3 w-0.5 bg-border" aria-hidden />
              <div className="flex w-full flex-col gap-1">
                {visibleChildren.map((child) => (
                  <div
                    key={child.id}
                    className="relative flex w-full items-center gap-2 overflow-hidden rounded-md border border-border bg-card/80 px-2.5 py-1.5 text-left"
                  >
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: workflowAccentColor(child.colorIndex) }}
                    />
                    <span
                      dir={textDirection(child.title)}
                      className="min-w-0 flex-1 truncate text-2xs font-medium text-card-foreground"
                    >
                      {child.title}
                    </span>
                  </div>
                ))}
                {hiddenChildCount > 0 ? (
                  <div className="pt-0.5 text-center text-2xs text-muted-foreground tabular-nums">
                    {gt`+${{ count: hiddenChildCount }} more`}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </button>
      </section>
    </div>
  );
}
