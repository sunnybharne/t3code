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

export interface WeeklyLimitEntry {
  readonly key: string;
  readonly driver: WeeklyLimitDriver;
  readonly label: string;
  readonly tooltipLabel: string;
  readonly reading: {
    readonly left: number;
    readonly displayed: number;
    readonly pace: LimitPace | null;
    readonly timeLeft: number | null;
    readonly resetsAt: string | undefined;
    readonly ahead: boolean;
    readonly tone: "error" | "warning" | null;
    readonly accounts: number;
    readonly restoresPercent: number | null;
  } | null;
  readonly statusText: string | null;
}

function isWeeklyWindowForDriver(
  driver: WeeklyLimitDriver,
  window: ServerProviderUsageWindow | LimitPoolWindow,
): boolean {
  if (window.kind !== "weekly") return false;
  // Claude reports model-scoped weekly sub-limits alongside the main `seven_day` weekly allowance.
  if (driver === "claudeAgent") return window.id === "seven_day";
  return true;
}

function compactAntigravityWeeklyLabel(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  totalWeeklyWindows: number,
  m: MessageResolver,
): { readonly label: string; readonly tooltipLabel: string } {
  if (totalWeeklyWindows <= 1) {
    return {
      label: "Antigravity",
      tooltipLabel: m(msg`Antigravity · ${{ window: window.label }}`),
    };
  }
  const idLower = window.id.toLowerCase();
  const labelLower = window.label.toLowerCase();
  if (idLower.startsWith("gemini-") || labelLower === "weekly" || labelLower.includes("gemini")) {
    return {
      label: m(msg`AG · Gemini`),
      tooltipLabel: m(msg`Antigravity · Gemini Weekly`),
    };
  }
  if (idLower.startsWith("3p-") || labelLower.includes("claude") || labelLower.includes("gpt")) {
    return {
      label: m(msg`AG · 3P`),
      tooltipLabel: m(msg`Antigravity · Claude & GPT Weekly`),
    };
  }
  return {
    label: m(msg`AG · ${{ window: window.label }}`),
    tooltipLabel: m(msg`Antigravity · ${{ window: window.label }}`),
  };
}

function computeReading(
  window: ServerProviderUsageWindow | LimitPoolWindow,
  now: number,
  showUsed: boolean,
): NonNullable<WeeklyLimitEntry["reading"]> {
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
        tooltipLabel: m(msg`${{ provider: baseLabel }} · Weekly`),
        reading: null,
        statusText: m(msg`Unavailable`),
      });
      continue;
    }

    const resolved = resolveThreadDetailsLimits(provider.instanceId, null, providers, sources, now);
    const limits = resolved?.kind === "instance" ? resolved.limits : undefined;
    const notice = limits ? limitsNotice(limits, m) : null;
    const rawWindows =
      resolved?.kind === "pool" ? resolved.windows : notice ? [] : (limits?.windows ?? []);
    const weeklyWindows = rawWindows.filter((window) => isWeeklyWindowForDriver(driver, window));

    if (weeklyWindows.length === 0) {
      entries.push({
        key: `${driver}:empty`,
        driver,
        label: baseLabel,
        tooltipLabel: m(msg`${{ provider: baseLabel }} · Weekly`),
        reading: null,
        statusText: limits?.needsUsageAccess ? m(msg`Set up`) : (notice ?? m(msg`Unavailable`)),
      });
      continue;
    }

    for (const window of weeklyWindows) {
      const names =
        driver === "antigravity"
          ? compactAntigravityWeeklyLabel(window, weeklyWindows.length, m)
          : {
              label: baseLabel,
              tooltipLabel: m(msg`${{ provider: baseLabel }} · ${{ window: window.label }}`),
            };
      entries.push({
        key: `${driver}:${window.id}`,
        driver,
        label: names.label,
        tooltipLabel: names.tooltipLabel,
        reading: computeReading(window, now, showUsed),
        statusText: null,
      });
    }
  }

  return entries;
}
