import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ExternalCreditServiceId,
  ExternalCreditsSnapshot,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { type LimitPace, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { TrendingUpIcon } from "lucide-react";
import { use, useId, useState, useSyncExternalStore } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { isPageInView, subscribePageInView } from "../../lib/documentActivity";
import { useOwnerWindow } from "../../lib/ownerWindow";
import { cn } from "../../lib/utils";
import { readLocalApi } from "../../localApi";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  formatDayAwareTimestamp,
  formatShortTimestamp,
  formatUpcomingTimestamp,
} from "../../timestampFormat";
import { Button } from "../ui/button";
import { RefreshIcon } from "../ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { HiddenThreadContext } from "./backgroundThread";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  formatComputeUnits,
  formatWholeCount,
  resolveExternalCreditRows,
  resolveWeeklyLimitEntries,
  type ExternalCreditRow,
  type LimitWindowReading,
  type WeeklyLimitEntry,
} from "./ThreadDetailsWeeklyLimitsCard.logic";

const DAY_MS = 24 * 60 * 60 * 1000;

const IDLE_EXTERNAL_CREDITS_ATOM = Atom.make(
  AsyncResult.initial<ExternalCreditsSnapshot, never>(),
).pipe(Atom.withLabel("thread-details:external-credits:idle"));

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
}

function openExternalUrl(url: string, view: Window) {
  const api = readLocalApi();
  if (api) {
    void api.shell.openExternal(url).catch(() => {
      view.open(url, "_blank", "noopener,noreferrer");
    });
    return;
  }
  view.open(url, "_blank", "noopener,noreferrer");
}

function ColabIcon({ className }: { readonly className?: string | undefined }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={className}>
      <path
        d="M5.4 15A4.25 4.25 0 0 1 11.4 9"
        stroke="var(--color-warning-foreground)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M11.4 9A4.25 4.25 0 0 1 5.4 15"
        stroke="var(--color-warning)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M19.4 9A4.25 4.25 0 0 0 12.15 12"
        stroke="var(--color-warning-foreground)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <path
        d="M12.15 12A4.25 4.25 0 0 0 19.4 15"
        stroke="var(--color-warning)"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function GoogleFlowIcon({ className }: { readonly className?: string | undefined }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={className}>
      <path
        d="M3 15.5C6.5 11.5 10.5 19.5 15 15.5C17 13.7 18.8 13 21 13.5"
        stroke="var(--color-info)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M3 10.5C6.5 6.5 10.5 14.5 15 10.5"
        stroke="var(--color-primary)"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M18.5 3.2L19.4 5.6L21.8 6.5L19.4 7.4L18.5 9.8L17.6 7.4L15.2 6.5L17.6 5.6Z"
        fill="var(--color-info)"
      />
    </svg>
  );
}

function ExternalCreditIcon({
  service,
  className,
}: {
  readonly service: ExternalCreditServiceId;
  readonly className?: string | undefined;
}) {
  return service === "colab" ? (
    <ColabIcon className={className} />
  ) : (
    <GoogleFlowIcon className={className} />
  );
}

