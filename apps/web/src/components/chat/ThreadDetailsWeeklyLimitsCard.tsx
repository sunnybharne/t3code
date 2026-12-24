import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { type LimitPace, usageLimitDisplayPercent } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { msg, useGT, useMessages } from "gt-react";
import { TrendingUpIcon } from "lucide-react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { EMPTY_SERVER_PROVIDERS, serverEnvironment } from "../../state/server";
import { formatUpcomingTimestamp } from "../../timestampFormat";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import {
  resolveWeeklyLimitEntries,
  type WeeklyLimitEntry,
} from "./ThreadDetailsWeeklyLimitsCard.logic";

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
      <section aria-labelledby="thread-details-weekly-limits-heading" className="px-2 pt-2 pb-2.5">
        <div className="mb-1 flex min-h-7 min-w-0 items-center justify-between gap-2 px-2.5">
          <h3
            id="thread-details-weekly-limits-heading"
            className="min-w-0 truncate text-2xs font-medium text-muted-foreground select-none"
          >
            {gt`Weekly limits`}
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
        <div className="flex flex-col gap-1 text-xs">
          {entries.map((entry) => (
            <WeeklyLimitRow key={entry.key} entry={entry} now={now} showUsed={showUsed} />
          ))}
        </div>
      </section>
    </div>
  );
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
  const { reading } = entry;

  const tick =
    reading && reading.timeLeft !== null
      ? usageLimitDisplayPercent(reading.timeLeft, showUsed)
      : null;
  const resetAt = reading?.resetsAt ? Date.parse(reading.resetsAt) : Number.NaN;
  const reset =
    reading?.resetsAt && resetAt > now
      ? {
          duration: formatDuration(resetAt - now, m),
          time: formatUpcomingTimestamp(reading.resetsAt, timestampFormat, now, undefined, m),
        }
      : null;

  const resetLine = reset
    ? reading && reading.accounts > 1 && reading.restoresPercent !== null
      ? gt`+${{ percent: reading.restoresPercent }}% in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
      : gt`Resets in ${{ duration: reset.duration }} · ${{ time: reset.time }}`
    : reading
      ? null
      : (entry.statusText ?? gt`Unavailable`);

  const timing = reading
    ? [
        reading.pace && reading.timeLeft !== null
          ? `${m(PACE_LABEL[reading.pace])} · ${gt`${{ timeLeft: reading.timeLeft }}% of the window left`}`
          : null,
        resetLine,
      ].filter((detail): detail is string => detail !== null)
    : [];

  const title = reading
    ? showUsed
      ? gt`${{ label: entry.tooltipLabel }}: ${{ used: reading.displayed }}% used`
      : gt`${{ label: entry.tooltipLabel }}: ${{ left: reading.left }}% left`
    : `${entry.tooltipLabel}: ${entry.statusText ?? gt`Unavailable`}`;

  const valueText = reading ? `${reading.displayed}%` : "--";

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            to="/usage"
            onClick={openUsageLimits}
            aria-label={[title, ...timing].join(". ")}
            className="group flex cursor-pointer flex-col gap-1 rounded-lg px-2.5 py-1.5 outline-none hover:bg-black/[0.035] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:bg-black/[0.06] data-popup-open:bg-black/[0.035] dark:hover:bg-white/[0.08] dark:active:bg-white/[0.12] dark:data-popup-open:bg-white/[0.08]"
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
          <span
            className={cn(
              "inline-flex shrink-0 items-center justify-end gap-0.5 text-end font-medium whitespace-nowrap tabular-nums",
              !reading && "text-muted-foreground",
              reading?.tone === "error"
                ? "text-error"
                : reading?.tone === "warning"
                  ? "text-warning"
                  : reading
                    ? "text-foreground/90"
                    : null,
            )}
          >
            {reading?.ahead ? <TrendingUpIcon className="size-3" aria-hidden /> : null}
            {valueText}
          </span>
        </div>
        {reading ? (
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
        ) : null}
        {resetLine ? (
          <span className="truncate text-3xs leading-tight text-muted-foreground/85 tabular-nums">
            {resetLine}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipPopup side="left" sideOffset={16}>
        <div className="flex flex-col gap-0.5 text-muted-foreground">
          <span className="text-foreground">{title}</span>
          {timing.map((detail) => (
            <span key={detail}>{detail}</span>
          ))}
          {!reading && entry.statusText ? <span>{entry.statusText}</span> : null}
          <span>{gt`Open usage`}</span>
        </div>
      </TooltipPopup>
    </Tooltip>
  );
}
