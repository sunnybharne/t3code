import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { HostResourcesSnapshot } from "@t3tools/contracts/resourceTelemetry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, useGT, useMessages, type Msg } from "gt-react";
import { useState, useSyncExternalStore } from "react";

import { isPageInView, subscribePageInView } from "../../lib/documentActivity";
import { formatBytes } from "../../lib/formatBytes";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { environmentHostPressureAtom, environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import {
  resolveSystemLoadSummary,
  type SystemLoadStatus,
  type SystemLoadTone,
} from "../chat/ThreadDetailsSystemLoadCard.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const IDLE_SYSTEM_LOAD_ATOM = Atom.make(AsyncResult.initial<HostResourcesSnapshot, never>()).pipe(
  Atom.withLabel("status-bar:system-load:idle"),
);

const STATUS_LABEL = {
  idle: msg({ context: "overall computer load status" })`Idle`,
  moderate: msg({ context: "overall computer load status" })`Moderate`,
  busy: msg({ context: "overall computer load status" })`Busy`,
  heavy: msg({ context: "overall computer load status" })`Heavy`,
} satisfies Record<SystemLoadStatus, string | Msg>;

function metricToneClass(percent: number | null, tone: SystemLoadTone): string {
  if (percent === null) return "text-muted-foreground";
  if (tone === "error") return "text-destructive";
  if (tone === "warning") return "text-warning-foreground";
  return "text-sidebar-foreground";
}

function statusToneClass(tone: SystemLoadTone): string {
  if (tone === "error") return "text-destructive";
  if (tone === "warning") return "text-warning-foreground";
  return "text-muted-foreground";
}

export function AppBottomStatusBarSystemLoad({
  environmentId,
}: {
  readonly environmentId: EnvironmentId | null;
}) {
  if (environmentId === null) return null;
  return <ConnectedSystemLoad key={environmentId} environmentId={environmentId} />;
}

