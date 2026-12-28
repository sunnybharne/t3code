import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  reconcileStableMultiChatOrder,
  selectMultiChatThreads,
  type MultiChatBucket,
  type MultiChatEntry,
  type MultiChatLayoutMode,
} from "@t3tools/client-runtime/state/multi-chat-view";
import {
  resolveProjectDisplayTitle,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import { scratchProjectDefaultLabel } from "@t3tools/client-runtime/state/scratch-project-title";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ThreadListStatus } from "@t3tools/client-runtime/state/thread-status";
import { quietThreadShellList } from "@t3tools/client-runtime/state/threads";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  Columns3Icon,
  EyeIcon,
  LayoutGridIcon,
  Maximize2Icon,
  PlusIcon,
  XIcon,
} from "lucide-react";
import { memo, useEffect, useEffectEvent, useState } from "react";

import { ComposerHandleContext } from "../../composerHandleContext";
import { isElectron } from "../../env";
import { useClientSettings } from "../../hooks/useSettings";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { cn, isMacPlatform } from "../../lib/utils";
import { closeMultiChatView, useMultiChatStore } from "../../multiChatStore";
import { showPanelOnPage } from "../../rightPanelStore";
import {
  buildSidebarProjectSnapshots,
  resolveSidebarProjectScope,
} from "../../sidebarProjectGrouping";
import {
  useAllEnvironmentProjectSnapshotsReady,
  useDelegatedUnderParent,
  useProjects,
} from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { environmentProjects, useProjectIconFallbacks } from "../../state/projects";
import { environmentThreadShells } from "../../state/threads";
import { textDirection } from "../../textDirection";
import { useThreadPopout } from "../../threadPopoutStore";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useUiStateStore } from "../../uiStateStore";
import ChatView from "../ChatView";
import { ProjectFavicon } from "../ProjectFavicon";
import { useSnoozeWakeClock } from "../Sidebar.logic";
import { PoppedOutThreadState } from "../ThreadPopoutHost";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { SidebarInset } from "../ui/sidebar";
import { Spinner } from "../ui/spinner";
import { Toggle } from "../ui/toggle";
import { BackgroundThreadContext, HiddenThreadContext } from "./backgroundThread";

// Holds streaming tick churn out of the grid container while reacting to status and list changes.
const multiChatThreadShellsAtom = quietThreadShellList(
  environmentThreadShells.visibleThreadShellsAtom,
);

function sameStringArray(left: readonly string[], right: readonly string[]): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

export function multiChatToggleShortcutLabel(): string {
  return typeof navigator !== "undefined" && isMacPlatform(navigator.platform)
    ? "⌘⌥G"
    : "Ctrl+Alt+G";
}

function gridClassNameForCount(count: number): string {
  if (count <= 1) return "grid-cols-1 grid-rows-1";
  if (count === 2) return "grid-cols-1 lg:grid-cols-2 lg:grid-rows-1";
  if (count <= 4) return "grid-cols-1 md:grid-cols-2 md:grid-rows-2";
  if (count <= 6) return "grid-cols-1 md:grid-cols-2 md:grid-rows-3 xl:grid-cols-3 xl:grid-rows-2";
  return "grid-cols-1 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4 auto-rows-fr";
}

