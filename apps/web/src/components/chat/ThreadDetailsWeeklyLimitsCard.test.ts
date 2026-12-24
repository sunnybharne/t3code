import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import { resolveWeeklyLimitEntries } from "./ThreadDetailsWeeklyLimitsCard.logic";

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