export function ThreadDetailsWeeklyLimitsCard({
  environmentId,
  cwd,
  sources,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
  readonly sources: UsageLimitSourceSnapshots;
}) {
  const gt = useGT();
  const m = useMessages();
  const headingId = useId();
  const hiddenThread = use(HiddenThreadContext);
  const view = useOwnerWindow();
  const inView = useSyncExternalStore(
    (listener) => subscribePageInView(listener, view),
    () => isPageInView(view),
  );
  const pollingActive = !hiddenThread && inView;
  const externalCreditsResult = useAtomValue(
    pollingActive
      ? serverEnvironment.externalCredits({ environmentId, input: {} })
      : IDLE_EXTERNAL_CREDITS_ATOM,
  );
  const refreshExternalCredits = useAtomCommand(serverEnvironment.refreshExternalCredits, {
    reportFailure: false,
  });
  const [manualRefresh, setManualRefresh] = useState<{
    readonly environmentId: EnvironmentId;
    readonly snapshot: ExternalCreditsSnapshot;
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const entries = resolveWeeklyLimitEntries({ providers, sources, now, showUsed, messages: m });

  const querySnapshot =
    externalCreditsResult._tag === "Success" ? externalCreditsResult.value : null;
  const manualSnapshot =
    manualRefresh?.environmentId === environmentId ? manualRefresh.snapshot : null;
  const externalSnapshot =
    manualSnapshot !== null &&
    (querySnapshot === null ||
      Date.parse(manualSnapshot.checkedAt) >= Date.parse(querySnapshot.checkedAt))
      ? manualSnapshot
      : querySnapshot;
  const externalRows = resolveExternalCreditRows({
    snapshot: externalSnapshot,
    now,
    showUsed,
    messages: m,
  });

  const handleRefreshCredits = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    const result = await refreshExternalCredits({
      environmentId,
      input: { force: true },
    });
    if (result._tag === "Success") {
      setManualRefresh({ environmentId, snapshot: result.value });
    }
    setIsRefreshing(false);
  };

  return (
    <div
      className="dropdown-glass isolate contain-paint overflow-hidden rounded-2xl"
      data-thread-details-card
      data-thread-weekly-limits-card
    >
      <section aria-labelledby={headingId} className="px-2 pt-2 pb-2.5">
        <div className="mb-1 flex min-h-7 min-w-0 items-center justify-between gap-2 px-2.5">
          <h3
            id={headingId}
            className="min-w-0 truncate text-2xs font-medium text-muted-foreground select-none"
          >
            {gt`Usage limits`}
          </h3>
          <div className="flex shrink-0 items-center gap-1.5">
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    size="icon-tiny"
                    variant="ghost-muted"
                    disabled={isRefreshing}
                    aria-label={isRefreshing ? gt`Refreshing credits…` : gt`Refresh credits`}
                    onClick={() => void handleRefreshCredits()}
                  />
                }
              >
                <RefreshIcon size="xs" refreshing={isRefreshing} />
              </TooltipTrigger>
              <TooltipPopup side="left" sideOffset={8}>
                {isRefreshing ? gt`Refreshing credits…` : gt`Refresh Colab & Flow credits`}
              </TooltipPopup>
            </Tooltip>
            <Link
              to="/usage"
              onClick={openUsageLimits}
              className="shrink-0 text-2xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              {showUsed
                ? gt({ context: "consumed usage" })`Used`
                : gt({ context: "remaining usage" })`Left`}
            </Link>
          </div>
        </div>
        <div className="flex flex-col gap-0.5 text-xs">
          {entries.map((entry) => (
            <WeeklyLimitRow key={entry.key} entry={entry} now={now} showUsed={showUsed} />
          ))}
          {externalRows.length > 0 ? (
            <>
              <div className="my-1 border-t border-border/40" role="separator" />
              {externalRows.map((row) => (
                <ExternalCreditRowItem key={row.key} row={row} now={now} showUsed={showUsed} />
              ))}
            </>
          ) : null}
        </div>
      </section>
    </div>
  );
}

function formatWindowReset(
  reading: Pick<LimitWindowReading, "resetsAt"> & {
    readonly accounts?: number;
    readonly restoresPercent?: number | null;
  },
  now: number,
  timestampFormat: TimestampFormat,
  gt: ReturnType<typeof useGT>,
  m: ReturnType<typeof useMessages>,
): { readonly compact: string | null; readonly full: string | null } {
  const resetAt = reading.resetsAt ? Date.parse(reading.resetsAt) : Number.NaN;
  if (!reading.resetsAt || !Number.isFinite(resetAt)) {
    return { compact: null, full: null };
  }
  if (resetAt <= now) {
    return { compact: gt`↻ now`, full: gt`Resets now` };
  }
  const remainingMs = resetAt - now;
  const duration = formatDuration(remainingMs, m);
  const fullTime = formatUpcomingTimestamp(reading.resetsAt, timestampFormat, now, undefined, m);
  const compactTime =
    remainingMs < DAY_MS ? formatShortTimestamp(reading.resetsAt, timestampFormat) : fullTime;

  if ((reading.accounts ?? 1) > 1 && reading.restoresPercent != null) {
    return {
      compact: gt`+${{ percent: reading.restoresPercent }}% in ${{ duration }} · ${{ time: compactTime }}`,
      full: gt`+${{ percent: reading.restoresPercent }}% in ${{ duration }} · ${{ time: fullTime }}`,
    };
  }
  return {
    compact: gt`↻ ${{ duration }} · ${{ time: compactTime }}`,
    full: gt`Resets in ${{ duration }} · ${{ time: fullTime }}`,
  };
}

