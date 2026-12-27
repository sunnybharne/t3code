import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type {
  ExternalCreditEntry,
  ExternalCreditsSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  resolveExternalCreditRows,
  resolveWeeklyLimitEntries,
} from "./ThreadDetailsWeeklyLimitsCard.logic";

function makeProvider(
  driver: "antigravity" | "codex" | "claudeAgent",
  windows: NonNullable<ServerProvider["usageLimits"]>["windows"],
): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    displayName: driver,
    enabled: true,
    installed: true,
    status: "ready",
    auth: { status: "authenticated" },
    models: [],
    usageLimits: {
      checkedAt: "2026-12-24T18:00:00.000Z",
      windows,
    },
  } as unknown as ServerProvider;
}

describe("resolveWeeklyLimitEntries", () => {
  const now = Date.parse("2026-12-24T18:00:00.000Z");

  it("includes both session (5h) and weekly (7d) windows for Antigravity, Codex, and Claude in order", () => {
    const providers = [
      makeProvider("claudeAgent", [
        {
          id: "five_hour",
          kind: "session",
          label: "Session",
          usedPercent: 40,
          windowDurationMins: 300,
          resetsAt: "2026-12-24T20:15:00.000Z",
        },
        {
          id: "seven_day",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 25,
          windowDurationMins: 10080,
          resetsAt: "2026-12-30T03:00:00.000Z",
        },
        {
          id: "seven_day_opus",
          kind: "weekly",
          label: "Opus",
          usedPercent: 90,
          windowDurationMins: 10080,
        },
        {
          id: "monthly_spend",
          kind: "monthly",
          label: "Monthly spend",
          usedPercent: 50,
        },
      ]),
      makeProvider("codex", [
        {
          id: "primary",
          kind: "session",
          label: "Session",
          usedPercent: 60,
          windowDurationMins: 300,
          resetsAt: "2026-12-24T21:10:00.000Z",
        },
        {
          id: "secondary",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 18,
          windowDurationMins: 10080,
          resetsAt: "2026-12-27T00:09:00.000Z",
        },
        {
          id: "individual",
          kind: "monthly",
          label: "Monthly credit limit",
          usedPercent: 10,
        },
      ]),
      makeProvider("antigravity", [
        {
          id: "gemini-5h",
          kind: "session",
          label: "Session",
          usedPercent: 50,
          windowDurationMins: 300,
          resetsAt: "2026-12-24T20:30:00.000Z",
        },
        {
          id: "gemini-weekly",
          kind: "weekly",
          label: "Weekly",
          usedPercent: 12,
          windowDurationMins: 10080,
          resetsAt: "2026-12-27T14:21:00.000Z",
        },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT session",
          usedPercent: 0,
          windowDurationMins: 300,
        },
        {
          id: "3p-weekly",
          kind: "weekly",
          label: "Claude and GPT weekly",
          usedPercent: 30,
          windowDurationMins: 10080,
          resetsAt: "2026-12-29T01:30:00.000Z",
        },
      ]),
    ];

    const entries = resolveWeeklyLimitEntries({
      providers,
      sources: [],
      now,
      showUsed: false,
    });

    expect(
      entries.map((entry) => [
        entry.driver,
        entry.label,
        entry.windows.map((window) => [window.shortLabel, window.displayed, window.resetsAt]),
      ]),
    ).toEqual([
      [
        "antigravity",
        "AG · Gemini",
        [
          ["5h", 50, "2026-12-24T20:30:00.000Z"],
          ["7d", 88, "2026-12-27T14:21:00.000Z"],
        ],
      ],
      [
        "antigravity",
        "AG · 3P",
        [
          ["5h", 100, undefined],
          ["7d", 70, "2026-12-29T01:30:00.000Z"],
        ],
      ],
      [
        "codex",
        "Codex",
        [
          ["5h", 40, "2026-12-24T21:10:00.000Z"],
          ["7d", 82, "2026-12-27T00:09:00.000Z"],
        ],
      ],
      [
        "claudeAgent",
        "Claude",
        [
          ["5h", 60, "2026-12-24T20:15:00.000Z"],
          ["7d", 75, "2026-12-30T03:00:00.000Z"],
        ],
      ],
    ]);
  });

  it("handles Antigravity groups that only report a 5h window and derives custom durations", () => {
    const providers = [
      makeProvider("antigravity", [
        { id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 20 },
        {
          id: "3p-5h",
          kind: "session",
          label: "Claude and GPT session",
          usedPercent: 15,
          windowDurationMins: 60,
        },
      ]),
    ];

    const entries = resolveWeeklyLimitEntries({
      providers,
      sources: [],
      now,
      showUsed: false,
    });

    expect(
      entries
        .filter((entry) => entry.driver === "antigravity")
        .map((entry) => [
          entry.label,
          entry.windows.map((window) => [window.shortLabel, window.displayed]),
        ]),
    ).toEqual([
      ["AG · Gemini", [["7d", 80]]],
      ["AG · 3P", [["1h", 85]]],
    ]);
  });

  it("shows placeholder rows when providers have no session or weekly limits", () => {
    const entries = resolveWeeklyLimitEntries({
      providers: [],
      sources: [],
      now,
      showUsed: false,
    });

    expect(entries.map((entry) => [entry.driver, entry.windows, entry.statusText])).toEqual([
      ["antigravity", [], "Unavailable"],
      ["codex", [], "Unavailable"],
      ["claudeAgent", [], "Unavailable"],
    ]);
  });
});

