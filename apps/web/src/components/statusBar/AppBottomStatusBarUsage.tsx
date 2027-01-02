import { useAtomValue } from "@effect/atom-react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ExternalCreditServiceId,
  ExternalCreditsSnapshot,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { type LimitPace, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { msg, part, plural, useGT, useMessages } from "gt-react";
import { TrendingUpIcon } from "lucide-react";
import { useRef, useState, useSyncExternalStore } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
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
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import {
  formatComputeUnits,
  formatWholeCount,
  resolveExternalCreditRows,
  resolveWeeklyLimitEntries,
  type ExternalCreditRow,
  type LimitWindowReading,
  type WeeklyLimitEntry,
} from "../chat/ThreadDetailsWeeklyLimitsCard.logic";
import { RefreshIcon } from "../ui/refresh-icon";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";

const DAY_MS = 24 * 60 * 60 * 1000;

const EMPTY_USAGE_LIMIT_SOURCES: UsageLimitSourceSnapshots = [];

const IDLE_EXTERNAL_CREDITS_ATOM = Atom.make(
  AsyncResult.initial<ExternalCreditsSnapshot, never>(),
).pipe(Atom.withLabel("status-bar:external-credits:idle"));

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

function toneTextClass(tone: "error" | "warning" | null): string {
  if (tone === "error") return "text-destructive";
  if (tone === "warning") return "text-warning-foreground";
  return "text-sidebar-foreground";
}

function formatInlineResetLabel(
  resetsAt: string | undefined,
  fallbackLabel: string | null,
  now: number,
  gt: ReturnType<typeof useGT>,
  m: ReturnType<typeof useMessages>,
): string | null {
  const resetAt = resetsAt ? Date.parse(resetsAt) : Number.NaN;
  if (!resetsAt || !Number.isFinite(resetAt)) {
    return fallbackLabel;
  }
  if (resetAt <= now) {
    return gt`now`;
  }
  return formatDuration(resetAt - now, m);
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

const RING_RADIUS = 5.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function CircularUsageRing({
  percent,
  tone,
}: {
  readonly percent: number;
  readonly tone: "error" | "warning" | null;
}) {
  const clamped = Math.min(100, Math.max(0, percent));
  const offset = RING_CIRCUMFERENCE * (1 - clamped / 100);
  const strokeClass =
    tone === "error" ? "text-destructive" : tone === "warning" ? "text-warning" : "text-foreground";

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      className={cn("size-3.5 shrink-0 -rotate-90", strokeClass)}
    >
      <circle
        cx="8"
        cy="8"
        r={RING_RADIUS}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        className="opacity-20"
      />
      {clamped > 0 ? (
        <circle
          cx="8"
          cy="8"
          r={RING_RADIUS}
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeDasharray={RING_CIRCUMFERENCE}
          strokeDashoffset={offset}
        />
      ) : null}
    </svg>
  );
}

function ProgressBarWithTick({
  percent,
  tick,
  tone,
}: {
  readonly percent: number;
  readonly tick: number | null;
  readonly tone: "error" | "warning" | null;
}) {
  return (
    <span className="relative h-1 w-full rounded-full bg-muted-foreground/30 dark:bg-muted-foreground/20 forced-colors:outline">
      {percent > 0 ? (
        <span
          className={cn(
            "absolute inset-y-0 left-0 rounded-full forced-colors:bg-[Highlight]",
            tone === "error"
              ? "bg-destructive"
              : tone === "warning"
                ? "bg-warning"
                : "bg-foreground",
          )}
          style={{ width: `max(${percent}%, 4px)` }}
        />
      ) : null}
      {tick !== null ? (
        <span
          aria-hidden
          className="absolute -top-0.5 h-2 w-px -translate-x-1/2 bg-foreground/80"
          style={{ left: `clamp(0.5px, ${tick}%, calc(100% - 0.5px))` }}
        />
      ) : null}
    </span>
  );
}

export function AppBottomStatusBarUsage({
  environmentId,
  cwd,
}: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
}) {
  if (environmentId === null) return null;
  return <ConnectedStatusBarUsage key={environmentId} environmentId={environmentId} cwd={cwd} />;
}

