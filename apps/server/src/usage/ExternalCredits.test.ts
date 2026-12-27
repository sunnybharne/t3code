import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import type { ExternalCreditsSnapshot } from "@t3tools/contracts/providerUsageLimits";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as TestClock from "effect/testing/TestClock";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ExternalCredits from "./ExternalCredits.ts";

const XSSI = ")]}'\n";
const RESETS_AT = "2027-01-06T13:58:24.758Z";
const RESETS_AT_MS = 1_799_243_904_758;

const colabJson = (overrides: Record<string, unknown> = {}) =>
  XSSI +
  JSON.stringify({
    currentBalance: 2472.73,
    consumptionRateHourly: 0,
    assignmentsCount: 0,
    eligibleGpus: ["T4", "L4", "A100", "H100", "G4"],
    eligibleTpus: ["V6E1"],
    ...overrides,
  });

const flowResponse = (payload: string) =>
  `${XSSI}\n148\n${JSON.stringify([
    ["wrb.fr", "nzlxg", payload, null, null, null, "generic"],
  ])}\n25\n[["e",4,null,null,148]]\n`;
const FLOW_ULTRA = flowResponse("[4326,2,3,3,null,4326,[1799243904,758000000]]");

describe("parseColabCcuInfoJson", () => {
  it("keeps the exact rolled-over balance while capping the Ultra bar at full", () => {
    expect(ExternalCredits.parseColabCcuInfoJson(colabJson())).toEqual({
      remaining: 2472.73,
      total: 2000,
      remainingPercent: 100,
      planLabel: "Google AI Ultra",
      burnRateHourly: 0,
      activeAssignments: 0,
      eligibleGpus: ["T4", "L4", "A100", "H100", "G4"],
    });
  });

  it.each([
    { gpus: ["T4", "G4"], planLabel: "Google AI Ultra", total: 2000, remainingPercent: 3 },
    { gpus: ["T4", "L4", "A100"], planLabel: "Colab Pro+", total: 500, remainingPercent: 10 },
    { gpus: ["T4"], planLabel: "Colab Pro", total: 100, remainingPercent: 50 },
    { gpus: [], planLabel: undefined, total: 100, remainingPercent: 50 },
  ])("infers $planLabel from $gpus", ({ gpus, planLabel, total, remainingPercent }) => {
    const reading = ExternalCredits.parseColabCcuInfoJson(
      colabJson({ currentBalance: 50, eligibleGpus: gpus }),
    );
    expect(reading).toMatchObject({ remaining: 50, total, remainingPercent });
    expect(reading?.planLabel).toBe(planLabel);
  });

  it("reads burn rate and assignments without an XSSI prefix", () => {
    const raw = colabJson({ consumptionRateHourly: 11.77, assignmentsCount: 2 });
    expect(ExternalCredits.parseColabCcuInfoJson(raw.slice(XSSI.length))).toMatchObject({
      burnRateHourly: 11.77,
      activeAssignments: 2,
    });
  });

  it.each(["", "<html>Sign in</html>", `${XSSI}{"error":"denied"}`])("rejects %j", (raw) => {
    expect(ExternalCredits.parseColabCcuInfoJson(raw)).toBeNull();
  });
});

describe("parseColabUsageText", () => {
  it("reads the CLI's usage lines", () => {
    expect(
      ExternalCredits.parseColabUsageText(
        "Current balance: 2472.73 compute units\nUsage rate: 1.50/hr\nActive assignments: 1\n",
      ),
    ).toEqual({ remaining: 2472.73, burnRateHourly: 1.5, activeAssignments: 1 });
  });

  it("rejects output without a balance", () => {
    expect(ExternalCredits.parseColabUsageText("Enter the authorization code:")).toBeNull();
  });
});

