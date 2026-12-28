import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  PAPLIBA_WORKBENCH_PARTITION,
  type PaplibaWorkbenchState,
} from "@t3tools/contracts/paplibaWorkbench";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { T, useGT, useMessages } from "gt-react";
import {
  ExternalLinkIcon,
  FolderGit2Icon,
  RefreshCwIcon,
  RotateCwIcon,
  SquareIcon,
  WorkflowIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { isElectron } from "~/env";
import { useStableCallback } from "~/hooks/useStableCallback";
import { cn } from "~/lib/utils";
import { ensureLocalApi } from "~/localApi";
import { useProjects } from "~/state/entities";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { serverEnvironment } from "~/state/server";
import { useEnvironmentScope } from "~/state/session";
import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Spinner } from "../ui/spinner";
import {
  PAPLIBA_WORKBENCH_WORKSPACE_STORAGE_KEY,
  buildPaplibaWorkbenchEmbedUrl,
  filterLocalWorkbenchProjects,
  resolvePaplibaWorkbenchEmbedMode,
  selectInitialWorkbenchWorkspace,
} from "./PaplibaWorkbenchPage.logic";

type WorkbenchWebviewElement = HTMLElement & {
  reload?: () => void;
};

const IDLE_WORKBENCH_STATUS_ATOM = Atom.make(
  AsyncResult.initial<PaplibaWorkbenchState, never>(),
).pipe(Atom.withLabel("papliba-workbench:panel-status:idle"));

const STOPPED_WORKBENCH_STATE: PaplibaWorkbenchState = {
  status: "stopped",
  url: null,
  port: null,
  workspaceDir: null,
  pid: null,
  error: null,
};

function readSavedWorkbenchWorkspace(): string | null {
  try {
    const value = window.localStorage.getItem(PAPLIBA_WORKBENCH_WORKSPACE_STORAGE_KEY);
    return value && value.trim().length > 0 ? value.trim() : null;
  } catch {
    return null;
  }
}

function writeSavedWorkbenchWorkspace(workspaceDir: string): void {
  try {
    window.localStorage.setItem(PAPLIBA_WORKBENCH_WORKSPACE_STORAGE_KEY, workspaceDir);
  } catch {
    // Ignore storage write failures in restricted browsing contexts.
  }
}

export interface PaplibaWorkbenchPanelProps {
  readonly threadRef: ScopedThreadRef;
  readonly serverThreadRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | undefined;
  readonly visible: boolean;
}

