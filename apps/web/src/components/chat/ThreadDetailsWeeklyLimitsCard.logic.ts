import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type {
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
import { mSource, msg } from "gt-react";

import type { MessageResolver } from "../../i18n/messages";
import { nextPoolReset, resolveThreadDetailsLimits } from "./ThreadDetailsUsage.logic";

export const WEEKLY_LIMIT_DRIVERS = [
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

function formatShortWindowLabel(
  window: (ServerProviderUsageWindow | LimitPoolWindow) & {
    readonly kind: "session" | "weekly";
  },
): string {
  const mins = windowDurationMinsOf(window);
  if (mins !== undefined) {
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
