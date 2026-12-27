import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react";
import { CpuIcon, GpuIcon, MemoryStickIcon } from "lucide-react";
import { use, useState, useSyncExternalStore, type ReactNode } from "react";

import { isPageInView, subscribePageInView } from "../../lib/documentActivity";
import { formatBytes } from "../../lib/formatBytes";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { HiddenThreadContext } from "./backgroundThread";
import {
  resolveSystemLoadSummary,
  type SystemLoadStatus,
  type SystemLoadTone,
} from "./ThreadDetailsSystemLoadCard.logic";

const IDLE_SYSTEM_LOAD_ATOM = Atom.make(AsyncResult.initial<HostResourcesSnapshot, never>()).pipe(
  Atom.withLabel("thread-details:system-load:idle"),
);

const STATUS_LABEL = {
  idle: msg({ context: "overall computer load status" })`Idle`,
  moderate: msg({ context: "overall computer load status" })`Moderate`,
  busy: msg({ context: "overall computer load status" })`Busy`,
  heavy: msg({ context: "overall computer load status" })`Heavy`,
} satisfies Record<SystemLoadStatus, string | Msg>;

export function ThreadDetailsSystemLoadCard({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const m = useMessages();
  const hiddenThread = use(HiddenThreadContext);
  const view = useOwnerWindow();
  const inView = useSyncExternalStore(
    (listener) => subscribePageInView(listener, view),
    () => isPageInView(view),
  );
  const pollingActive = !hiddenThread && inView;
  const result = useAtomValue(
    pollingActive
      ? serverEnvironment.liveSystemLoad({ environmentId, input: {} })
      : IDLE_SYSTEM_LOAD_ATOM,
  );
  const pressure = useAtomValue(environmentHostPressureAtom, (pressures) =>
    pressures.get(environmentId),
  );
  const connected = useAtomValue(
    environmentPresentations.presentationsAtom,
    (presentations) => presentations.get(environmentId)?.connection.phase === "connected",
  );
  // A reconnecting query keeps its last sample, also briefly after it reconnects. Live gauges
  // stay hidden until a sample newer than the one held when the connection dropped arrives.
  const sample = result._tag === "Success" ? result.value : null;
  const [staleSample, setStaleSample] = useState<typeof sample>(null);
  if (!connected && sample !== null && sample !== staleSample) setStaleSample(sample);
  if (!connected || sample === null || sample === staleSample) return null;

  const snapshot = sample;
  const summary = resolveSystemLoadSummary({ snapshot, pressure });
  const cpuCoresText =
    snapshot.cpuCount > 0
      ? gt`${plural(
          { count: snapshot.cpuCount },
          {
            one: part`${{ count: snapshot.cpuCount }} core`,
            other: part`${{ count: snapshot.cpuCount }} cores`,
          },
        )}`
      : null;
  const cpuDetail =
    pressure?.cpu === "severe"
      ? gt({ context: "CPU pressure status" })`Stalling`
      : pressure?.cpu === "elevated"
        ? gt({ context: "CPU pressure status" })`Elevated`
        : cpuCoresText;
  const ramDetail =
    summary.totalMemoryBytes > 0
      ? `${formatBytes(summary.usedMemoryBytes)} / ${formatBytes(summary.totalMemoryBytes)}`
      : null;
  const gpuMemoryDetail =
    snapshot.gpuMemoryUsedBytes != null
      ? snapshot.gpuMemoryTotalBytes != null && snapshot.gpuMemoryTotalBytes > 0
        ? gt`Memory: ${{ used: formatBytes(snapshot.gpuMemoryUsedBytes) }} / ${{ total: formatBytes(snapshot.gpuMemoryTotalBytes) }}`
        : gt`Memory: ${{ used: formatBytes(snapshot.gpuMemoryUsedBytes) }}`
      : null;

  return (
    <div
      className="dropdown-glass isolate contain-paint overflow-hidden rounded-2xl"
      data-thread-details-card
      data-thread-system-load-card
    >
      <section aria-labelledby="thread-details-system-load-heading" className="px-2 pt-2 pb-2.5">
        <div className="mb-1 flex min-h-7 min-w-0 items-center justify-between gap-2 px-2.5">
          <h3
            id="thread-details-system-load-heading"
            className="min-w-0 truncate text-2xs font-medium text-muted-foreground select-none"
          >
            {gt`System load`}
          </h3>
          <span
            className={cn(
              "shrink-0 text-2xs font-medium select-none",
              summary.tone === "error"
                ? "text-error"
                : summary.tone === "warning"
                  ? "text-warning"
                  : "text-muted-foreground",
            )}
          >
            {m(STATUS_LABEL[summary.status])}
          </span>
        </div>
        <div className="flex flex-col gap-0.5 text-xs">
          <SystemLoadRow
            icon={<CpuIcon className="size-3.5 shrink-0" aria-hidden />}
            label={gt({ context: "machine load row label" })`CPU`}
            detail={cpuDetail}
            percent={summary.cpuPercent}
            tone={summary.cpuTone}
            tooltip={
              <>
                <span className="text-foreground">
                  {summary.cpuPercent !== null
                    ? gt`CPU: ${{ percent: summary.cpuPercent }}%`
                    : gt`CPU: Unavailable`}
                </span>
                {cpuCoresText ? <span>{cpuCoresText}</span> : null}
                {pressure?.cpu === "severe" ? (
                  <span className="text-error-foreground">
                    {gt`Severe pressure · tasks are waiting for a free CPU.`}
                  </span>
                ) : pressure?.cpu === "elevated" ? (
                  <span className="text-warning-foreground">
                    {gt`Elevated pressure · some tasks are waiting for a free CPU.`}
                  </span>
                ) : (
                  <span>{gt`No CPU pressure`}</span>
                )}
              </>
            }
          />
          <SystemLoadRow
            icon={<GpuIcon className="size-3.5 shrink-0" aria-hidden />}
            label={gt({ context: "machine load row label" })`GPU`}
            detail={summary.gpuShortName}
            percent={summary.gpuPercent}
            tone={summary.gpuTone}
            tooltip={
              <>
                <span className="text-foreground">
                  {summary.gpuPercent !== null
                    ? gt`GPU: ${{ percent: summary.gpuPercent }}%`
                    : gt`GPU: Unavailable`}
                </span>
                {snapshot.gpuName ? (
                  <span className="text-foreground/90">{snapshot.gpuName}</span>
                ) : null}
                {gpuMemoryDetail ? <span>{gpuMemoryDetail}</span> : null}
                {summary.gpuPercent === null && !snapshot.gpuName ? (
                  <span>{gt`No GPU telemetry reported by this host.`}</span>
                ) : null}
              </>
            }
          />
          <SystemLoadRow
            icon={<MemoryStickIcon className="size-3.5 shrink-0" aria-hidden />}
            label={gt({ context: "machine load row label" })`RAM`}
            detail={ramDetail}
            percent={summary.ramPercent}
            tone={summary.ramTone}
            tooltip={
              <>
                <span className="text-foreground">
                  {summary.ramPercent !== null
                    ? gt`RAM: ${{ percent: summary.ramPercent }}%`
                    : gt`RAM: Unavailable`}
                </span>
                {summary.totalMemoryBytes > 0 ? (
                  <>
                    <span className="text-foreground/90">
                      {gt`${{ used: formatBytes(summary.usedMemoryBytes) }} used of ${{ total: formatBytes(summary.totalMemoryBytes) }}`}
                    </span>
                    <span>
                      {gt`${{ available: formatBytes(summary.availableMemoryBytes) }} available`}
                    </span>
                  </>
                ) : null}
                {pressure?.memory === "severe" ? (
                  <span className="text-error-foreground">{gt`Severe memory pressure`}</span>
                ) : pressure?.memory === "elevated" ? (
                  <span className="text-warning-foreground">{gt`Elevated memory pressure`}</span>
                ) : (
                  <span>{gt`Memory pressure: normal`}</span>
                )}
              </>
            }
          />
        </div>
      </section>
    </div>
  );
}

function SystemLoadRow({
  icon,
  label,
  detail,
  percent,
  tone,
  tooltip,
}: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly detail: string | null;
  readonly percent: number | null;
  readonly tone: SystemLoadTone;
  readonly tooltip: ReactNode;
}) {
  const gt = useGT();
  const valueLabel = percent === null ? gt`Unavailable` : `${percent}%`;
  const ariaLabel = detail
    ? gt`${{ label }}: ${{ value: valueLabel }}, ${{ detail }}`
    : gt`${{ label }}: ${{ value: valueLabel }}`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <div
            role="img"
            tabIndex={0}
            aria-label={ariaLabel}
            className="group flex cursor-default flex-col gap-1.5 rounded-lg px-2.5 py-1.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:data-popup-open:bg-white/[0.08]"
          />
        }
      >
        <div className="flex min-w-0 items-center justify-between gap-2 leading-tight">
          <span className="flex min-w-0 items-baseline gap-1.5">
            <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground group-hover:text-foreground">
              {icon}
              <span>{label}</span>
            </span>
            {detail ? (
              <span className="truncate text-3xs text-muted-foreground/85 tabular-nums">
                {detail}
              </span>
            ) : null}
          </span>
          <span
            className={cn(
              "shrink-0 text-end text-2xs font-medium whitespace-nowrap tabular-nums",
              percent === null
                ? "text-muted-foreground"
                : tone === "error"
                  ? "text-error"
                  : tone === "warning"
                    ? "text-warning"
                    : "text-foreground/90",
            )}
          >
            {percent === null ? "--" : `${percent}%`}
          </span>
        </div>
        <span className="relative h-[3px] w-full rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
          {percent !== null && percent > 0 ? (
            <span
              className={cn(
                "absolute inset-y-0 left-0 rounded-full forced-colors:bg-[Highlight]",
                tone === "error"
                  ? "bg-error"
                  : tone === "warning"
                    ? "bg-warning"
                    : "bg-foreground/80",
              )}
              style={{ width: `max(${percent}%, 6px)` }}
            />
          ) : null}
        </span>
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">{tooltip}</div>
      </TooltipPopup>
    </Tooltip>
  );
}
