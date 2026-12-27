import {
  ExternalCreditEntry,
  type ExternalCreditServiceId,
  type ExternalCreditsInput,
  type ExternalCreditsSnapshot,
} from "@t3tools/contracts/providerUsageLimits";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { causeErrorTag } from "@t3tools/shared/observability";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../config.ts";
import * as ProcessRunner from "../processRunner.ts";

const CACHE_TTL_MS = 180_000;
const COLAB_TIMEOUT = Duration.seconds(12);
const GOOGLE_FLOW_TIMEOUT = Duration.seconds(10);
const MAX_OUTPUT_BYTES = 256 * 1024;
const MONTHLY_WINDOW_MINS = 43_200;
const ULTRA_PLAN = "Google AI Ultra";

const SERVICES = {
  colab: {
    service: "colab",
    label: "Google Colab",
    unit: "CU",
    manageUrl: "https://colab.research.google.com/",
  },
  googleFlow: {
    service: "googleFlow",
    label: "Google Flow",
    unit: "credits",
    manageUrl: "https://flow.google.com/",
  },
} as const satisfies Record<ExternalCreditServiceId, Partial<ExternalCreditEntry>>;

const UNAVAILABLE_REASONS = {
  colab: "Run colab auth or install google-colab-cli",
  googleFlow: "Open flow.google.com in Chrome",
} as const satisfies Record<ExternalCreditServiceId, string>;

type CreditReading = Omit<
  ExternalCreditEntry,
  keyof (typeof SERVICES)["colab"] | "checkedAt" | "stale" | "sourceNote" | "unavailableReason"
>;

const ColabCcuInfo = Schema.Struct({
  currentBalance: Schema.Finite,
  consumptionRateHourly: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  assignmentsCount: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  eligibleGpus: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  eligibleTpus: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
});
const decodeColabCcuInfo = Schema.decodeUnknownOption(Schema.fromJsonString(ColabCcuInfo));
const decodeJsonArray = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(Schema.Unknown)),
);
const decodeTabResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ status: Schema.Number, responseText: Schema.String })),
);

const DiskCache = Schema.Struct({
  colab: Schema.optionalKey(ExternalCreditEntry),
  googleFlow: Schema.optionalKey(ExternalCreditEntry),
});
type DiskCache = typeof DiskCache.Type;
const decodeDiskCache = Schema.decodeUnknownEffect(Schema.fromJsonString(DiskCache));
const encodeDiskCache = Schema.encodeEffect(Schema.fromJsonString(DiskCache));

export class ExternalCredits extends Context.Service<
  ExternalCredits,
  {
    readonly read: (input?: ExternalCreditsInput) => Effect.Effect<ExternalCreditsSnapshot>;
  }
>()("t3/usage/ExternalCredits") {}

const toPercent = (remaining: number, total: number) =>
  Math.min(100, Math.max(0, Math.round((remaining / total) * 100)));

const toCount = (value: number) => Math.max(0, Math.round(value));

function colabPlan(gpus: ReadonlyArray<string>) {
  if (gpus.includes("H100") || gpus.includes("G4")) {
    return { planLabel: ULTRA_PLAN, monthlyGrant: 2000 };
  }
  if (gpus.includes("A100")) return { planLabel: "Colab Pro+", monthlyGrant: 500 };
  if (gpus.includes("L4") || gpus.includes("T4")) {
    return { planLabel: "Colab Pro", monthlyGrant: 100 };
  }
  return { planLabel: undefined, monthlyGrant: 100 };
}

export function parseColabCcuInfoJson(raw: string): CreditReading | null {
  const info = Option.getOrNull(decodeColabCcuInfo(raw.replace(/^\s*\)\]\}'\s*/, "")));
  if (info === null) return null;
  const eligibleGpus = (info.eligibleGpus ?? []).map((gpu) => gpu.trim()).filter(Boolean);
  const { planLabel, monthlyGrant } = colabPlan(eligibleGpus);
  return {
    remaining: info.currentBalance,
    // Paid units roll over for 90 days, so the balance can exceed the grant; the bar stays full.
    total: monthlyGrant,
    remainingPercent: toPercent(info.currentBalance, monthlyGrant),
    ...(planLabel === undefined ? {} : { planLabel }),
    burnRateHourly: info.consumptionRateHourly ?? null,
    ...(info.assignmentsCount == null ? {} : { activeAssignments: toCount(info.assignmentsCount) }),
    eligibleGpus,
  };
}