describe("parseGoogleFlowBatchExecuteResponse", () => {
  it("reads an Ultra response", () => {
    expect(ExternalCredits.parseGoogleFlowBatchExecuteResponse(FLOW_ULTRA)).toEqual({
      remaining: 4326,
      total: 25_000,
      remainingPercent: 17,
      planLabel: "Google AI Ultra",
      windowDurationMins: 43_200,
      topUpRemaining: null,
      subscriptionRemaining: 4326,
      resetsAt: RESETS_AT,
    });
  });

  it.each([
    {
      name: "Pro with top-up credits above the monthly grant",
      payload: "[1500,1,2,2,700,800,[1799243904,0]]",
      expected: {
        remaining: 1500,
        total: 1000,
        remainingPercent: 100,
        planLabel: "Google AI Pro",
        topUpRemaining: 700,
        subscriptionRemaining: 800,
        resetsAt: "2027-01-06T13:58:24.000Z",
      },
    },
    {
      name: "Plus",
      payload: "[50,8,1,1,null,50,null]",
      expected: { total: 200, remainingPercent: 25, planLabel: "Google AI Plus" },
    },
  ])("reads $name", ({ payload, expected }) => {
    expect(
      ExternalCredits.parseGoogleFlowBatchExecuteResponse(flowResponse(payload)),
    ).toMatchObject(expected);
  });

  it("does not invent a quota for an unpaid tier", () => {
    expect(
      ExternalCredits.parseGoogleFlowBatchExecuteResponse(flowResponse("[50,3,1,1,null,null]")),
    ).toEqual({ remaining: 50, topUpRemaining: null, subscriptionRemaining: null });
  });

  it.each([
    `${XSSI}\n59\n[["er",null,null,null,null,400,null,null,null,3]]\n`,
    `${XSSI}\n60\n[["wrb.fr","nzlxg",null,null,null,[13],"generic"]]\n`,
    "<html><title>Error 400 (Bad Request)</title></html>",
  ])("rejects an error response: %j", (raw) => {
    expect(ExternalCredits.parseGoogleFlowBatchExecuteResponse(raw)).toBeNull();
  });
});

const output = (stdout: string, code = 0): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr: "",
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

interface Host {
  python: ProcessRunner.ProcessRunOutput;
  colabUsage: ProcessRunner.ProcessRunOutput;
  flowTab: string;
}

const setup = Effect.fnUntraced(function* (gate: Effect.Effect<void> = Effect.void) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "t3-external-credits-home-" });
  const python = path.join(home, ".local/share/uv/tools/google-colab-cli/bin/python");
  const colab = path.join(home, ".local/bin/colab");
  for (const file of [python, colab]) {
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, "");
  }
  const host: Host = {
    python: output(colabJson()),
    colabUsage: output("", 1),
    flowTab: JSON.stringify({ status: 200, responseText: FLOW_ULTRA }),
  };
  const calls: string[] = [];
  const run: ProcessRunner.ProcessRunner["Service"]["run"] = (input) =>
    Effect.sync(() => {
      calls.push(input.command);
      if (input.command === python) return host.python;
      return input.command === colab ? host.colabUsage : output(host.flowTab);
    }).pipe(Effect.tap(() => gate));
  // Each service starts with empty memory, like a restarted server over the same disk cache.
  const start = ExternalCredits.make().pipe(
    Effect.provideService(ProcessRunner.ProcessRunner, { run }),
    Effect.provide(ServerConfig.layerTest(home, path.join(home, "t3"))),
    Effect.provideService(HostProcess.Platform, "darwin"),
    Effect.provideService(HostProcess.HomeDirectory, home),
  );
  return { host, calls, start, python, colab };
});

const entries = ({ entries: [colab, googleFlow] }: ExternalCreditsSnapshot) => ({
  colab,
  googleFlow,
});