function PaneStatusBadge({
  bucket,
  status,
}: {
  readonly bucket: MultiChatBucket;
  readonly status: ThreadListStatus;
}) {
  const gt = useGT();
  if (bucket === "settled") {
    return (
      <Badge variant="secondary" size="sm">
        <CircleCheckIcon />
        {gt({ context: "sidebar section" })`Settled`}
      </Badge>
    );
  }
  if (status === "preparing") {
    return (
      <Badge variant="info" size="sm">
        <Spinner size="xs" />
        {gt({ context: "thread status" })`Preparing`}
      </Badge>
    );
  }
  if (status === "working" || status === "connecting" || status === "reconnecting") {
    return (
      <Badge variant="info" size="sm">
        <Spinner size="xs" />
        {gt({ context: "thread status" })`Working`}
      </Badge>
    );
  }
  if (status === "waiting") {
    return (
      <Badge variant="info" size="sm">
        {gt({ context: "thread status" })`Waiting`}
      </Badge>
    );
  }
  if (status === "approval") {
    return (
      <Badge variant="warning" size="sm">
        <CircleAlertIcon />
        {gt({ context: "thread status: needs approval" })`Approval`}
      </Badge>
    );
  }
  if (status === "input") {
    return (
      <Badge variant="warning" size="sm">
        <CircleAlertIcon />
        {gt({ context: "thread status: needs user input" })`Input`}
      </Badge>
    );
  }
  if (status === "action") {
    return (
      <Badge variant="warning" size="sm">
        <CircleAlertIcon />
        {gt({
          context:
            "thread status: the agent waits until the user does something outside the thread",
        })`Needs you`}
      </Badge>
    );
  }
  if (status === "request") {
    return (
      <Badge variant="warning" size="sm">
        <CircleAlertIcon />
        {gt({ context: "thread status: guest request" })`Request`}
      </Badge>
    );
  }
  if (status === "failed") {
    return (
      <Badge variant="error" size="sm">
        <CircleAlertIcon />
        {gt({ context: "thread status" })`Failed`}
      </Badge>
    );
  }
  if (status === "limited") {
    return (
      <Badge variant="warning" size="sm">
        <CircleAlertIcon />
        {gt({ context: "thread status: usage limited" })`Limited`}
      </Badge>
    );
  }
  return (
    <Badge variant="success" size="sm">
      <CircleCheckIcon />
      {gt({ context: "thread status" })`Done`}
    </Badge>
  );
}