export function parseColabUsageText(text: string): CreditReading | null {
  const read = (pattern: RegExp) => {
    const match = pattern.exec(text)?.[1];
    return match === undefined ? undefined : Number(match.replaceAll(",", ""));
  };
  const remaining = read(/Current balance:\s*(-?\d[\d,]*(?:\.\d+)?)/i);
  if (remaining === undefined) return null;
  const burnRateHourly = read(/Usage rate:\s*(\d[\d,]*(?:\.\d+)?)/i);
  const activeAssignments = read(/Active assignments:\s*(\d+)/i);
  return {
    remaining,
    ...(burnRateHourly === undefined ? {} : { burnRateHourly }),
    ...(activeAssignments === undefined ? {} : { activeAssignments }),
  };
}

function googleFlowPlan(tier: unknown, sku: unknown, serviceTier: unknown) {
  if (tier === 2 || serviceTier === 3 || sku === 3) return { planLabel: ULTRA_PLAN, total: 25_000 };
  if (tier === 1) return { planLabel: "Google AI Pro", total: 1000 };
  if (tier === 8) return { planLabel: "Google AI Plus", total: 200 };
  return undefined;
}

const finiteOrNull = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function parseProtoTimestamp(value: unknown): string | undefined {
  if (!Array.isArray(value)) return undefined;
  const seconds = finiteOrNull(value[0]);
  if (seconds === null) return undefined;
  const millis = seconds * 1000 + Math.round((finiteOrNull(value[1]) ?? 0) / 1e6);
  return Option.getOrUndefined(Option.map(DateTime.make(millis), DateTime.formatIso));
}

function findCreditsPayload(raw: string): ReadonlyArray<unknown> | null {
  // batchexecute frames each JSON chunk on its own line, between byte-count lines.
  for (const line of raw.split("\n")) {
    if (!line.trimStart().startsWith("[")) continue;
    for (const row of Option.getOrElse(decodeJsonArray(line), () => [])) {
      if (!Array.isArray(row) || row[0] !== "wrb.fr" || row[1] !== "nzlxg") continue;
      return Option.getOrNull(decodeJsonArray(row[2]));
    }
  }
  return null;
}

export function parseGoogleFlowBatchExecuteResponse(raw: string): CreditReading | null {
  const payload = findCreditsPayload(raw);
  if (payload === null) return null;
  const [totalRemaining, tier, sku, serviceTier, topUp, subscription, resetsAtTimestamp] = payload;
  const remaining = finiteOrNull(totalRemaining);
  if (remaining === null) return null;
  const plan = googleFlowPlan(tier, sku, serviceTier);
  const resetsAt = parseProtoTimestamp(resetsAtTimestamp);
  return {
    remaining,
    ...(plan === undefined
      ? {}
      : {
          ...plan,
          remainingPercent: toPercent(remaining, Math.max(plan.total, remaining)),
          windowDurationMins: MONTHLY_WINDOW_MINS,
        }),
    topUpRemaining: finiteOrNull(topUp),
    subscriptionRemaining: finiteOrNull(subscription),
    ...(resetsAt === undefined ? {} : { resetsAt }),
  };
}

// The CLI's own interpreter already has keychain access to its token, so this never prompts.
const COLAB_PYTHON_SCRIPT = `
from colab_cli import auth
session = auth.get_credentials(provider=auth.AuthProvider.OAUTH2)
response = session.get(
    "https://colab.research.google.com/tun/m/ccu-info?authuser=0",
    headers={"Accept": "application/json", "X-Colab-Client-Agent": "colab-cli"},
    timeout=10,
)
response.raise_for_status()
print(response.text.removeprefix(")]}'\\n"))
`;

// Runs inside the signed-in Flow tab, so the session tokens never leave the page.
const FLOW_PAGE_SCRIPT = String.raw`(() => {
  const source = Array.from(document.querySelectorAll("script:not([src])"), (s) => s.textContent).join("\n");
  const read = (pattern) => (source.match(pattern) || [])[1];
  const at = read(/"SNlM0e":"([^"]+)"/);
  const sid = read(/"FdrFJe":"([^"]+)"/);
  const bl = read(/"cfb2h":"([^"]+)"/);
  if (!at || !sid || !bl) return JSON.stringify({ status: 0, responseText: "" });
  const account = (location.pathname.match(/^\/u\/\d+(?=\/|$)/) || [""])[0];
  const query = new URLSearchParams({
    rpcids: "nzlxg",
    "source-path": location.pathname,
    bl,
    "f.sid": sid,
    hl: "en",
    _reqid: String(100000 + Math.floor(Math.random() * 900000)),
    rt: "c",
  });
  const request = new XMLHttpRequest();
  request.open("POST", account + "/_/AiSandboxAngularFrontend/data/batchexecute?" + query, false);
  request.setRequestHeader("X-Same-Domain", "1");
  request.setRequestHeader("Content-Type", "application/x-www-form-urlencoded;charset=UTF-8");
  const body = JSON.stringify([[["nzlxg", "[]", null, "generic"]]]);
  request.send("f.req=" + encodeURIComponent(body) + "&at=" + encodeURIComponent(at) + "&");
  return JSON.stringify({ status: request.status, responseText: request.responseText });
})()`;