function ConnectedSystemLoad({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const inView = useSyncExternalStore(
    (listener) => subscribePageInView(listener, view),
    () => isPageInView(view),
    () => true,
  );
  const result = useAtomValue(
    inView ? serverEnvironment.liveSystemLoad({ environmentId, input: {} }) : IDLE_SYSTEM_LOAD_ATOM,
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
  const statusText = m(STATUS_LABEL[summary.status]);
  const cpuLabel = gt({ context: "machine load row label" })`CPU`;
  const ramLabel = gt({ context: "machine load row label" })`RAM`;
  const gpuLabel = gt({ context: "machine load row label" })`GPU`;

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

  const ramBytesText =
    summary.totalMemoryBytes > 0
      ? `${formatBytes(summary.usedMemoryBytes)} / ${formatBytes(summary.totalMemoryBytes)}`
      : null;

  const gpuVramText =
    snapshot.gpuMemoryUsedBytes != null
      ? snapshot.gpuMemoryTotalBytes != null && snapshot.gpuMemoryTotalBytes > 0
        ? gt`VRAM: ${{ used: formatBytes(snapshot.gpuMemoryUsedBytes) }} / ${{ total: formatBytes(snapshot.gpuMemoryTotalBytes) }}`
        : gt`VRAM: ${{ used: formatBytes(snapshot.gpuMemoryUsedBytes) }}`
      : null;

  const showGpuTooltip =
    summary.gpuPercent !== null ||
    summary.gpuShortName !== null ||
    snapshot.gpuMemoryUsedBytes != null;

  const cpuReading = summary.cpuPercent === null ? "--" : `${summary.cpuPercent}%`;
  const ramReading = summary.ramPercent === null ? "--" : `${summary.ramPercent}%`;
  const gpuReading = summary.gpuPercent === null ? null : `${summary.gpuPercent}%`;

  const ariaLabel = gpuReading
    ? gt`System load: ${{ status: statusText }}. ${{ cpuLabel }} ${{ cpu: cpuReading }}, ${{ ramLabel }} ${{ ram: ramReading }}, ${{ gpuLabel }} ${{ gpu: gpuReading }}`
    : gt`System load: ${{ status: statusText }}. ${{ cpuLabel }} ${{ cpu: cpuReading }}, ${{ ramLabel }} ${{ ram: ramReading }}`;

  return (
    <div className="inline-flex shrink-0 items-center gap-1">
      <Tooltip>
        <TooltipTrigger
          render={
            <div
              role="img"
              tabIndex={0}
              aria-label={ariaLabel}
              data-status-bar-system-load
              className="inline-flex h-6 shrink-0 cursor-default items-center gap-2 rounded-md px-1.5 font-mono text-2xs tabular-nums transition-colors hover:bg-sidebar-row-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-sidebar-row-hover"
            />
          }
        >
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-muted-foreground">{cpuLabel}</span>
            <span
              className={cn("font-medium", metricToneClass(summary.cpuPercent, summary.cpuTone))}
            >
              {cpuReading}
            </span>
          </span>
          <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
            <span className="text-muted-foreground">{ramLabel}</span>
            <span
              className={cn("font-medium", metricToneClass(summary.ramPercent, summary.ramTone))}
            >
              {ramReading}
            </span>
          </span>
          {gpuReading !== null ? (
            <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
              <span className="text-muted-foreground">{gpuLabel}</span>
              <span
                className={cn("font-medium", metricToneClass(summary.gpuPercent, summary.gpuTone))}
              >
                {gpuReading}
              </span>
            </span>
          ) : null}
        </TooltipTrigger>
        <TooltipPopup side="top" align="end" sideOffset={8}>
          <div className="flex min-w-48 flex-col gap-1.5 text-muted-foreground tabular-nums">
            <div className="flex items-center justify-between gap-3">
              <span className="font-medium text-foreground">{gt`System load`}</span>
              <span className={cn("font-medium", statusToneClass(summary.tone))}>{statusText}</span>
            </div>

            <div className="flex flex-col gap-0.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-foreground">
                  {summary.cpuPercent !== null
                    ? gt`CPU: ${{ percent: summary.cpuPercent }}%`
                    : gt`CPU: Unavailable`}
                </span>
                {cpuCoresText ? <span>{cpuCoresText}</span> : null}
              </div>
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
            </div>

            <div className="flex flex-col gap-0.5 border-t border-border/60 pt-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-foreground">
                  {summary.ramPercent !== null
                    ? gt`RAM: ${{ percent: summary.ramPercent }}%`
                    : gt`RAM: Unavailable`}
                </span>
                {ramBytesText ? <span className="text-foreground/90">{ramBytesText}</span> : null}
              </div>
              {summary.totalMemoryBytes > 0 ? (
                <span>
                  {gt`${{ available: formatBytes(summary.availableMemoryBytes) }} available`}
                </span>
              ) : null}
              {pressure?.memory === "severe" ? (
                <span className="text-error-foreground">{gt`Severe memory pressure`}</span>
              ) : pressure?.memory === "elevated" ? (
                <span className="text-warning-foreground">{gt`Elevated memory pressure`}</span>
              ) : (
                <span>{gt`Memory pressure: normal`}</span>
              )}
            </div>

            {showGpuTooltip ? (
              <div className="flex flex-col gap-0.5 border-t border-border/60 pt-1.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-foreground">
                    {summary.gpuPercent !== null
                      ? gt`GPU: ${{ percent: summary.gpuPercent }}%`
                      : gt`GPU: Unavailable`}
                  </span>
                  {summary.gpuShortName ? (
                    <span className="truncate text-foreground/90">{summary.gpuShortName}</span>
                  ) : null}
                </div>
                {gpuVramText ? <span>{gpuVramText}</span> : null}
              </div>
            ) : null}
          </div>
        </TooltipPopup>
      </Tooltip>
      <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border/60" />
    </div>
  );
}