function makeExternalSnapshot(entries: readonly ExternalCreditEntry[]): ExternalCreditsSnapshot {
  return {
    checkedAt: "2026-12-27T12:00:00.000Z",
    entries,
  };
}

describe("resolveExternalCreditRows", () => {
  const now = Date.parse("2026-12-27T12:00:00.000Z");

  it("returns empty array when snapshot is null or has no entries", () => {
    expect(resolveExternalCreditRows({ snapshot: null, now, showUsed: false })).toEqual([]);
    expect(
      resolveExternalCreditRows({ snapshot: makeExternalSnapshot([]), now, showUsed: false }),
    ).toEqual([]);
  });

  it("orders Colab before Google Flow and computes Google Flow left/used percentages, pace tick, and warning tone", () => {
    const snapshot = makeExternalSnapshot([
      {
        service: "googleFlow",
        label: "Google Flow",
        remaining: 4326,
        total: 25000,
        unit: "credits",
        resetsAt: "2027-01-06T16:00:00.000Z",
        windowDurationMins: 43200,
        planLabel: "Google AI Ultra",
        subscriptionRemaining: 4326,
        topUpRemaining: 0,
        checkedAt: "2026-12-27T11:55:00.000Z",
        manageUrl: "https://flow.google.com/",
      },
      {
        service: "colab",
        label: "Colab",
        remaining: 2472.73,
        unit: "CU",
        remainingPercent: 100,
        burnRateHourly: 0,
        activeAssignments: 0,
        planLabel: "Colab Pro+",
        eligibleGpus: ["A100", "L4", "T4"],
        checkedAt: "2026-12-27T11:55:00.000Z",
      },
    ]);

    const leftRows = resolveExternalCreditRows({ snapshot, now, showUsed: false });
    expect(leftRows.map((row) => row.service)).toEqual(["colab", "googleFlow"]);

    const [colabLeft, flowLeft] = leftRows;
    expect(colabLeft).toMatchObject({
      service: "colab",
      label: "Colab",
      shortLabel: "CU",
      subText: "0/hr · idle",
      active: false,
      valueText: "2,473 CU",
      available: true,
      leftPercent: 100,
      displayedPercent: 100,
      tone: null,
      planLabel: "Colab Pro+",
      eligibleGpus: ["A100", "L4", "T4"],
      manageUrl: "https://colab.research.google.com/",
    });

    expect(flowLeft).toMatchObject({
      service: "googleFlow",
      label: "Google Flow",
      shortLabel: "30d",
      subText: null,
      valueText: "4,326 · 17%",
      available: true,
      leftPercent: 17,
      displayedPercent: 17,
      pace: "ahead",
      timeLeft: 34,
      ahead: true,
      tone: "warning",
      planLabel: "Google AI Ultra",
      subscriptionRemaining: 4326,
      topUpRemaining: 0,
      resetsAt: "2027-01-06T16:00:00.000Z",
      manageUrl: "https://flow.google.com/",
    });

    const usedRows = resolveExternalCreditRows({ snapshot, now, showUsed: true });
    const [colabUsed, flowUsed] = usedRows;
    expect(colabUsed).toMatchObject({
      valueText: "2,473 CU",
      leftPercent: 100,
      displayedPercent: 0,
    });
    expect(flowUsed).toMatchObject({
      valueText: "20,674 · 83%",
      leftPercent: 17,
      displayedPercent: 83,
      pace: "ahead",
      timeLeft: 34,
      ahead: true,
      tone: "warning",
    });
  });

  it("formats active Colab burn rate and low-balance warning/error tones", () => {
    const activeSnapshot = makeExternalSnapshot([
      {
        service: "colab",
        label: "Colab",
        remaining: 842.64,
        unit: "CU",
        remainingPercent: 42,
        burnRateHourly: 12.4,
        activeAssignments: 1,
        checkedAt: "2026-12-27T11:58:00.000Z",
      },
    ]);
    const [activeRow] = resolveExternalCreditRows({
      snapshot: activeSnapshot,
      now,
      showUsed: false,
    });
    expect(activeRow).toMatchObject({
      shortLabel: "CU",
      subText: "12.4/hr · 1 VM",
      active: true,
      valueText: "842.6 CU",
      leftPercent: 42,
      displayedPercent: 42,
      tone: null,
    });

    const warningSnapshot = makeExternalSnapshot([
      {
        service: "colab",
        label: "Colab",
        remaining: 150,
        unit: "CU",
        remainingPercent: 8,
        burnRateHourly: 0,
        activeAssignments: 0,
        checkedAt: "2026-12-27T11:58:00.000Z",
      },
    ]);
    const [warningRow] = resolveExternalCreditRows({
      snapshot: warningSnapshot,
      now,
      showUsed: false,
    });
    expect(warningRow).toMatchObject({
      valueText: "150 CU",
      tone: "warning",
    });

    const errorSnapshot = makeExternalSnapshot([
      {
        service: "colab",
        label: "Colab",
        remaining: 25,
        unit: "CU",
        remainingPercent: 1,
        burnRateHourly: 2.5,
        activeAssignments: 2,
        checkedAt: "2026-12-27T11:58:00.000Z",
      },
    ]);
    const [errorRow] = resolveExternalCreditRows({
      snapshot: errorSnapshot,
      now,
      showUsed: false,
    });
    expect(errorRow).toMatchObject({
      valueText: "25 CU",
      subText: "2.5/hr · 2 VMs",
      active: true,
      tone: "error",
    });

    const fractionalSnapshot = makeExternalSnapshot([
      {
        service: "colab",
        label: "Colab",
        remaining: 12.5,
        unit: "CU",
        remainingPercent: 1,
        checkedAt: "2026-12-27T11:58:00.000Z",
      },
    ]);
    const [fractionalRow] = resolveExternalCreditRows({
      snapshot: fractionalSnapshot,
      now,
      showUsed: false,
    });
    expect(fractionalRow).toMatchObject({
      valueText: "12.5 CU",
      tone: "error",
    });
  });

  it("preserves stale cached fallback metadata and unavailable state cleanly", () => {
    const snapshot = makeExternalSnapshot([
      {
        service: "googleFlow",
        label: "Google Flow",
        remaining: 1800,
        total: 25000,
        unit: "credits",
        checkedAt: "2026-12-27T08:00:00.000Z",
        stale: true,
        sourceNote: "Cached from last Chrome session",
      },
      {
        service: "colab",
        label: "Colab",
        remaining: null,
        unit: "CU",
        checkedAt: "2026-12-27T11:59:00.000Z",
        unavailableReason: "Sign in to Colab in Chrome",
      },
    ]);

    const [colabRow, flowRow] = resolveExternalCreditRows({
      snapshot,
      now,
      showUsed: false,
    });

    expect(colabRow).toMatchObject({
      service: "colab",
      available: false,
      valueText: "--",
      statusText: "Sign in to Colab in Chrome",
      leftPercent: null,
      displayedPercent: null,
      tone: null,
      stale: false,
    });

    expect(flowRow).toMatchObject({
      service: "googleFlow",
      available: true,
      valueText: "1,800 · 7%",
      leftPercent: 7,
      displayedPercent: 7,
      tone: "error",
      stale: true,
      sourceNote: "Cached from last Chrome session",
      checkedAt: "2026-12-27T08:00:00.000Z",
    });

    const [fallbackUnavailable] = resolveExternalCreditRows({
      snapshot: makeExternalSnapshot([
        {
          service: "googleFlow",
          label: "Google Flow",
          remaining: null,
          unit: "credits",
          checkedAt: "2026-12-27T11:59:00.000Z",
        },
      ]),
      now,
      showUsed: false,
    });
    expect(fallbackUnavailable).toMatchObject({
      available: false,
      valueText: "--",
      statusText: "Unavailable",
    });
  });
});