export function PaplibaWorkbenchPanel({
  threadRef,
  serverThreadRef,
  workspaceRoot,
  visible,
}: PaplibaWorkbenchPanelProps) {
  const gt = useGT();
  const m = useMessages();

  const localEnvironmentId = useAtomValue(localEnvironmentIdAtom);
  const environmentId = localEnvironmentId ?? threadRef.environmentId;
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const allProjects = useProjects();
  const localProjects = filterLocalWorkbenchProjects(allProjects, environmentId);

  const statusQuery = useAtomValue(
    environmentId !== null
      ? serverEnvironment.paplibaWorkbenchStatus({ environmentId, input: {} })
      : IDLE_WORKBENCH_STATUS_ATOM,
  );
  const startWorkbenchCmd = useAtomCommand(serverEnvironment.startPaplibaWorkbench, {
    reportFailure: false,
  });
  const stopWorkbenchCmd = useAtomCommand(serverEnvironment.stopPaplibaWorkbench, {
    reportFailure: false,
  });

  const [override, setOverride] = useState<{
    readonly state: PaplibaWorkbenchState;
    readonly baseServerState: PaplibaWorkbenchState | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [manualWorkspace, setManualWorkspace] = useState<{
    readonly forRoot: string | undefined;
    readonly workspaceDir: string;
  } | null>(null);
  const manuallyStoppedRef = useRef(false);
  const autoStartTargetRef = useRef<string | null>(null);
  const webviewRef = useRef<WorkbenchWebviewElement | null>(null);

  const serverState = statusQuery._tag === "Success" ? statusQuery.value : null;
  const activeOverride =
    override !== null && override.baseServerState === serverState ? override.state : null;
  const workbenchState = activeOverride ?? serverState ?? STOPPED_WORKBENCH_STATE;
  const effectiveStatus = busy ? "starting" : workbenchState.status;

  const selectedWorkspace =
    manualWorkspace !== null && manualWorkspace.forRoot === workspaceRoot
      ? manualWorkspace.workspaceDir
      : null;

  const targetWorkspace = selectInitialWorkbenchWorkspace({
    requestedWorkspace: selectedWorkspace ?? workspaceRoot?.trim() ?? undefined,
    runningWorkspace: workbenchState.status === "running" ? workbenchState.workspaceDir : undefined,
    savedWorkspace: readSavedWorkbenchWorkspace(),
    projects: localProjects,
  });
  const activeWorkspace = targetWorkspace ?? workbenchState.workspaceDir;

  const startWorkbench = useStableCallback(
    async (options: { readonly workspaceDir?: string | null; readonly forceRestart?: boolean }) => {
      if (environmentId === null || !canOperate) return;
      manuallyStoppedRef.current = false;
      setBusy(true);
      const workspaceDir = options.workspaceDir?.trim() || undefined;
      const snapshotBefore = serverState;
      setOverride({
        baseServerState: snapshotBefore,
        state: {
          status: "starting",
          url: options.forceRestart ? null : workbenchState.url,
          port: workbenchState.port,
          workspaceDir: workspaceDir ?? workbenchState.workspaceDir,
          pid: workbenchState.pid,
          error: null,
        },
      });
      const result = await startWorkbenchCmd({
        environmentId,
        input: {
          ...(workspaceDir ? { workspaceDir } : {}),
          ...(options.forceRestart ? { forceRestart: true } : {}),
        },
      });
      setBusy(false);
      if (result._tag === "Success") {
        if (result.value.workspaceDir) {
          writeSavedWorkbenchWorkspace(result.value.workspaceDir);
        }
        setOverride({ baseServerState: snapshotBefore, state: result.value });
        return;
      }
      if (result._tag === "Failure") {
        setOverride({
          baseServerState: snapshotBefore,
          state: {
            status: "error",
            url: null,
            port: null,
            workspaceDir: workspaceDir ?? workbenchState.workspaceDir,
            pid: null,
            error:
              errorDisplayMessage(squashAtomCommandFailure(result), m) ??
              gt`Failed to start Papliba Workbench.`,
          },
        });
      }
    },
  );

  const stopWorkbench = useStableCallback(async () => {
    if (environmentId === null || !canOperate) return;
    manuallyStoppedRef.current = true;
    autoStartTargetRef.current = null;
    setBusy(true);
    const snapshotBefore = serverState;
    const result = await stopWorkbenchCmd({
      environmentId,
      input: {},
    });
    setBusy(false);
    if (result._tag === "Success") {
      setOverride({ baseServerState: snapshotBefore, state: result.value });
    } else if (result._tag === "Failure") {
      setOverride({
        baseServerState: snapshotBefore,
        state: {
          ...workbenchState,
          status: "error",
          error:
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
            gt`Failed to stop Papliba Workbench.`,
        },
      });
    }
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Starts or retargets the local Papliba Workbench process when the right panel tab is visible.
  useEffect(() => {
    if (
      !visible ||
      environmentId === null ||
      !canOperate ||
      busy ||
      manuallyStoppedRef.current ||
      workbenchState.status === "starting" ||
      workbenchState.status === "error"
    ) {
      return;
    }
    const desired = targetWorkspace ?? "__default__";
    const alreadyRunningDesired =
      workbenchState.status === "running" &&
      (targetWorkspace === null || workbenchState.workspaceDir === targetWorkspace);
    if (alreadyRunningDesired) {
      autoStartTargetRef.current = desired;
      return;
    }
    if (autoStartTargetRef.current === desired) return;
    autoStartTargetRef.current = desired;
    void startWorkbench({ workspaceDir: targetWorkspace });
  }, [
    busy,
    canOperate,
    environmentId,
    startWorkbench,
    targetWorkspace,
    visible,
    workbenchState.status,
    workbenchState.workspaceDir,
  ]);

  const handleProjectChange = (nextWorkspace: string | null) => {
    if (!nextWorkspace) return;
    setManualWorkspace({ forRoot: workspaceRoot, workspaceDir: nextWorkspace });
    writeSavedWorkbenchWorkspace(nextWorkspace);
    manuallyStoppedRef.current = false;
    autoStartTargetRef.current = nextWorkspace;
    void startWorkbench({ workspaceDir: nextWorkspace });
  };

  const activeThreadId = serverThreadRef?.threadId ?? null;
  const embedUrl = buildPaplibaWorkbenchEmbedUrl({
    baseUrl: workbenchState.url,
    threadId: activeThreadId,
    host: "t3code",
  });
  const embedMode = resolvePaplibaWorkbenchEmbedMode({
    isElectron,
    workbenchUrl: embedUrl,
  });
  const isLive = workbenchState.status === "running" && embedMode !== "none";

  const selectedProjectLabel =
    localProjects.find((project) => project.workspaceRoot === activeWorkspace)?.title ??
    activeWorkspace?.split(/[\\/]/).filter(Boolean).at(-1) ??
    gt`Select project`;

  const reloadSurface = () => {
    if (embedMode === "webview" && webviewRef.current?.reload) {
      webviewRef.current.reload();
      return;
    }
    setReloadNonce((current) => current + 1);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <div className="flex h-9 shrink-0 items-center justify-between gap-1.5 border-b border-border/70 px-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={cn(
              "size-2 shrink-0 rounded-full",
              effectiveStatus === "running"
                ? "bg-success"
                : effectiveStatus === "starting"
                  ? "bg-warning"
                  : effectiveStatus === "error"
                    ? "bg-destructive"
                    : "bg-muted-foreground/40",
            )}
            aria-hidden
          />
          {localProjects.length > 0 ? (
            <Select value={activeWorkspace ?? ""} onValueChange={handleProjectChange}>
              <SelectTrigger
                size="sm"
                className="w-auto max-w-48"
                aria-label={gt`Workbench project`}
              >
                <FolderGit2Icon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                <SelectValue>{selectedProjectLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {localProjects.map((project) => (
                  <SelectItem key={project.workspaceRoot} value={project.workspaceRoot}>
                    {project.title}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : (
            <span className="truncate text-xs font-medium text-foreground">
              <T>Papliba Workbench</T>
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {isLive ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Reload Papliba Workbench view`}
                  onClick={reloadSurface}
                >
                  <RotateCwIcon />
                </Button>
              }
              label={gt`Reload view`}
              side="bottom"
            />
          ) : null}

          {canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Restart Papliba Workbench`}
                  disabled={busy || environmentId === null}
                  onClick={() =>
                    void startWorkbench({
                      workspaceDir: activeWorkspace,
                      forceRestart: true,
                    })
                  }
                >
                  <RefreshCwIcon />
                </Button>
              }
              label={gt`Restart workbench`}
              side="bottom"
            />
          ) : null}

          {embedUrl ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={gt`Open Papliba Workbench in browser`}
                  onClick={() => {
                    void ensureLocalApi().shell.openExternal(embedUrl);
                  }}
                >
                  <ExternalLinkIcon />
                </Button>
              }
              label={gt`Open in browser`}
              side="bottom"
            />
          ) : null}

          {isLive && canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-destructive"
                  aria-label={gt`Stop Papliba Workbench`}
                  disabled={busy}
                  onClick={() => void stopWorkbench()}
                >
                  <SquareIcon />
                </Button>
              }
              label={gt`Stop workbench`}
              side="bottom"
            />
          ) : null}
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col bg-background">
        {embedMode === "webview" && embedUrl ? (
          <webview
            key={`${embedUrl}:${reloadNonce}`}
            ref={(node: WorkbenchWebviewElement | null) => {
              webviewRef.current = node;
            }}
            src={embedUrl}
            partition={PAPLIBA_WORKBENCH_PARTITION}
            className="h-full w-full flex-1 border-0"
          />
        ) : effectiveStatus === "starting" ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <Spinner />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-foreground">
                <T>Starting Papliba Workbench…</T>
              </p>
              <p className="max-w-xs truncate font-mono text-xs text-muted-foreground">
                {activeWorkspace ?? gt`Loading repository workflows and local S Code runner.`}
              </p>
            </div>
          </div>
        ) : embedMode === "browser-only" && embedUrl ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <WorkflowIcon className="size-8 text-muted-foreground/70" aria-hidden />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-foreground">
                <T>Papliba Workbench is running locally</T>
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                <T>
                  Inline embedding requires the Sunny Code desktop app. Open the local loopback
                  workbench directly in your browser.
                </T>
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void ensureLocalApi().shell.openExternal(embedUrl);
              }}
            >
              <ExternalLinkIcon className="size-3.5" aria-hidden />
              <T>Open Workbench URL</T>
            </Button>
          </div>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
            <WorkflowIcon className="size-8 text-muted-foreground/70" aria-hidden />
            <div className="flex flex-col gap-1">
              <p className="text-sm font-medium text-foreground">
                {effectiveStatus === "error" ? (
                  <T>Could not start Papliba Workbench</T>
                ) : (
                  <T>Papliba Workbench</T>
                )}
              </p>
              <p className="max-w-xs text-xs text-muted-foreground">
                {workbenchState.error ? (
                  workbenchState.error
                ) : (
                  <T>
                    Build and run visual workbench.yaml workflow DAGs with your local S Code agents
                    and checks.
                  </T>
                )}
              </p>
            </div>
            <Button
              size="sm"
              disabled={busy || environmentId === null || !canOperate}
              onClick={() => void startWorkbench({ workspaceDir: activeWorkspace })}
            >
              {effectiveStatus === "error" ? <T>Retry</T> : <T>Start Workbench</T>}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
