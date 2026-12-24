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

  it("shows only weekly limits for Antigravity, Codex, and Claude in order", () => {
    const providers = [
      makeProvider("claudeAgent", [
        { id: "five_hour", kind: "session", label: "Session", usedPercent: 40 },
        { id: "seven_day", kind: "weekly", label: "Weekly", usedPercent: 25 },
        { id: "seven_day_opus", kind: "weekly", label: "Opus", usedPercent: 90 },
      ]),
      makeProvider("codex", [
        { id: "primary", kind: "session", label: "Session", usedPercent: 60 },
        { id: "secondary", kind: "weekly", label: "Weekly", usedPercent: 18 },
      ]),
      makeProvider("antigravity", [
        { id: "gemini-5h", kind: "session", label: "Session", usedPercent: 50 },
        { id: "gemini-weekly", kind: "weekly", label: "Weekly", usedPercent: 12 },
        { id: "3p-weekly", kind: "weekly", label: "Claude and GPT weekly", usedPercent: 30 },
      ]),
    ];

    const entries = resolveWeeklyLimitEntries({
      providers,
      sources: [],
      now,
      showUsed: false,
    });

    expect(entries.map((entry) => [entry.driver, entry.label, entry.reading?.displayed])).toEqual([
      ["antigravity", "AG · Gemini", 88],
      ["antigravity", "AG · 3P", 70],
      ["codex", "Codex", 82],
      ["claudeAgent", "Claude", 75],
    ]);
  });

  it("shows placeholder rows when providers have no weekly limits", () => {
    const entries = resolveWeeklyLimitEntries({
      providers: [],
      sources: [],
      now,
      showUsed: false,
    });

    expect(entries.map((entry) => [entry.driver, entry.reading, entry.statusText])).toEqual([
      ["antigravity", null, "Unavailable"],
      ["codex", null, "Unavailable"],
      ["claudeAgent", null, "Unavailable"],
    ]);
  });
});