function ConnectedStatusBarUsage({
  environmentId,
  cwd,
}: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const view = useOwnerWindow();
  const inView = useSyncExternalStore(
    (listener) => subscribePageInView(listener, view),
    () => isPageInView(view),
    () => true,
  );
  const providers =
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS;
  const scopedProviders = resolveProvidersForCwd(providers, cwd);
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const sources = serverConfig?.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES;
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const externalCreditsResult = useAtomValue(
    inView
      ? serverEnvironment.externalCredits({ environmentId, input: {} })
      : IDLE_EXTERNAL_CREDITS_ATOM,
  );
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshExternalCredits = useAtomCommand(serverEnvironment.refreshExternalCredits, {
    reportFailure: false,
  });
  const [manualRefresh, setManualRefresh] = useState<{
    readonly environmentId: EnvironmentId;
    readonly snapshot: ExternalCreditsSnapshot;
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshingRef = useRef(false);

  const querySnapshot =
    externalCreditsResult._tag === "Success" ? externalCreditsResult.value : null;
  const manualSnapshot =
    manualRefresh?.environmentId === environmentId ? manualRefresh.snapshot : null;
  const effectiveExternalCredits =
    manualSnapshot !== null &&
    (querySnapshot === null ||
      Date.parse(manualSnapshot.checkedAt) >= Date.parse(querySnapshot.checkedAt))
      ? manualSnapshot
      : querySnapshot;

  const entries = resolveWeeklyLimitEntries({
    providers: scopedProviders,
    sources,
    now,
    showUsed,
    messages,
  });
  const creditRows = resolveExternalCreditRows({
    snapshot: effectiveExternalCredits,
    now,
    showUsed,
    messages,
  });

  const handleRefresh = async () => {
    if (refreshingRef.current) return;
    refreshingRef.current = true;
    setIsRefreshing(true);
    const [, creditsSettled] = await Promise.allSettled([
      refreshUsageLimits(
        environmentId,
        () =>
          refreshProviders({
            environmentId,
            input: { limitsOnly: true, fresh: true },
          }),
        false,
      ),
      refreshExternalCredits({
        environmentId,
        input: { force: true },
      }),
    ]);
    if (creditsSettled.status === "fulfilled" && creditsSettled.value._tag === "Success") {
      setManualRefresh({ environmentId, snapshot: creditsSettled.value.value });
    }
    refreshingRef.current = false;
    setIsRefreshing(false);
  };

  return (
    <div className="flex min-w-0 items-center gap-1" data-status-bar-usage>
      {creditRows.length > 0 ? (
        <div
          className="hidden shrink-0 items-center gap-1 lg:inline-flex"
          data-status-bar-external-credits
        >
          {creditRows.map((row) => (
            <ExternalCreditStatusSegment
              key={row.key}
              row={row}
              now={now}
              showUsed={showUsed}
              timestampFormat={timestampFormat}
            />
          ))}
          <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border/60" />
        </div>
      ) : null}

      <div
        className="flex min-w-0 items-center gap-1.5 overflow-x-auto overflow-y-hidden"
        data-status-bar-provider-limits
      >
        {entries.map((entry) => (
          <ProviderLimitStatusSegment
            key={entry.key}
            entry={entry}
            now={now}
            showUsed={showUsed}
            timestampFormat={timestampFormat}
          />
        ))}
      </div>

      <span aria-hidden className="mx-0.5 h-3.5 w-px shrink-0 bg-border/60" />

      <div className="flex shrink-0 items-center gap-0.5">
        <SharedTooltipTrigger
          side="top"
          label={
            showUsed
              ? gt`Showing used percentage. Click to show remaining.`
              : gt`Showing remaining percentage. Click to show used.`
          }
          render={
            <button
              type="button"
              onClick={() => void updateClientSettings({ usageLimitsShowUsed: !showUsed })}
              aria-pressed={showUsed}
              aria-label={
                showUsed ? gt`Show remaining usage percentage` : gt`Show used usage percentage`
              }
              className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-md px-1.5 font-mono text-2xs font-medium text-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-foreground active:bg-sidebar-row-active focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            />
          }
        >
          {showUsed
            ? gt({ context: "consumed usage" })`Used`
            : gt({ context: "remaining usage" })`Left`}
        </SharedTooltipTrigger>

        <SharedTooltipTrigger
          side="top"
          label={
            isRefreshing
              ? gt`Refreshing usage limits and credits…`
              : gt`Refresh usage limits and credits`
          }
          render={
            <button
              type="button"
              disabled={isRefreshing}
              aria-busy={isRefreshing}
              aria-label={
                isRefreshing
                  ? gt`Refreshing usage limits and credits…`
                  : gt`Refresh usage limits and credits`
              }
              onClick={() => void handleRefresh()}
              className="inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-sidebar-row-hover hover:text-foreground active:bg-sidebar-row-active focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
            />
          }
        >
          <RefreshIcon size="xs" refreshing={isRefreshing} />
        </SharedTooltipTrigger>
      </div>
    </div>
  );
}

function ExternalCreditStatusSegment({
  row,
  now,
  showUsed,
  timestampFormat,
}: {
  readonly row: ExternalCreditRow;
  readonly now: number;
  readonly showUsed: boolean;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const messages = useMessages();
  const view = useOwnerWindow();

  const tick = row.timeLeft !== null ? usageLimitDisplayPercent(row.timeLeft, showUsed) : null;
  const reset = formatWindowReset({ resetsAt: row.resetsAt }, now, timestampFormat, gt, messages);
  const checkedTime = formatDayAwareTimestamp(
    row.checkedAt,
    timestampFormat,
    now,
    undefined,
    messages,
  );
  const unavailableStatus = row.statusText ?? gt`Unavailable`;

  const compactLabel =
    row.service === "colab"
      ? gt({ context: "external credit service short label" })`Colab`
      : gt({ context: "external credit service short label" })`Flow`;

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
      ? `${messages(PACE_LABEL[row.pace])} · ${gt`${{ timeLeft: row.timeLeft }}% of the window left`}`
      : row.pace
        ? messages(PACE_LABEL[row.pace])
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

  const inlineReset = formatInlineResetLabel(row.resetsAt, null, now, gt, messages);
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
            className="group inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 font-mono text-2xs tabular-nums transition-colors hover:bg-sidebar-row-hover active:bg-sidebar-row-active focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-sidebar-row-hover"
          />
        }
      >
        <ExternalCreditIcon service={row.service} className="size-3.5 shrink-0" />
        <span className="whitespace-nowrap text-muted-foreground group-hover:text-foreground">
          {compactLabel}
        </span>
        {!row.available ? (
          <span className="text-muted-foreground">--</span>
        ) : row.service !== "colab" && row.displayedPercent !== null ? (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            <CircularUsageRing percent={row.displayedPercent} tone={row.tone} />
            {inlineReset ? <span className="text-muted-foreground">{inlineReset}</span> : null}
            <span className={cn("font-medium", toneTextClass(row.tone))}>
              {row.displayedPercent}%
            </span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 whitespace-nowrap">
            {row.active ? (
              <span className="size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
            ) : null}
            <span className={cn("font-medium", toneTextClass(row.tone))}>{row.valueText}</span>
          </span>
        )}
        {row.stale && row.available ? (
          <span className="size-1 shrink-0 rounded-full bg-muted-foreground/50" aria-hidden />
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="top" sideOffset={8}>
        <div className="flex min-w-48 flex-col gap-1 text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">
            {row.planLabel ? `${row.tooltipLabel} · ${row.planLabel}` : row.tooltipLabel}
          </span>
          {row.available ? (
            <div className="flex flex-col gap-1">
              {primarySummary ? <span className="text-foreground/90">{primarySummary}</span> : null}
              {row.displayedPercent !== null && (row.service !== "colab" || row.total !== null) ? (
                <ProgressBarWithTick percent={row.displayedPercent} tick={tick} tone={row.tone} />
              ) : null}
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

function ProviderLimitStatusSegment({
  entry,
  now,
  showUsed,
  timestampFormat,
}: {
  readonly entry: WeeklyLimitEntry;
  readonly now: number;
  readonly showUsed: boolean;
  readonly timestampFormat: TimestampFormat;
}) {
  const gt = useGT();
  const messages = useMessages();
  const hasWindows = entry.windows.length > 0;

  const windowDetails = entry.windows.map((reading) => {
    const tick =
      reading.timeLeft !== null ? usageLimitDisplayPercent(reading.timeLeft, showUsed) : null;
    const reset = formatWindowReset(reading, now, timestampFormat, gt, messages);
    const inlineLabel =
      formatInlineResetLabel(reading.resetsAt, reading.shortLabel, now, gt, messages) ??
      reading.shortLabel;
    const summary = showUsed
      ? gt`${{ window: reading.shortLabel }}: ${{ used: reading.displayed }}% used`
      : gt`${{ window: reading.shortLabel }}: ${{ left: reading.left }}% left`;
    const timing = [
      reading.pace && reading.timeLeft !== null
        ? `${messages(PACE_LABEL[reading.pace])} · ${gt`${{ timeLeft: reading.timeLeft }}% of the window left`}`
        : reading.pace
          ? messages(PACE_LABEL[reading.pace])
          : null,
      reset.full,
    ].filter((detail): detail is string => detail !== null);
    return { reading, tick, inlineLabel, summary, timing };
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
            className="group inline-flex h-6 shrink-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 font-mono text-2xs tabular-nums transition-colors hover:bg-sidebar-row-hover active:bg-sidebar-row-active focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring data-popup-open:bg-sidebar-row-hover"
          />
        }
      >
        <ProviderInstanceIcon
          driverKind={entry.driver}
          displayName={entry.label}
          size="compact"
          iconClassName="size-3.5"
        />
        <span className="shrink-0 whitespace-nowrap text-muted-foreground group-hover:text-foreground">
          {entry.label}
        </span>
        {hasWindows ? (
          <span className="inline-flex shrink-0 items-center gap-2">
            {windowDetails.map(({ reading, inlineLabel }) => (
              <span
                key={reading.key}
                className="inline-flex items-center gap-1 whitespace-nowrap tabular-nums"
              >
                <CircularUsageRing percent={reading.displayed} tone={reading.tone} />
                <span className="text-muted-foreground">{inlineLabel}</span>
                <span className={cn("font-medium", toneTextClass(reading.tone))}>
                  {reading.displayed}%
                </span>
              </span>
            ))}
          </span>
        ) : (
          <span className="shrink-0 text-muted-foreground">--</span>
        )}
      </TooltipTrigger>
      <TooltipPopup side="top" sideOffset={8}>
        <div className="flex min-w-44 flex-col gap-1.5 text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{entry.tooltipLabel}</span>
          {hasWindows ? (
            windowDetails.map(({ reading, tick, summary, timing }) => (
              <div key={reading.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-foreground/90">{summary}</span>
                  {reading.ahead ? (
                    <TrendingUpIcon
                      className="size-3 shrink-0 text-warning-foreground"
                      aria-hidden
                    />
                  ) : null}
                </div>
                <ProgressBarWithTick percent={reading.displayed} tick={tick} tone={reading.tone} />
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