// Activation policy 0 is a regular Dock app; headless automation Chromes share the bundle id.
const FLOW_JXA_SCRIPT = `
ObjC.import("AppKit");
function run() {
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier("com.google.Chrome").js;
  for (const app of apps.filter((a) => Number(a.activationPolicy) === 0)) {
    for (const window of Application(Number(app.processIdentifier)).windows()) {
      for (const tab of window.tabs()) {
        if (!/^https:\\/\\/flow\\.google\\.com(\\/|$)/.test(tab.url() || "")) continue;
        return tab.execute({ javascript: ${JSON.stringify(FLOW_PAGE_SCRIPT)} });
      }
    }
  }
  return "";
}
`;

const staleNote = (entry: ExternalCreditEntry, nowMs: number) => {
  if (entry.service === "colab") return "Cached · Colab CLI probe unavailable";
  const resetsAt = entry.resetsAt === undefined ? Option.none() : DateTime.make(entry.resetsAt);
  return Option.isSome(resetsAt) && DateTime.toEpochMillis(resetsAt.value) <= nowMs
    ? "Reset passed · open flow.google.com in Chrome to refresh"
    : "Cached · open flow.google.com in Chrome to refresh";
};

const withUltraGrantNote = (
  colab: ExternalCreditEntry,
  googleFlow: ExternalCreditEntry,
): ExternalCreditEntry =>
  colab.resetsAt === undefined &&
  colab.sourceNote === undefined &&
  colab.planLabel === ULTRA_PLAN &&
  googleFlow.planLabel === ULTRA_PLAN &&
  googleFlow.resetsAt !== undefined
    ? { ...colab, sourceNote: "2,000 CU/mo Ultra grant · rolls over 90d" }
    : colab;

interface MemoryCache {
  readonly generation: number;
  readonly expiresAtMs: number;
  readonly snapshot: ExternalCreditsSnapshot | null;
}