it.layer(NodeServices.layer)("ExternalCredits", (it) => {
  it.effect("serves saved balances as stale after a restart with both probes down", () =>
    Effect.gen(function* () {
      const { host, start } = yield* setup();
      const live = entries(yield* (yield* start).read());
      expect(live.colab).toMatchObject({
        remaining: 2472.73,
        sourceNote: "2,000 CU/mo Ultra grant · rolls over 90d",
      });
      expect(live.colab).not.toHaveProperty("resetsAt");
      expect(live.colab).not.toHaveProperty("stale");
      expect(live.googleFlow).toMatchObject({ remaining: 4326, resetsAt: RESETS_AT });
      expect(live.googleFlow).not.toHaveProperty("stale");

      host.python = output("", 1);
      host.flowTab = "";
      yield* TestClock.adjust("1 minute");
      const saved = entries(yield* (yield* start).read());
      expect(saved.colab).toMatchObject({
        remaining: 2472.73,
        checkedAt: live.colab?.checkedAt,
        stale: true,
        sourceNote: "Cached · Colab CLI probe unavailable",
      });
      expect(saved.googleFlow).toEqual({
        ...live.googleFlow,
        stale: true,
        sourceNote: "Cached · open flow.google.com in Chrome to refresh",
      });

      yield* TestClock.setTime(RESETS_AT_MS);
      expect(entries(yield* (yield* start).read()).googleFlow).toMatchObject({
        remaining: 4326,
        stale: true,
        sourceNote: "Reset passed · open flow.google.com in Chrome to refresh",
      });
    }),
  );

  it.effect("keeps the saved balance of one service when only the other refreshes", () =>
    Effect.gen(function* () {
      const { host, start } = yield* setup();
      const service = yield* start;
      yield* service.read();
      host.flowTab = JSON.stringify({ status: 400, responseText: FLOW_ULTRA });
      host.python = output(colabJson({ currentBalance: 1000 }));
      yield* service.read({ force: true });

      const restarted = entries(yield* (yield* start).read());
      expect(restarted.colab).toMatchObject({ remaining: 1000, remainingPercent: 50 });
      expect(restarted.googleFlow).toMatchObject({ remaining: 4326, stale: true });
    }),
  );

  it.effect("reports both services as unavailable when nothing was ever read", () =>
    Effect.gen(function* () {
      const { host, start } = yield* setup();
      host.python = output("", 1);
      host.flowTab = "";
      const snapshot = yield* (yield* start).read();
      expect(snapshot.entries).toEqual([
        {
          service: "colab",
          label: "Google Colab",
          unit: "CU",
          remaining: null,
          checkedAt: snapshot.checkedAt,
          manageUrl: "https://colab.research.google.com/",
          unavailableReason: "Run colab auth or install google-colab-cli",
        },
        {
          service: "googleFlow",
          label: "Google Flow",
          unit: "credits",
          remaining: null,
          checkedAt: snapshot.checkedAt,
          manageUrl: "https://flow.google.com/",
          unavailableReason: "Open flow.google.com in Chrome",
        },
      ]);
    }),
  );

  it.effect("falls back to colab usage when the CLI's interpreter fails", () =>
    Effect.gen(function* () {
      const { host, start, calls, python, colab } = yield* setup();
      host.python = output("", 1);
      host.colabUsage = output("Current balance: 12.50 compute units\n");
      expect(entries(yield* (yield* start).read()).colab).toMatchObject({ remaining: 12.5 });
      expect(calls.filter((command) => command !== "/usr/bin/osascript")).toEqual([python, colab]);
    }),
  );

  it.effect("reuses a snapshot for three minutes unless forced", () =>
    Effect.gen(function* () {
      const { host, start, calls } = yield* setup();
      const service = yield* start;
      const first = yield* service.read();
      host.python = output(colabJson({ currentBalance: 1000 }));
      expect(yield* service.read()).toEqual(first);
      expect(calls).toHaveLength(2);

      const forced = yield* service.read({ force: true });
      expect(entries(forced).colab).toMatchObject({ remaining: 1000 });
      expect(yield* service.read()).toEqual(forced);
      expect(calls).toHaveLength(4);

      yield* TestClock.adjust("3 minutes");
      yield* service.read();
      expect(calls).toHaveLength(6);
    }),
  );

  it.effect("shares one probe between concurrent forced reads", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { start, calls } = yield* setup(Deferred.await(gate));
      const service = yield* start;
      const reads = yield* Effect.all(
        [service.read({ force: true }), service.read({ force: true }), service.read()],
        { concurrency: "unbounded" },
      ).pipe(Effect.forkChild({ startImmediately: true }));
      yield* Deferred.succeed(gate, undefined);
      const [first, second, third] = yield* Fiber.join(reads);
      expect(second).toEqual(first);
      expect(third).toEqual(first);
      expect(calls).toHaveLength(2);
    }),
  );
});
