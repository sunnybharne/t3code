import { useAtomValue } from "@effect/atom-react";
import {
  scopeProjectRef,
  scopedThreadKey,
  scopeThreadRef,
} from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  resolveStatusBarModeBadge,
  type StatusBarTone,
} from "@t3tools/client-runtime/state/status-bar";
import { asLaunchingThread, isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { resolveThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { projectScriptCwd } from "@t3tools/shared/projectScripts";
import * as Atom from "effect/reactivity/Atom";
import { part, plural, useGT, useMessages } from "gt-react";
import { ActivityIcon } from "lucide-react";

import { useComposerDraftStore, usePromotingDraftThreadKeys } from "../../composerDraftStore";
import { useShownThreadRouteTarget } from "../../hooks/useShownThreadRouteTarget";
import { cn } from "../../lib/utils";
import { toggleMultiChatView, useMultiChatStore } from "../../multiChatStore";
import {
  resolveThreadDetailRef,
  useProject,
  useQuietThreadShell,
  useThreadOutline,
} from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { environmentThreadShells } from "../../state/threads";
import { resolveActiveThreadRouteRef } from "../../threadRoutes";
import { useCloseAppModal } from "../sidebar/mainAppLocation";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const STATUS_BAR_SEGMENT_BUTTON_CLASS =
  "inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-md px-1.5 text-2xs text-sidebar-foreground transition-colors hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring";

const STATUS_BAR_SEGMENT_STATIC_CLASS =
  "inline-flex h-6 shrink-0 cursor-default items-center gap-1 rounded-md px-1.5 text-2xs text-sidebar-foreground transition-colors hover:bg-sidebar-row-hover";

const MODE_BADGE_TONE_CLASSES: Record<StatusBarTone, string> = {
  accent: "bg-primary/15 text-primary",
  warning: "bg-warning/15 text-warning-foreground",
  error: "bg-destructive/15 text-destructive",
  neutral: "bg-muted text-muted-foreground",
};

interface WorkingThreadCountState {
  readonly count: number;
  readonly promotingCandidates: readonly string[];
}

const workingThreadCountStateAtom = Atom.make((get): WorkingThreadCountState => {
  const shells = get(environmentThreadShells.quietThreadShellsAtom);
  const delegatedUnderParent = get(environmentThreadShells.delegatedUnderParentAtom);
  let count = 0;
  const promotingCandidates: string[] = [];
  for (const thread of shells) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    if (isShownUnderParent(ref, thread.lineage, delegatedUnderParent)) continue;
    if (isThreadWorking(thread)) {
      count += 1;
    } else if (isThreadWorking(asLaunchingThread(thread))) {
      promotingCandidates.push(scopedThreadKey(ref));
    }
  }
  return { count, promotingCandidates };
}).pipe(
  Atom.withEquality(
    (previous: WorkingThreadCountState, next: WorkingThreadCountState) =>
      previous.count === next.count &&
      previous.promotingCandidates.length === next.promotingCandidates.length &&
      previous.promotingCandidates.every((key, index) => key === next.promotingCandidates[index]),
  ),
  Atom.withLabel("status-bar:working-thread-count"),
);

function useStatusBarResolvedTarget() {
  const { shownTarget, modalOpen } = useShownThreadRouteTarget();
  const primaryEnvironmentId = usePrimaryEnvironmentId();

  const draftId = shownTarget?.kind === "draft" ? shownTarget.draftId : null;
  const draftThread = useComposerDraftStore((store) => {
    if (shownTarget === null) return null;
    return shownTarget.kind === "server"
      ? store.getDraftSessionByRef(shownTarget.threadRef)
      : store.getDraftSession(shownTarget.draftId);
  });

  const activeThreadRef = resolveActiveThreadRouteRef(shownTarget, draftThread);
  const serverShell = useQuietThreadShell(activeThreadRef);
  const detailRef = resolveThreadDetailRef(activeThreadRef, {
    shellExists: serverShell !== null,
    waitForShell: draftThread !== null,
  });
  const outline = useThreadOutline(detailRef);
  const outlineThread = outline?.projection.thread ?? null;

  const environmentId =
    serverShell?.environmentId ??
    activeThreadRef?.environmentId ??
    draftThread?.environmentId ??
    null;
  const effectiveEnvironmentId = environmentId ?? primaryEnvironmentId;
  const projectId =
    serverShell?.projectId ?? outlineThread?.projectId ?? draftThread?.projectId ?? null;
  const projectRef =
    environmentId !== null && projectId !== null ? scopeProjectRef(environmentId, projectId) : null;
  const project = useProject(projectRef);

  const worktreePath =
    serverShell?.worktreePath ?? outlineThread?.worktreePath ?? draftThread?.worktreePath ?? null;
  const gitCwd = project
    ? projectScriptCwd({ project: { cwd: project.workspaceRoot }, worktreePath })
    : null;

  return {
    shownTarget,
    modalOpen,
    draftId,
    serverShell,
    effectiveEnvironmentId,
    gitCwd,
  };
}

export function useStatusBarActiveTarget(): {
  readonly environmentId: EnvironmentId | null;
  readonly gitCwd: string | null;
} {
  const target = useStatusBarResolvedTarget();
  return {
    environmentId: target.effectiveEnvironmentId,
    gitCwd: target.gitCwd,
  };
}

function StatusBarModeBadgeSegment({
  serverShell,
}: {
  readonly serverShell: EnvironmentThreadShell | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const status = serverShell === null ? null : resolveThreadListStatus(serverShell);
  const badge = resolveStatusBarModeBadge(status, messages);
  if (badge === null) return null;

  return (
    <SharedTooltipTrigger
      render={
        <span
          data-status-bar-mode={badge.kind}
          className={cn(
            "inline-flex h-5 shrink-0 cursor-default items-center gap-1.5 rounded-sm px-1.5 font-mono text-2xs font-semibold uppercase tracking-wide",
            MODE_BADGE_TONE_CLASSES[badge.tone],
          )}
        />
      }
      label={gt`Thread status: ${{ status: badge.label }}`}
      side="top"
      sideOffset={8}
    >
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-current" />
      <span>{badge.label}</span>
    </SharedTooltipTrigger>
  );
}

function StatusBarWorkingThreadsSegment({
  workingCount,
  canToggleMultiChat,
  modalOpen,
}: {
  readonly workingCount: number;
  readonly canToggleMultiChat: boolean;
  readonly modalOpen: boolean;
}) {
  const gt = useGT();
  const closeAppModal = useCloseAppModal();
  const multiChatOpen = useMultiChatStore((store) => store.open);

  if (workingCount === 0) return null;

  const pillText = gt`${plural(
    { count: workingCount },
    {
      one: part`${{ count: workingCount }} working`,
      other: part`${{ count: workingCount }} working`,
    },
  )}`;
  const tooltipSummary = gt`${plural(
    { count: workingCount },
    {
      one: part`${{ count: workingCount }} thread currently working`,
      other: part`${{ count: workingCount }} threads currently working`,
    },
  )}`;

  const handleToggleMultiChat = () => {
    const nextOpen = !useMultiChatStore.getState().open;
    toggleMultiChatView();
    if (nextOpen && modalOpen) {
      void closeAppModal();
    }
  };

  if (!canToggleMultiChat) {
    return (
      <SharedTooltipTrigger
        render={
          <span
            data-status-bar-working-count={workingCount}
            className={cn(STATUS_BAR_SEGMENT_STATIC_CLASS, "font-mono tabular-nums text-primary")}
          />
        }
        label={tooltipSummary}
        side="top"
        sideOffset={8}
      >
        <ActivityIcon className="size-3 shrink-0" aria-hidden="true" />
        <span className="whitespace-nowrap">{pillText}</span>
      </SharedTooltipTrigger>
    );
  }

  return (
    <SharedTooltipTrigger
      render={
        <button
          type="button"
          data-status-bar-working-count={workingCount}
          aria-pressed={multiChatOpen}
          onClick={handleToggleMultiChat}
          className={cn(
            STATUS_BAR_SEGMENT_BUTTON_CLASS,
            "font-mono tabular-nums text-primary",
            multiChatOpen && "bg-sidebar-row-selected",
          )}
        />
      }
      label={
        multiChatOpen
          ? gt`${{ summary: tooltipSummary }} (click to exit multi-chat)`
          : gt`${{ summary: tooltipSummary }} (click to open multi-chat)`
      }
      side="top"
      sideOffset={8}
    >
      <ActivityIcon className="size-3 shrink-0" aria-hidden="true" />
      <span className="whitespace-nowrap">{pillText}</span>
    </SharedTooltipTrigger>
  );
}

export function AppBottomStatusBarContext() {
  const { shownTarget, modalOpen, serverShell } = useStatusBarResolvedTarget();
  const { count: baseWorkingCount, promotingCandidates } = useAtomValue(
    workingThreadCountStateAtom,
  );
  const promotingDraftThreadKeys = usePromotingDraftThreadKeys();

  let promotingWorkingCount = 0;
  for (const key of promotingDraftThreadKeys) {
    if (promotingCandidates.includes(key)) promotingWorkingCount += 1;
  }
  const workingCount = baseWorkingCount + promotingWorkingCount;
  const hasModeBadge =
    serverShell !== null &&
    resolveStatusBarModeBadge(resolveThreadListStatus(serverShell)) !== null;

  if (!hasModeBadge && workingCount === 0) return null;

  return (
    <>
      <span aria-hidden="true" className="mx-1 h-3.5 w-px shrink-0 bg-sidebar-border" />
      <div className="flex min-w-0 items-center gap-1" data-status-bar-context="">
        <StatusBarModeBadgeSegment serverShell={serverShell} />
        <StatusBarWorkingThreadsSegment
          workingCount={workingCount}
          canToggleMultiChat={shownTarget !== null}
          modalOpen={modalOpen}
        />
      </div>
    </>
  );
}