function WeeklyLimitRow({
  entry,
  now,
  showUsed,
}: {
  readonly entry: WeeklyLimitEntry;
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const hasWindows = entry.windows.length > 0;

  const windowDetails = entry.windows.map((reading) => {
    const tick =
      reading.timeLeft !== null ? usageLimitDisplayPercent(reading.timeLeft, showUsed) : null;
    const reset = formatWindowReset(reading, now, timestampFormat, gt, m);
    const summary = showUsed
      ? gt`${{ window: reading.shortLabel }}: ${{ used: reading.displayed }}% used`
      : gt`${{ window: reading.shortLabel }}: ${{ left: reading.left }}% left`;
    const timing = [
      reading.pace && reading.timeLeft !== null
        ? `${m(PACE_LABEL[reading.pace])} · ${gt`${{ timeLeft: reading.timeLeft }}% of the window left`}`
        : null,
      reset.full,
    ].filter((detail): detail is string => detail !== null);
    return { reading, tick, reset, summary, timing };
  });

  const unavailableStatus = entry.statusText ?? gt`Unavailable`;
  const ariaLabel = hasWindows
    ? [
        entry.tooltipLabel,
        ...windowDetails.flatMap(({ summary, timing }) => [summary, ...timing]),
      ].join(". ")
    : `${entry.tooltipLabel}: ${unavailableStatus}`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            aria-label={ariaLabel}
            className="group flex cursor-pointer flex-col gap-1.5 rounded-lg px-2.5 py-1.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] dark:data-popup-open:bg-white/[0.08]"
          />
        }
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground group-hover:text-foreground">
            <ProviderInstanceIcon
              driverKind={entry.driver}
              displayName={entry.label}
              iconClassName="size-3.5 shrink-0"
            />
            <span className="truncate">{entry.label}</span>
          </span>
          {!hasWindows ? (
            <span className="shrink-0 text-end font-medium text-muted-foreground whitespace-nowrap tabular-nums">
              --
            </span>
          ) : null}
        </div>
        {hasWindows ? (
          <div className="flex flex-col gap-1.5">
            {windowDetails.map(({ reading, tick, reset }) => (
              <div key={reading.key} className="flex flex-col gap-1">
                <div className="flex min-w-0 items-baseline justify-between gap-2 leading-tight tabular-nums">
                  <span className="flex min-w-0 items-baseline gap-1.5 text-3xs text-muted-foreground/85">
                    <span className="min-w-4 shrink-0 font-medium text-muted-foreground">
                      {reading.shortLabel}
                    </span>
                    {reset.compact ? <span className="truncate">{reset.compact}</span> : null}
                  </span>
                  <span
                    className={cn(
                      "inline-flex shrink-0 items-center justify-end gap-0.5 text-end text-2xs font-medium whitespace-nowrap tabular-nums",
                      reading.tone === "error"
                        ? "text-error"
                        : reading.tone === "warning"
                          ? "text-warning"
                          : "text-foreground/90",
                    )}
                  >
                    {reading.ahead ? <TrendingUpIcon className="size-2.5" aria-hidden /> : null}
                    {reading.displayed}%
                  </span>
                </div>
                <span className="relative h-[3px] w-full rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
                  {reading.displayed > 0 ? (
                    <span
                      className={cn(
                        "absolute inset-y-0 left-0 rounded-full forced-colors:bg-[Highlight]",
                        reading.tone === "error"
                          ? "bg-error"
                          : reading.tone === "warning"
                            ? "bg-warning"
                            : "bg-foreground/80",
                      )}
                      style={{ width: `max(${reading.displayed}%, 6px)` }}
                    />
                  ) : null}
                  {tick !== null ? (
                    <span
                      aria-hidden
                      className="absolute -top-[3px] h-[9px] w-px -translate-x-1/2 bg-foreground/75"
                      style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
                    />
                  ) : null}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <span className="truncate text-3xs leading-tight text-muted-foreground/85 tabular-nums">
            {unavailableStatus}
          </span>
        )}
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-1 text-muted-foreground">
          <span className="text-foreground">{entry.tooltipLabel}</span>
          {hasWindows ? (
            windowDetails.map(({ reading, summary, timing }) => (
              <div key={reading.key} className="flex flex-col gap-0.5">
                <span className="text-foreground/90">{summary}</span>
                {timing.map((detail) => (
                  <span key={detail}>{detail}</span>
                ))}
              </div>
            ))
          ) : (
            <span>{unavailableStatus}</span>
          )}
          <span>{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}

function ExternalCreditRowItem({
  row,
  now,
  showUsed,
}: {
  readonly row: ExternalCreditRow;
  readonly now: number;
  readonly showUsed: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const view = useOwnerWindow();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);

  const tick = row.timeLeft !== null ? usageLimitDisplayPercent(row.timeLeft, showUsed) : null;
  const reset = formatWindowReset({ resetsAt: row.resetsAt }, now, timestampFormat, gt, m);
  const checkedTime = formatDayAwareTimestamp(row.checkedAt, timestampFormat, now, undefined, m);
  const unavailableStatus = row.statusText ?? gt`Unavailable`;

  const subParts = [row.subText, reset.compact].filter((part): part is string => part !== null);
  const compactDetail = subParts.length > 0 ? subParts.join(" · ") : null;

  let primarySummary: string | null = null;
  if (row.available && row.remaining !== null) {
    if (row.service === "colab") {
      primarySummary = gt`${{ value: formatComputeUnits(row.remaining) }} remaining`;
    } else if (row.total !== null && row.leftPercent !== null) {
      primarySummary = showUsed
        ? gt`${{ used: formatWholeCount(row.used ?? 0) }} / ${{ total: formatWholeCount(row.total) }} ${{ unit: row.unit }} used (${{ percent: row.displayedPercent ?? 0 }}%)`
        : gt`${{ left: formatWholeCount(row.remaining) }} / ${{ total: formatWholeCount(row.total) }} ${{ unit: row.unit }} left (${{ percent: row.leftPercent }}%)`;
    } else {
      primarySummary = gt`${{ value: formatWholeCount(row.remaining) }} ${{ unit: row.unit }} remaining`;
    }
  }

  const breakdownParts = [
    row.subscriptionRemaining !== null
      ? gt`Plan: ${{ value: formatWholeCount(row.subscriptionRemaining) }}`
      : null,
    row.topUpRemaining !== null
      ? gt`Top-up: ${{ value: formatWholeCount(row.topUpRemaining) }}`
      : null,
  ].filter((detail): detail is string => detail !== null);

  let colabActivityDetail: string | null = null;
  if (row.service === "colab" && row.available) {
    if (row.active) {
      const rate = (row.burnRateHourly ?? 0).toFixed(1);
      const count = row.activeAssignments ?? 0;
      colabActivityDetail =
        count > 0
          ? gt`Burn rate: ${{ rate }} CU/hr · ${plural(
              { count },
              {
                one: part`${{ count }} active VM`,
                other: part`${{ count }} active VMs`,
              },
            )}`
          : gt`Burn rate: ${{ rate }} CU/hr`;
    } else if (row.burnRateHourly !== null || row.activeAssignments !== undefined) {
      colabActivityDetail = gt`Burn rate: 0.0 CU/hr · Idle`;
    }
  }

  const tooltipDetails = [
    breakdownParts.length > 0 ? breakdownParts.join(" · ") : null,
    colabActivityDetail,
    row.eligibleGpus.length > 0 ? gt`GPUs: ${{ gpus: row.eligibleGpus.join(", ") }}` : null,
    row.pace && row.timeLeft !== null
      ? `${m(PACE_LABEL[row.pace])} · ${gt`${{ timeLeft: row.timeLeft }}% of the window left`}`
      : null,
    reset.full,
    row.sourceNote ?? null,
    row.stale
      ? checkedTime
        ? gt`Cached · checked ${{ time: checkedTime }}`
        : gt`Cached`
      : checkedTime
        ? gt`Checked ${{ time: checkedTime }}`
        : null,
  ].filter((detail): detail is string => detail !== null);

  const openActionLabel = row.service === "colab" ? gt`Open Colab` : gt`Open Google Flow`;
  const ariaLabel = row.available
    ? [row.tooltipLabel, primarySummary, ...tooltipDetails]
        .filter((detail): detail is string => detail !== null)
        .join(". ")
    : `${row.tooltipLabel}: ${unavailableStatus}`;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={() => openExternalUrl(row.manageUrl, view)}
            aria-label={ariaLabel}
            className="group flex w-full cursor-pointer flex-col gap-1.5 rounded-lg px-2.5 py-1.5 text-left outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] dark:data-popup-open:bg-white/[0.08]"
          />
        }
      >
        <div className="flex min-w-0 items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground group-hover:text-foreground">
            <ExternalCreditIcon service={row.service} className="size-3.5 shrink-0" />
            <span className="truncate">{row.label}</span>
            {row.stale && row.available ? (
              <span className="size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
            ) : null}
          </span>
          {!row.available ? (
            <span className="shrink-0 text-end font-medium text-muted-foreground whitespace-nowrap tabular-nums">
              --
            </span>
          ) : null}
        </div>
        {row.available ? (
          <div className="flex flex-col gap-1">
            <div className="flex min-w-0 items-baseline justify-between gap-2 leading-tight tabular-nums">
              <span className="flex min-w-0 items-baseline gap-1.5 text-3xs text-muted-foreground/85">
                {row.shortLabel ? (
                  <span className="min-w-4 shrink-0 font-medium text-muted-foreground">
                    {row.shortLabel}
                  </span>
                ) : null}
                {row.active ? (
                  <span
                    className="size-1.5 shrink-0 self-center rounded-full bg-success"
                    aria-hidden
                  />
                ) : null}
                {compactDetail ? <span className="truncate">{compactDetail}</span> : null}
              </span>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center justify-end gap-0.5 text-end text-2xs font-medium whitespace-nowrap tabular-nums",
                  row.tone === "error"
                    ? "text-error"
                    : row.tone === "warning"
                      ? "text-warning"
                      : "text-foreground/90",
                )}
              >
                {row.ahead ? <TrendingUpIcon className="size-2.5" aria-hidden /> : null}
                {row.valueText}
              </span>
            </div>
            {row.displayedPercent !== null ? (
              <span className="relative h-[3px] w-full rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
                {row.displayedPercent > 0 ? (
                  <span
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-full forced-colors:bg-[Highlight]",
                      row.tone === "error"
                        ? "bg-error"
                        : row.tone === "warning"
                          ? "bg-warning"
                          : "bg-foreground/80",
                    )}
                    style={{ width: `max(${row.displayedPercent}%, 6px)` }}
                  />
                ) : null}
                {tick !== null ? (
                  <span
                    aria-hidden
                    className="absolute -top-[3px] h-[9px] w-px -translate-x-1/2 bg-foreground/75"
                    style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
                  />
                ) : null}
              </span>
            ) : null}
          </div>
        ) : (
          <span className="truncate text-3xs leading-tight text-muted-foreground/85 tabular-nums">
            {unavailableStatus}
          </span>
        )}
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-1 text-muted-foreground tabular-nums">
          <span className="text-foreground">
            {row.planLabel ? `${row.tooltipLabel} · ${row.planLabel}` : row.tooltipLabel}
          </span>
          {row.available ? (
            <div className="flex flex-col gap-0.5">
              {primarySummary ? <span className="text-foreground/90">{primarySummary}</span> : null}
              {tooltipDetails.map((detail) => (
                <span key={detail}>{detail}</span>
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-0.5">
              <span>{unavailableStatus}</span>
              {tooltipDetails.map((detail) => (
                <span key={detail}>{detail}</span>
              ))}
            </div>
          )}
          <span>{openActionLabel}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
