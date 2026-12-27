import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { TimestampFormat } from "@t3tools/contracts/settings";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { type LimitPace, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { TrendingUpIcon } from "lucide-react";
import { useId } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { formatShortTimestamp, formatUpcomingTimestamp } from "../../timestampFormat";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  resolveWeeklyLimitEntries,
  type LimitWindowReading,
  type WeeklyLimitEntry,
} from "./ThreadDetailsWeeklyLimitsCard.logic";

const DAY_MS = 24 * 60 * 60 * 1000;

const PACE_LABEL: Record<LimitPace, string> = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
};

function openUsageLimits() {
  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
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
  const providers = resolveProvidersForCwd(
    useAtomValue(serverEnvironment.providersValueAtom(environmentId)) ?? EMPTY_SERVER_PROVIDERS,
    cwd,
  );
  const showUsed = useClientSettings((settings) => settings.usageLimitsShowUsed);
  const nowMinute = useNowMinute();
  const now = Date.parse(`${nowMinute}:00Z`);
  const entries = resolveWeeklyLimitEntries({ providers, sources, now, showUsed, messages: m });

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
        <div className="flex flex-col gap-0.5 text-xs">
          {entries.map((entry) => (
            <WeeklyLimitRow key={entry.key} entry={entry} now={now} showUsed={showUsed} />
          ))}
        </div>
      </section>
    </div>
  );
}

function formatWindowReset(
  reading: LimitWindowReading,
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

  if (reading.accounts > 1 && reading.restoresPercent !== null) {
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
  const headingId = useId();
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