const MultiChatThreadPane = memo(function MultiChatThreadPane({
  entry,
  project,
  projects,
  layoutMode,
  scrollableGridRow,
  focused,
  onFocusPane,
  onHidePane,
}: {
  readonly entry: MultiChatEntry<EnvironmentThreadShell>;
  readonly project: EnvironmentProject | null;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly layoutMode: MultiChatLayoutMode;
  readonly scrollableGridRow: boolean;
  readonly focused: boolean;
  readonly onFocusPane: (threadKey: string) => void;
  readonly onHidePane: (threadKey: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const { thread, threadKey, bucket, status } = entry;
  const threadRef = scopeThreadRef(thread.environmentId, thread.id);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const iconFallbacks = useProjectIconFallbacks(project, projectGroupingSettings);
  const projectDisplayName = project
    ? (scratchProjectDefaultLabel(project, m) ??
      resolveProjectDisplayTitle(project, projects, projectGroupingSettings))
    : null;

  const openFullThread = () => {
    closeMultiChatView();
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(threadRef),
    });
  };
  const showPanel = useEffectEvent(openFullThread);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- routes embedded panel actions (diff, files, subagents) back to the thread's full view
  useEffect(() => {
    if (poppedOut) return;
    return showPanelOnPage({ environmentId: thread.environmentId, threadId: thread.id }, () =>
      showPanel(),
    );
  }, [poppedOut, thread.environmentId, thread.id]);

  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: openFullThread,
    runShellCommand: openFullThread,
  };

  return (
    <section
      aria-label={thread.title}
      data-multi-chat-pane={threadKey}
      onFocusCapture={() => onFocusPane(threadKey)}
      onPointerDownCapture={() => onFocusPane(threadKey)}
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden border-t-2 bg-background",
        focused ? "border-t-primary" : "border-t-transparent",
        layoutMode === "columns"
          ? "h-full min-w-92 flex-1"
          : scrollableGridRow
            ? "h-full min-h-80"
            : "h-full",
      )}
    >
      <div className="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/70 bg-muted/20 pr-1.5 pl-2.5">
        <PaneStatusBadge bucket={bucket} status={status} />
        {project ? (
          <ProjectFavicon
            project={project}
            fallbackProjects={iconFallbacks}
            className="size-3.5 shrink-0"
          />
        ) : null}
        <SharedTooltipTrigger
          render={
            <button
              type="button"
              onDoubleClick={openFullThread}
              className="min-w-0 flex-1 truncate text-left text-xs font-medium text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              dir={textDirection(thread.title)}
            />
          }
          label={
            <div className="flex flex-col gap-0.5">
              <span dir={textDirection(thread.title)}>{thread.title}</span>
              {projectDisplayName ? (
                <span className="text-muted-foreground">{projectDisplayName}</span>
              ) : null}
            </div>
          }
          side="bottom"
        >
          {thread.title}
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Open in single view`}
              onClick={openFullThread}
            />
          }
          label={gt`Open in single view`}
          side="bottom"
        >
          <Maximize2Icon className="size-3.5" />
        </SharedTooltipTrigger>
        <SharedTooltipTrigger
          render={
            <Button
              variant="ghost-muted"
              size="icon-xs"
              aria-label={gt`Hide from side-by-side view`}
              onClick={() => onHidePane(threadKey)}
            />
          }
          label={gt`Hide from side-by-side view`}
          side="bottom"
        >
          <XIcon className="size-3.5" />
        </SharedTooltipTrigger>
      </div>

      {poppedOut ? (
        <PoppedOutThreadState threadRef={threadRef} />
      ) : (
        <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col">
          <BackgroundThreadContext value>
            <ComposerHandleContext value={null}>
              <ChatView
                environmentId={thread.environmentId}
                threadId={thread.id}
                routeKind="server"
                embedded={panel}
              />
            </ComposerHandleContext>
          </BackgroundThreadContext>
        </div>
      )}
    </section>
  );
});

export function MultiChatWorkspace({ background = false }: { readonly background?: boolean }) {
  const gt = useGT();
  const m = useMessages();
  const layoutMode = useMultiChatStore((state) => state.layoutMode);
  const filters = useMultiChatStore((state) => state.filters);
  const hiddenThreadKeys = useMultiChatStore((state) => state.hiddenThreadKeys);
  const maxVisible = useMultiChatStore((state) => state.maxVisible);
  const setLayoutMode = useMultiChatStore((state) => state.setLayoutMode);
  const toggleBucket = useMultiChatStore((state) => state.toggleBucket);
  const hideThread = useMultiChatStore((state) => state.hideThread);
  const resetHiddenThreads = useMultiChatStore((state) => state.resetHiddenThreads);
  const showMorePanes = useMultiChatStore((state) => state.showMorePanes);
  const closeMultiChat = useMultiChatStore((state) => state.closeMultiChat);

  const allThreads = useAtomValue(multiChatThreadShellsAtom);
  const projects = useProjects();
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projectGroupingSettings = useClientSettings(selectProjectGroupingSettings);
  const persistedProjectScopeKeys = useUiStateStore((state) => state.sidebarProjectScopeKeys);
  const excludedIds = useUiStateStore((state) => state.sidebarExcludedEnvironmentIds);
  const lastVisitedAtByKey = useUiStateStore((state) => state.threadLastVisitedAtById);
  const allProjectSnapshotsReady = useAllEnvironmentProjectSnapshotsReady();
  const allProjectConfigsReady = useAtomValue(environmentProjects.projectConfigsReadyAtom);

  const excludedEnvironmentIds = new Set(excludedIds);
  const scopedThreads =
    excludedEnvironmentIds.size === 0
      ? allThreads
      : allThreads.filter((thread) => !excludedEnvironmentIds.has(thread.environmentId));

  const projectGroups = buildSidebarProjectSnapshots(
    {
      projects,
      settings: projectGroupingSettings,
      groupScratchProjects: true,
      primaryEnvironmentId,
      resolveEnvironmentLabel: () => null,
    },
    m,
  );
  const { scopedProjectKeys } = resolveSidebarProjectScope({
    groups: projectGroups,
    keys: persistedProjectScopeKeys,
    settings: projectGroupingSettings,
    canClearMissingScope: allProjectSnapshotsReady && allProjectConfigsReady,
  });

  const snoozeWakeClock = useSnoozeWakeClock(scopedThreads);
  const hiddenSet = hiddenThreadKeys.length > 0 ? new Set(hiddenThreadKeys) : undefined;
  const selection = selectMultiChatThreads({
    threads: scopedThreads,
    now: new Date(snoozeWakeClock).toISOString(),
    scopedProjectKeys,
    delegatedUnderParent,
    filters,
    hiddenThreadKeys: hiddenSet,
    lastVisitedAtByKey,
    maxVisible,
  });

  const [slotKeys, setSlotKeys] = useState<readonly string[]>([]);
  const orderedEntries = reconcileStableMultiChatOrder(slotKeys, selection.entries);
  const nextSlotKeys = orderedEntries.map((entry) => entry.threadKey);
  if (!sameStringArray(slotKeys, nextSlotKeys)) {
    setSlotKeys(nextSlotKeys);
  }

  const [focusedThreadKey, setFocusedThreadKey] = useState<string | null>(null);
  const projectByKey = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project] as const),
  );
  const shortcutLabel = multiChatToggleShortcutLabel();

  return (
    <SidebarInset
      className="flex h-svh min-h-0 flex-col overflow-hidden overscroll-y-none md:h-dvh"
      inert={background}
    >
      <BackgroundThreadContext value={background}>
        <HiddenThreadContext value={background}>
          <WorkspacePageHeader electron={isElectron} className="border-b border-border/70">
            <div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto [-webkit-app-region:no-drag]">
              <div className="flex shrink-0 items-center gap-1.5 text-sm font-medium text-foreground">
                <Columns3Icon className="size-4 text-muted-foreground" />
                <span>
                  <T>Side-by-side</T>
                </span>
                <Badge variant="secondary" size="sm">
                  {orderedEntries.length}
                </Badge>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Toggle
                  size="compact"
                  variant="outline"
                  pressed={filters.showWorking}
                  onPressedChange={() => toggleBucket("working")}
                  aria-label={gt`Show working chats`}
                >
                  {selection.counts.working > 0 ? <Spinner size="xs" /> : null}
                  <span>
                    <T>Working</T>
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {selection.counts.working}
                  </span>
                </Toggle>

                <Toggle
                  size="compact"
                  variant="outline"
                  pressed={filters.showCompleted}
                  onPressedChange={() => toggleBucket("completed")}
                  aria-label={gt`Show completed chats`}
                >
                  <CircleCheckIcon className="size-3.5 text-success-foreground" />
                  <span>
                    <T>Completed</T>
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {selection.counts.completed}
                  </span>
                </Toggle>

                <Toggle
                  size="compact"
                  variant="outline"
                  pressed={filters.showSettled}
                  onPressedChange={() => toggleBucket("settled")}
                  aria-label={gt`Show settled chats`}
                >
                  <span>
                    <T>Settled</T>
                  </span>
                  <span className="text-muted-foreground tabular-nums">
                    {selection.counts.settled}
                  </span>
                </Toggle>
              </div>

              {selection.counts.hidden > 0 ? (
                <Button variant="ghost-muted" size="xs" onClick={resetHiddenThreads}>
                  <EyeIcon className="size-3.5" />
                  <T>
                    Show hidden (<Var>{selection.counts.hidden}</Var>)
                  </T>
                </Button>
              ) : null}

              {selection.overflowCount > 0 ? (
                <Button variant="outline" size="xs" onClick={showMorePanes}>
                  <PlusIcon className="size-3.5" />
                  <T>
                    Show more (<Var>{selection.overflowCount}</Var>)
                  </T>
                </Button>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
              <div
                role="group"
                aria-label={gt`Layout mode`}
                className="flex items-center rounded-lg border border-border/70 bg-muted/40 p-0.5"
              >
                <SharedTooltipTrigger
                  render={
                    <Toggle
                      size="segmented"
                      variant="segmented"
                      pressed={layoutMode === "columns"}
                      onPressedChange={(pressed) => {
                        if (pressed) setLayoutMode("columns");
                      }}
                      aria-label={gt`Side-by-side columns`}
                    >
                      <Columns3Icon className="size-3.5" />
                    </Toggle>
                  }
                  label={gt`Side-by-side columns`}
                  side="bottom"
                />
                <SharedTooltipTrigger
                  render={
                    <Toggle
                      size="segmented"
                      variant="segmented"
                      pressed={layoutMode === "grid"}
                      onPressedChange={(pressed) => {
                        if (pressed) setLayoutMode("grid");
                      }}
                      aria-label={gt`Grid layout`}
                    >
                      <LayoutGridIcon className="size-3.5" />
                    </Toggle>
                  }
                  label={gt`Grid layout`}
                  side="bottom"
                />
              </div>

              <SharedTooltipTrigger
                render={
                  <Button variant="outline" size="xs" onClick={closeMultiChat}>
                    <XIcon className="size-3.5" />
                    <span>
                      <T>Single view</T>
                    </span>
                  </Button>
                }
                label={gt`Return to single chat view (${{ shortcut: shortcutLabel }})`}
                side="bottom"
              />
            </div>
          </WorkspacePageHeader>

          {orderedEntries.length === 0 ? (
            <Empty className="flex-1">
              <EmptyHeader>
                <EmptyTitle>
                  <T>No chats match the selected filters</T>
                </EmptyTitle>
                <EmptyDescription>
                  <T>Turn on Working, Completed, or Settled above to view chats side by side.</T>
                </EmptyDescription>
              </EmptyHeader>
              <EmptyContent>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {!filters.showSettled && selection.counts.settled > 0 ? (
                    <Button variant="outline" size="sm" onClick={() => toggleBucket("settled")}>
                      <T>
                        Show settled (<Var>{selection.counts.settled}</Var>)
                      </T>
                    </Button>
                  ) : null}
                  {selection.counts.hidden > 0 ? (
                    <Button variant="outline" size="sm" onClick={resetHiddenThreads}>
                      <T>
                        Show hidden (<Var>{selection.counts.hidden}</Var>)
                      </T>
                    </Button>
                  ) : null}
                  <Button variant="secondary" size="sm" onClick={closeMultiChat}>
                    <T>Return to single view</T>
                  </Button>
                </div>
              </EmptyContent>
            </Empty>
          ) : layoutMode === "columns" ? (
            <div className="flex min-h-0 flex-1 divide-x divide-border/70 overflow-x-auto overflow-y-hidden bg-background">
              {orderedEntries.map((entry) => (
                <MultiChatThreadPane
                  key={entry.threadKey}
                  entry={entry}
                  project={
                    projectByKey.get(`${entry.thread.environmentId}:${entry.thread.projectId}`) ??
                    null
                  }
                  projects={projects}
                  layoutMode="columns"
                  scrollableGridRow={false}
                  focused={focusedThreadKey === entry.threadKey}
                  onFocusPane={setFocusedThreadKey}
                  onHidePane={hideThread}
                />
              ))}
            </div>
          ) : (
            <div
              className={cn(
                "grid min-h-0 flex-1 gap-px overflow-y-auto bg-border/70",
                gridClassNameForCount(orderedEntries.length),
              )}
            >
              {orderedEntries.map((entry) => (
                <MultiChatThreadPane
                  key={entry.threadKey}
                  entry={entry}
                  project={
                    projectByKey.get(`${entry.thread.environmentId}:${entry.thread.projectId}`) ??
                    null
                  }
                  projects={projects}
                  layoutMode="grid"
                  scrollableGridRow={orderedEntries.length > 6}
                  focused={focusedThreadKey === entry.threadKey}
                  onFocusPane={setFocusedThreadKey}
                  onHidePane={hideThread}
                />
              ))}
            </div>
          )}
        </HiddenThreadContext>
      </BackgroundThreadContext>
    </SidebarInset>
  );
}