export const make = Effect.fn("ExternalCredits.make")(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const runner = yield* ProcessRunner.ProcessRunner;
  const config = yield* ServerConfig.ServerConfig;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const home = yield* HostProcess.HomeDirectory;
  const cachePath = path.join(config.baseDir, "external-credits-cache.json");
  const colabPython = path.join(home, ".local/share/uv/tools/google-colab-cli/bin/python");
  const colabBin = path.join(home, ".local/bin/colab");

  const exists = (filePath: string) =>
    fileSystem.exists(filePath).pipe(Effect.orElseSucceed(() => false));

  const runProbe = Effect.fn("ExternalCredits.runProbe")(function* (
    service: ExternalCreditServiceId,
    command: string,
    args: ReadonlyArray<string>,
    timeout: Duration.Duration,
  ) {
    const output = yield* runner
      .run({
        command,
        args,
        timeout,
        maxOutputBytes: MAX_OUTPUT_BYTES,
        // Closed stdin makes a signed-out Colab CLI fail instead of waiting for an auth code.
        stdin: "",
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logDebug("external credits probe failed", { service, errorTag: error._tag }).pipe(
            Effect.as(null),
          ),
        ),
      );
    if (output === null) return null;
    if (output.code !== 0) {
      yield* Effect.logDebug("external credits probe failed", { service, exitCode: output.code });
      return null;
    }
    return output.stdout;
  });

  const probeColab = Effect.fn("ExternalCredits.probeColab")(
    function* () {
      if (yield* exists(colabPython)) {
        // -I keeps modules in the server's working directory from shadowing the CLI's imports.
        const args = ["-I", "-c", COLAB_PYTHON_SCRIPT];
        const stdout = yield* runProbe("colab", colabPython, args, COLAB_TIMEOUT);
        const reading = stdout === null ? null : parseColabCcuInfoJson(stdout);
        if (reading !== null) return reading;
      }
      const command = (yield* exists(colabBin))
        ? colabBin
        : yield* resolveCommandPath("colab", { env }).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
            Effect.provideService(Path.Path, path),
          );
      if (command === null) return null;
      const stdout = yield* runProbe("colab", command, ["usage"], COLAB_TIMEOUT);
      return stdout === null ? null : parseColabUsageText(stdout);
    },
    // Clients drop the request after 15 seconds, so both attempts share one budget.
    Effect.timeoutOption(COLAB_TIMEOUT),
    Effect.map(Option.getOrNull),
  );

  const probeGoogleFlow = Effect.fn("ExternalCredits.probeGoogleFlow")(function* () {
    if (platform !== "darwin") return null;
    const args = ["-l", "JavaScript", "-e", FLOW_JXA_SCRIPT];
    const stdout = yield* runProbe("googleFlow", "/usr/bin/osascript", args, GOOGLE_FLOW_TIMEOUT);
    if (stdout === null) return null;
    const response = Option.getOrNull(decodeTabResponse(stdout));
    if (response === null || response.status !== 200) return null;
    return parseGoogleFlowBatchExecuteResponse(response.responseText);
  });

  const readDiskCache = Effect.fn("ExternalCredits.readDiskCache")(function* () {
    const empty: DiskCache = {};
    if (!(yield* exists(cachePath))) return empty;
    return yield* fileSystem.readFileString(cachePath).pipe(
      Effect.flatMap(decodeDiskCache),
      Effect.catchCause((cause) =>
        Effect.logWarning("failed to read external credits cache, ignoring", {
          errorTag: causeErrorTag(cause),
        }).pipe(Effect.as(empty)),
      ),
    );
  });

  const writeDiskCache = Effect.fn("ExternalCredits.writeDiskCache")(function* (cache: DiskCache) {
    yield* encodeDiskCache(cache).pipe(
      Effect.flatMap((contents) => writeFileStringAtomically({ filePath: cachePath, contents })),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.catchCause((cause) =>
        Effect.logWarning("failed to write external credits cache", {
          errorTag: causeErrorTag(cause),
        }),
      ),
    );
  });

  const refresh = Effect.fn("ExternalCredits.refresh")(function* () {
    const [colabReading, googleFlowReading] = yield* Effect.all([probeColab(), probeGoogleFlow()], {
      concurrency: "unbounded",
    });
    const now = yield* DateTime.now;
    const checkedAt = DateTime.formatIso(now);
    const cached = yield* readDiskCache();
    const known: DiskCache = {
      ...cached,
      ...(colabReading === null
        ? {}
        : { colab: { ...SERVICES.colab, ...colabReading, checkedAt } }),
      ...(googleFlowReading === null
        ? {}
        : { googleFlow: { ...SERVICES.googleFlow, ...googleFlowReading, checkedAt } }),
    };
    if (colabReading !== null || googleFlowReading !== null) yield* writeDiskCache(known);

    const toEntry = (service: ExternalCreditServiceId, live: boolean): ExternalCreditEntry => {
      const entry = known[service];
      if (entry === undefined) {
        return {
          ...SERVICES[service],
          remaining: null,
          checkedAt,
          unavailableReason: UNAVAILABLE_REASONS[service],
        };
      }
      return live
        ? entry
        : { ...entry, stale: true, sourceNote: staleNote(entry, DateTime.toEpochMillis(now)) };
    };
    const googleFlow = toEntry("googleFlow", googleFlowReading !== null);
    const colab = withUltraGrantNote(toEntry("colab", colabReading !== null), googleFlow);
    return { checkedAt, entries: [colab, googleFlow] } satisfies ExternalCreditsSnapshot;
  });

  const memory = yield* Ref.make<MemoryCache>({ generation: 0, expiresAtMs: 0, snapshot: null });
  const refreshLock = yield* Semaphore.make(1);

  const read = Effect.fn("ExternalCredits.read")(function* (input?: ExternalCreditsInput) {
    const { generation } = yield* Ref.get(memory);
    return yield* refreshLock.withPermits(1)(
      Effect.gen(function* () {
        const current = yield* Ref.get(memory);
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        // A forced read that waited on another caller's probe shares that result.
        const usable =
          input?.force === true ? current.generation !== generation : now < current.expiresAtMs;
        if (current.snapshot !== null && usable) return current.snapshot;
        const snapshot = yield* refresh();
        const finishedAt = DateTime.toEpochMillis(yield* DateTime.now);
        yield* Ref.set(memory, {
          generation: current.generation + 1,
          expiresAtMs: finishedAt + CACHE_TTL_MS,
          snapshot,
        });
        return snapshot;
      }),
    );
  });

  return ExternalCredits.of({ read });
});

export const layer = Layer.effect(ExternalCredits, make()).pipe(Layer.provide(ProcessRunner.layer));
