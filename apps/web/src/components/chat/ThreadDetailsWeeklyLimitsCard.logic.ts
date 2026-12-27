import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type {
  ExternalCreditEntry,
  ExternalCreditServiceId,
  ExternalCreditsSnapshot,
  ServerProviderUsageWindow,
  UsageLimitSourceSnapshots,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type LimitPace,
  type LimitPoolWindow,
  paceOf,
  paceRemainingPercent,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";
import { mSource, msg, part, plural } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { nextPoolReset, resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

const WEEKLY_LIMIT_DRIVERS = [
  { driver: ProviderDriverKind.make("antigravity"), label: "Antigravity" },
  { driver: ProviderDriverKind.make("codex"), label: "Codex" },
  { driver: ProviderDriverKind.make("claudeAgent"), label: "Claude" },
] as const;
export type WeeklyLimitDriver = (typeof WEEKLY_LIMIT_DRIVERS)[number]["driver"];

export interface LimitWindowReading {
  readonly key: string;
  readonly kind: "session" | "weekly";
  readonly shortLabel: string;
  readonly label: string;
  readonly left: number;
  readonly displayed: number;
  readonly pace: LimitPace | null;
  readonly timeLeft: number | null;
  readonly resetsAt: string | undefined;
  readonly ahead: boolean;
  readonly tone: "error" | "warning" | null;
  readonly accounts: number;
  readonly restoresPercent: number | null;
}

export interface WeeklyLimitEntry {
  readonly key: string;
  readonly driver: WeeklyLimitDriver;
  readonly label: string;
  readonly tooltipLabel: string;
  readonly windows: readonly LimitWindowReading[];
  readonly statusText: string | null;
}

const WINDOW_KIND_RANK: Record<"session" | "weekly", number> = {
  session: 0,
  weekly: 1,
};

function isRelevantWindowForDriver(
  driver: WeeklyLimitDriver,
  window: ServerProviderUsageWindow | LimitPoolWindow,
): window is (ServerProviderUsageWindow | LimitPoolWindow) & {
  readonly kind: "session" | "weekly";
} {
  if (window.kind === "session") return true;
  if (window.kind !== "weekly") return false;
  // Claude reports model-scoped weekly sub-limits alongside the main `seven_day` weekly allowance.
  if (driver === "claudeAgent") return window.id === "seven_day";
  return true;
}

function windowDurationMinsOf(
  window: ServerProviderUsageWindow | LimitPoolWindow,
): number | undefined {
  if ("members" in window) {
    return window.members.find(
      (member) =>
        typeof member.window.windowDurationMins === "number" &&
        Number.isFinite(member.window.windowDurationMins) &&
        member.window.windowDurationMins > 0,
    )?.window.windowDurationMins;
  }
  return typeof window.windowDurationMins === "number" &&
    Number.isFinite(window.windowDurationMins) &&
    window.windowDurationMins > 0
    ? window.windowDurationMins
    : undefined;
}

function formatDurationShortLabel(mins: number): string {
  if (mins >= 24 * 60 && mins % (24 * 60) === 0) {
    return `${mins / (24 * 60)}d`;
  }
  if (mins >= 60 && mins % 60 === 0) {
    return `${mins / 60}h`;
  }
  if (mins >= 24 * 60) {
    return `${Math.round(mins / (24 * 60))}d`;
  }
  if (mins >= 60) {
    return `${Math.round(mins / 60)}h`;
  }
  return `${mins}m`;
}

function formatShortWindowLabel(
  window: (ServerProviderUsageWindow | LimitPoolWindow) & {
    readonly kind: "session" | "weekly";
  },
): string {
  const mins = windowDurationMinsOf(window);
  if (mins !== undefined) {
    return formatDurationShortLabel(mins);
  }
  return window.kind === "session" ? "5h" : "7d";
}

interface AntigravityGroupMeta {
  readonly rank: number;
  readonly key: string;
  readonly displayName: string;
}

function antigravityGroupForWindow(
  window: Pick<ServerProviderUsageWindow, "id" | "label">,
): AntigravityGroupMeta {
  const idLower = window.id.toLowerCase();
  const labelLower = window.label.trim().toLowerCase();
  if (
    idLower.startsWith("gemini-") ||
    labelLower === "session" ||
    labelLower === "weekly" ||
    labelLower.startsWith("gemini")
  ) {
    return { rank: 0, key: "gemini", displayName: "Gemini" };
  }
  if (idLower.startsWith("3p-") || labelLower.includes("claude") || labelLower.includes("gpt")) {
    return { rank: 1, key: "3p", displayName: "3P" };
  }
  const idPrefix = window.id.match(/^(.+)-[^-]+$/)?.[1]?.trim();
  const cleanLabel = window.label
    .trim()
    .replace(/\s+(?:session|weekly)$/i, "")
    .trim();
  const key = (idPrefix ?? cleanLabel) || window.id;
  return {
    rank: 2,
    key: key.toLowerCase(),
    displayName: cleanLabel || key,
  };
}

function antigravityGroupLabels(
  meta: AntigravityGroupMeta,
  totalGroups: number,
  m: MessageResolver,
): { readonly label: string; readonly tooltipLabel: string } {
  if (totalGroups <= 1) {
    return {
      label: "Antigravity",
      tooltipLabel: "Antigravity",
    };
  }
  if (meta.key === "gemini") {
    return {
      label: m(msg`AG · Gemini`),
      tooltipLabel: m(msg`Antigravity · Gemini`),
    };
  }
  if (meta.key === "3p") {
    return {
      label: m(msg`AG · 3P`),
      tooltipLabel: m(msg`Antigravity · Claude & GPT`),
    };
  }
  return {
    label: m(msg`AG · ${{ window: meta.displayName }}`),
    tooltipLabel: m(msg`Antigravity · ${{ window: meta.displayName }}`),
  };
}

function computeReading(
  window: (ServerProviderUsageWindow | LimitPoolWindow) & {
    readonly kind: "session" | "weekly";
  },
  now: number,
  showUsed: boolean,
): LimitWindowReading {
  const pool = "members" in window ? window : null;
  const weeklyMembers =
    pool?.kind === "weekly" && pool.columns.length > 1
      ? pool.columns.filter((column) => column.window !== null)
      : null;
  let left = pool ? pool.remainingPercent : remainingPercent(window);
  if (weeklyMembers && weeklyMembers.length > 0) {
    const used = weeklyMembers.reduce((sum, member) => sum + member.window.usedPercent, 0);
    left = Math.round(100 - used / weeklyMembers.length);
  }
  const displayed = usageLimitDisplayPercent(left, showUsed);
  const pace = pool ? pool.pace : paceOf(window, now);
  const timeLeft = pool ? pool.paceRemainingPercent : paceRemainingPercent(window, now);
  const next = pool ? nextPoolReset(pool, now) : null;
  const untilReset = pool
    ? next
      ? paceRemainingPercent(next.member.window, now)
      : null
    : timeLeft;
  const ahead =
    pace === "ahead" && left > 0 && untilReset !== null && left < untilReset && untilReset < 100;
  const tone = left <= 10 ? "error" : left <= 20 || ahead ? "warning" : null;
  const resetsAt = "members" in window ? next?.member.window.resetsAt : window.resetsAt;
  return {
    key: `${window.kind}:${window.id}`,
    kind: window.kind,
    shortLabel: formatShortWindowLabel(window),
    label: window.label,
    left,
    displayed,
    pace,
    timeLeft,
    resetsAt,
    ahead,
    tone,
    accounts: pool?.members.length ?? 1,
    restoresPercent: next?.restoresPercent ?? null,
  };
}

function sortLimitWindows(
  windows: readonly ((ServerProviderUsageWindow | LimitPoolWindow) & {
    readonly kind: "session" | "weekly";
  })[],
) {
  return [...windows].sort(
    (left, right) => WINDOW_KIND_RANK[left.kind] - WINDOW_KIND_RANK[right.kind],
  );
}

export function resolveWeeklyLimitEntries(input: {
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
  readonly now: number;
  readonly showUsed: boolean;
  readonly messages?: MessageResolver;
}): readonly WeeklyLimitEntry[] {
  const { providers, sources, now, showUsed, messages: m = mSource } = input;
  const entries: WeeklyLimitEntry[] = [];

  for (const { driver, label: baseLabel } of WEEKLY_LIMIT_DRIVERS) {
    const matching = providers.filter((provider) => provider.driver === driver);
    const provider =
      matching.find(
        (entry) => entry.enabled && entry.usageLimits && !entry.usageLimits.unavailable,
      ) ??
      matching.find((entry) => entry.enabled) ??
      matching[0];

    if (!provider) {
      entries.push({
        key: `${driver}:missing`,
        driver,
        label: baseLabel,
        tooltipLabel: baseLabel,
        windows: [],
        statusText: m(msg`Unavailable`),
      });
      continue;
    }

    const resolved = resolveThreadDetailsLimits(provider.instanceId, null, providers, sources, now);
    const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
    const notice = limits ? limitsNotice(limits, m) : null;
    const rawWindows =
      resolved?.kind === "pool" ? resolved.windows : notice ? [] : (limits?.windows ?? []);
    const relevantWindows = rawWindows.filter((window) =>
      isRelevantWindowForDriver(driver, window),
    );

    if (relevantWindows.length === 0) {
      entries.push({
        key: `${driver}:empty`,
        driver,
        label: baseLabel,
        tooltipLabel: baseLabel,
        windows: [],
        statusText: limits?.needsUsageAccess ? m(msg`Set up`) : (notice ?? m(msg`Unavailable`)),
      });
      continue;
    }

    if (driver === "antigravity") {
      const grouped = new Map<
        string,
        {
          meta: AntigravityGroupMeta;
          windows: ((ServerProviderUsageWindow | LimitPoolWindow) & {
            readonly kind: "session" | "weekly";
          })[];
        }
      >();
      for (const window of relevantWindows) {
        const meta = antigravityGroupForWindow(window);
        const existing = grouped.get(meta.key);
        if (existing) {
          existing.windows.push(window);
        } else {
          grouped.set(meta.key, { meta, windows: [window] });
        }
      }
      const orderedGroups = [...grouped.values()].sort(
        (left, right) =>
          left.meta.rank - right.meta.rank || left.meta.key.localeCompare(right.meta.key),
      );
      for (const group of orderedGroups) {
        const names = antigravityGroupLabels(group.meta, orderedGroups.length, m);
        entries.push({
          key: `${driver}:${group.meta.key}`,
          driver,
          label: names.label,
          tooltipLabel: names.tooltipLabel,
          windows: sortLimitWindows(group.windows).map((window) =>
            computeReading(window, now, showUsed),
          ),
          statusText: null,
        });
      }
      continue;
    }

    entries.push({
      key: `${driver}:main`,
      driver,
      label: baseLabel,
      tooltipLabel: baseLabel,
      windows: sortLimitWindows(relevantWindows).map((window) =>
        computeReading(window, now, showUsed),
      ),
      statusText: null,
    });
  }

  return entries;
}

export interface ExternalCreditRow {
  readonly key: string;
  readonly service: ExternalCreditServiceId;
  readonly label: string;
  readonly tooltipLabel: string;
  readonly shortLabel: string | null;
  readonly subText: string | null;
  readonly active: boolean;
  readonly valueText: string;
  readonly available: boolean;
  readonly leftPercent: number | null;
  readonly displayedPercent: number | null;
  readonly pace: LimitPace | null;
  readonly timeLeft: number | null;
  readonly ahead: boolean;
  readonly tone: "error" | "warning" | null;
  readonly statusText: string | null;
  readonly planLabel: string | undefined;
  readonly remaining: number | null;
  readonly total: number | null;
  readonly used: number | null;
  readonly unit: string;
  readonly subscriptionRemaining: number | null;
  readonly topUpRemaining: number | null;
  readonly burnRateHourly: number | null;
  readonly activeAssignments: number | undefined;
  readonly eligibleGpus: readonly string[];
  readonly resetsAt: string | undefined;
  readonly checkedAt: string;
  readonly stale: boolean;
  readonly sourceNote: string | undefined;
  readonly manageUrl: string;
}

const EXTERNAL_CREDIT_SERVICE_ORDER: Record<ExternalCreditServiceId, number> = {
  colab: 0,
  googleFlow: 1,
};

const DEFAULT_EXTERNAL_CREDIT_URLS: Record<ExternalCreditServiceId, string> = {
  colab: "https://colab.research.google.com/",
  googleFlow: "https://flow.google.com/",
};

export function formatWholeCount(value: number): string {
  return Math.round(Math.max(0, value)).toLocaleString("en-US");
}

export function formatComputeUnits(value: number): string {
  const safe = Math.max(0, value);
  if (safe >= 1000) {
    return `${Math.round(safe).toLocaleString("en-US")} CU`;
  }
  const rounded = Math.round(safe * 10) / 10;
  if (rounded >= 1000) {
    return `${Math.round(rounded).toLocaleString("en-US")} CU`;
  }
  return `${rounded.toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })} CU`;
}

function finiteNumberOrNull(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function resolveExternalCreditEntry(
  entry: ExternalCreditEntry,
  now: number,
  showUsed: boolean,
  m: MessageResolver,
): ExternalCreditRow {
  const remaining = finiteNumberOrNull(entry.remaining);
  const rawTotal = finiteNumberOrNull(entry.total);
  const total = rawTotal !== null && rawTotal > 0 ? rawTotal : null;
  const subscriptionRemaining = finiteNumberOrNull(entry.subscriptionRemaining);
  const topUpRemaining = finiteNumberOrNull(entry.topUpRemaining);
  const burnRateHourly = finiteNumberOrNull(entry.burnRateHourly);
  const eligibleGpus = entry.eligibleGpus ?? [];
  const manageUrl = entry.manageUrl ?? DEFAULT_EXTERNAL_CREDIT_URLS[entry.service];

  const baseMeta = {
    key: `external:${entry.service}`,
    service: entry.service,
    label: entry.label,
    tooltipLabel: entry.label,
    planLabel: entry.planLabel,
    remaining,
    total,
    unit: entry.unit,
    subscriptionRemaining,
    topUpRemaining,
    burnRateHourly,
    activeAssignments: entry.activeAssignments,
    eligibleGpus,
    resetsAt: entry.resetsAt,
    checkedAt: entry.checkedAt,
    stale: entry.stale === true,
    sourceNote: entry.sourceNote,
    manageUrl,
  };

  if (remaining === null) {
    return {
      ...baseMeta,
      shortLabel: null,
      subText: null,
      active: false,
      valueText: "--",
      available: false,
      leftPercent: null,
      displayedPercent: null,
      pace: null,
      timeLeft: null,
      ahead: false,
      tone: null,
      statusText: entry.unavailableReason ?? m(msg`Unavailable`),
      used: null,
    };
  }

  const used = total !== null ? Math.max(0, total - remaining) : null;
  const rawLeftPercent =
    finiteNumberOrNull(entry.remainingPercent) ??
    (total !== null ? Math.round((remaining / total) * 100) : null);
  const leftPercent =
    rawLeftPercent !== null ? Math.min(100, Math.max(0, Math.round(rawLeftPercent))) : null;
  const displayedPercent =
    leftPercent !== null ? usageLimitDisplayPercent(leftPercent, showUsed) : null;

  const hasPaceWindow =
    leftPercent !== null &&
    entry.resetsAt !== undefined &&
    typeof entry.windowDurationMins === "number" &&
    Number.isFinite(entry.windowDurationMins) &&
    entry.windowDurationMins > 0;
  const syntheticWindow: ServerProviderUsageWindow | null = hasPaceWindow
    ? {
        id: entry.service,
        kind: "monthly",
        label: entry.label,
        usedPercent:
          total !== null
            ? Math.max(0, Math.min(100, ((total - remaining) / total) * 100))
            : 100 - leftPercent,
        resetsAt: entry.resetsAt,
        windowDurationMins: entry.windowDurationMins,
      }
    : null;
  const pace = syntheticWindow ? paceOf(syntheticWindow, now) : null;
  const timeLeft = syntheticWindow ? paceRemainingPercent(syntheticWindow, now) : null;
  const ahead =
    pace === "ahead" &&
    leftPercent !== null &&
    leftPercent > 0 &&
    timeLeft !== null &&
    leftPercent < timeLeft &&
    timeLeft < 100;

  if (entry.service === "colab") {
    const rate = burnRateHourly !== null ? Math.max(0, burnRateHourly) : 0;
    const activeAssignments = entry.activeAssignments ?? 0;
    const active = activeAssignments > 0 || rate > 0;
    const subText = active
      ? activeAssignments > 0
        ? m(
            msg`${{ rate: rate.toFixed(1) }}/hr · ${plural(
              { count: activeAssignments },
              {
                one: part`${{ count: activeAssignments }} VM`,
                other: part`${{ count: activeAssignments }} VMs`,
              },
            )}`,
          )
        : m(msg`${{ rate: rate.toFixed(1) }}/hr · active`)
      : m(msg`0/hr · idle`);
    const tone = remaining <= 50 ? "error" : remaining <= 200 ? "warning" : null;

    return {
      ...baseMeta,
      shortLabel: "CU",
      subText,
      active,
      valueText: formatComputeUnits(remaining),
      available: true,
      leftPercent,
      displayedPercent,
      pace,
      timeLeft,
      ahead,
      tone,
      statusText: null,
      used,
    };
  }

  const shortLabel =
    typeof entry.windowDurationMins === "number" &&
    Number.isFinite(entry.windowDurationMins) &&
    entry.windowDurationMins > 0
      ? formatDurationShortLabel(entry.windowDurationMins)
      : "30d";
  const valueText = showUsed
    ? used !== null
      ? displayedPercent !== null
        ? `${formatWholeCount(used)} · ${displayedPercent}%`
        : formatWholeCount(used)
      : displayedPercent !== null
        ? `${displayedPercent}%`
        : formatWholeCount(remaining)
    : displayedPercent !== null
      ? `${formatWholeCount(remaining)} · ${displayedPercent}%`
      : formatWholeCount(remaining);
  const tone =
    leftPercent !== null && leftPercent <= 10
      ? "error"
      : (leftPercent !== null && leftPercent <= 20) || ahead
        ? "warning"
        : null;

  return {
    ...baseMeta,
    shortLabel,
    subText: null,
    active: false,
    valueText,
    available: true,
    leftPercent,
    displayedPercent,
    pace,
    timeLeft,
    ahead,
    tone,
    statusText: null,
    used,
  };
}

export function resolveExternalCreditRows(input: {
  readonly snapshot: ExternalCreditsSnapshot | null;
  readonly now: number;
  readonly showUsed: boolean;
  readonly messages?: MessageResolver;
}): readonly ExternalCreditRow[] {
  const { snapshot, now, showUsed, messages: m = mSource } = input;
  if (!snapshot || snapshot.entries.length === 0) {
    return [];
  }
  return [...snapshot.entries]
    .sort(
      (left, right) =>
        (EXTERNAL_CREDIT_SERVICE_ORDER[left.service] ?? 99) -
        (EXTERNAL_CREDIT_SERVICE_ORDER[right.service] ?? 99),
    )
    .map((entry) => resolveExternalCreditEntry(entry, now, showUsed, m));
}
