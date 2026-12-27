import {
  isLoopbackPaplibaWorkbenchUrl,
  type PaplibaWorkbenchStartInput,
  type PaplibaWorkbenchState,
} from "@t3tools/contracts/paplibaWorkbench";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveCommandPath } from "@t3tools/shared/shell";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

const STARTUP_TIMEOUT = Duration.seconds(25);
const MAX_OUTPUT_BUFFER_CHARS = 8_192;
const MAX_ERROR_EXCERPT_CHARS = 400;

const STOPPED_STATE: PaplibaWorkbenchState = {
  status: "stopped",
  url: null,
  port: null,
  workspaceDir: null,
  pid: null,
  error: null,
};

// Strip CSI/OSC terminal color escapes in case stdout includes ANSI styling.
const ANSI_ESCAPE_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;
const WORKBENCH_URL_PATTERN = /http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\/[^\s"'<>]*/g;

function stripAnsiEscapes(text: string): string {
  return text.replace(ANSI_ESCAPE_PATTERN, "");
}

export function parsePaplibaWorkbenchUrl(output: string): {
  readonly url: string;
  readonly port: number;
} | null {
  const cleaned = stripAnsiEscapes(output);
  let fallback: { readonly url: string; readonly port: number } | null = null;
  for (const match of cleaned.matchAll(WORKBENCH_URL_PATTERN)) {
    const rawUrl = match[0].replace(/[),.;]+$/, "");
    const port = Number.parseInt(match[1] ?? "", 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65_535) continue;
    if (!isLoopbackPaplibaWorkbenchUrl(rawUrl)) continue;
    const candidate = { url: rawUrl, port };
    if (rawUrl.includes("#token=")) return candidate;
    fallback ??= candidate;
  }
  return fallback;
}

function buildAugmentedProcessEnv(
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const pathKey =
    platform === "win32"
      ? (Object.keys(env).find((key) => key.toLowerCase() === "path") ?? "Path")
      : "PATH";
  const delimiter = platform === "win32" ? ";" : ":";
  const extraDirs =
    platform === "win32"
      ? [
          ...(env.LOCALAPPDATA ? [`${env.LOCALAPPDATA}\\vite-plus\\bin`] : []),
          `${homeDir}\\.local\\bin`,
          "C:\\Program Files\\nodejs",
        ]
      : [
          `${homeDir}/.local/share/vite-plus/bin`,
          `${homeDir}/.local/bin`,
          "/opt/homebrew/bin",
          "/usr/local/bin",
        ];
  const currentEntries = (env[pathKey] ?? "").split(delimiter).filter(Boolean);
  const merged = [...new Set([...extraDirs, ...currentEntries])];
  const nextEnv: NodeJS.ProcessEnv = {
    ...env,
    [pathKey]: merged.join(delimiter),
  };
  delete nextEnv.ELECTRON_RUN_AS_NODE;
  return nextEnv;
}

export function resolvePaplibaWorkbenchRepoCandidates(
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  configuredRepoDirs: ReadonlyArray<string> = [],
): ReadonlyArray<string> {
  const sep = platform === "win32" ? "\\" : "/";
  const candidates = [
    env.PAPLIBA_WORKBENCH_REPO?.trim(),
    ...configuredRepoDirs.map((dir) => dir.trim()),
    `${homeDir}${sep}code${sep}papliba-workbench`,
    `${homeDir}${sep}papliba-workbench`,
  ].filter((value): value is string => Boolean(value && value.length > 0));
  return [...new Set(candidates)];
}

function resolveNodeCandidates(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  configuredCommands: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const candidates: string[] = [];
  const explicit = env.PAPLIBA_WORKBENCH_NODE?.trim();
  if (explicit) candidates.push(explicit);
  for (const cmd of configuredCommands) {
    const trimmed = cmd.trim();
    if (trimmed) candidates.push(trimmed);
  }
  if (platform === "win32") {
    candidates.push("C:\\Program Files\\nodejs\\node.exe");
  } else {
    candidates.push("/opt/homebrew/bin/node", "/usr/local/bin/node");
  }
  return [...new Set(candidates)];
}

function extractMcpConfigHints(
  rawJson: string,
  path: Path.Path,
): { readonly commands: ReadonlyArray<string>; readonly repoDirs: ReadonlyArray<string> } {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object") return { commands: [], repoDirs: [] };
    const servers = (parsed as { readonly mcpServers?: unknown }).mcpServers;
    if (!servers || typeof servers !== "object") return { commands: [], repoDirs: [] };
    const entry = (servers as Record<string, unknown>)["papliba-workbench"];
    if (!entry || typeof entry !== "object") return { commands: [], repoDirs: [] };

    const commands: string[] = [];
    const repoDirs: string[] = [];
    const rawCommand = (entry as { readonly command?: unknown }).command;
    if (typeof rawCommand === "string" && rawCommand.trim()) {
      commands.push(rawCommand.trim());
    }
    const rawArgs = (entry as { readonly args?: unknown }).args;
    if (Array.isArray(rawArgs)) {
      for (const arg of rawArgs) {
        if (typeof arg !== "string" || !arg.trim()) continue;
        const normalized = arg.replaceAll("\\", "/");
        if (
          normalized.endsWith("/mcp/server.mjs") ||
          normalized.endsWith("/t3-code/mcp-server.mjs") ||
          normalized.endsWith("/t3-code/dev.mjs")
        ) {
          repoDirs.push(path.dirname(path.dirname(arg.trim())));
        }
      }
    }
    return { commands, repoDirs };
  } catch {
    return { commands: [], repoDirs: [] };
  }
}

function summarizeFailureOutput(output: string, fallback: string): string {
  const cleaned = stripAnsiEscapes(output)
    .replace(/#token=[A-Za-z0-9_-]+/g, "#token=[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return fallback;
  return cleaned.length > MAX_ERROR_EXCERPT_CHARS
    ? cleaned.slice(cleaned.length - MAX_ERROR_EXCERPT_CHARS)
    : cleaned;
}

interface ManagedWorkbenchSession {
  readonly id: number;
  readonly childScope: Scope.Closeable;
  readonly state: PaplibaWorkbenchState;
}

export class PaplibaWorkbenchService extends Context.Service<
  PaplibaWorkbenchService,
  {
    readonly status: Effect.Effect<PaplibaWorkbenchState>;
    readonly start: (input?: PaplibaWorkbenchStartInput) => Effect.Effect<PaplibaWorkbenchState>;
    readonly stop: Effect.Effect<PaplibaWorkbenchState>;
  }
>()("t3/workbench/PaplibaWorkbenchService") {}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const homeDir = yield* HostProcess.HomeDirectory;
  const baseEnv = yield* HostProcess.Environment;

  const lock = yield* Semaphore.make(1);
  const stateRef = yield* Ref.make<PaplibaWorkbenchState>(STOPPED_STATE);
  const sessionRef = yield* Ref.make<ManagedWorkbenchSession | null>(null);
  const nextSessionIdRef = yield* Ref.make(1);

  const pathExistsAsFile = (candidate: string) =>
    fileSystem.stat(candidate).pipe(
      Effect.map((info) => info.type === "File"),
      Effect.orElseSucceed(() => false),
    );

  const pathExistsAsDirectory = (candidate: string) =>
    fileSystem.stat(candidate).pipe(
      Effect.map((info) => info.type === "Directory"),
      Effect.orElseSucceed(() => false),
    );

  const readSettingsHints = Effect.fn("PaplibaWorkbenchService.readSettingsHints")(function* () {
    const settingsPaths = [
      path.join(homeDir, ".sunnycode", "userdata", "settings.json"),
      path.join(homeDir, ".t3", "userdata", "settings.json"),
    ];
    const commands: string[] = [];
    const repoDirs: string[] = [];
    for (const settingsPath of settingsPaths) {
      const content = yield* fileSystem
        .readFileString(settingsPath)
        .pipe(Effect.orElseSucceed(() => null));
      if (!content) continue;
      const hints = extractMcpConfigHints(content, path);
      commands.push(...hints.commands);
      repoDirs.push(...hints.repoDirs);
    }
    return { commands, repoDirs };
  });

  const resolveWorkbenchRepo = Effect.fn("PaplibaWorkbenchService.resolveWorkbenchRepo")(function* (
    env: NodeJS.ProcessEnv,
    configuredRepoDirs: ReadonlyArray<string>,
  ) {
    for (const candidate of resolvePaplibaWorkbenchRepoCandidates(
      platform,
      homeDir,
      env,
      configuredRepoDirs,
    )) {
      const devScript = path.join(candidate, "t3-code", "dev.mjs");
      if (yield* pathExistsAsFile(devScript)) {
        return { repoDir: path.resolve(candidate), devScript: path.resolve(devScript) };
      }
    }
    return null;
  });

  const resolveNodeCommand = Effect.fn("PaplibaWorkbenchService.resolveNodeCommand")(function* (
    env: NodeJS.ProcessEnv,
    configuredCommands: ReadonlyArray<string>,
  ) {
    for (const candidate of resolveNodeCandidates(platform, env, configuredCommands)) {
      if (yield* pathExistsAsFile(candidate)) {
        return { command: candidate, useElectronAsNode: false };
      }
    }
    const resolved = yield* resolveCommandPath(platform === "win32" ? "node.exe" : "node", {
      env,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.provideService(HostProcess.Platform, platform),
      Effect.provideService(HostProcess.Environment, env),
      Effect.orElseSucceed(() => null),
    );
    if (resolved) {
      return { command: resolved, useElectronAsNode: false };
    }
    if (process.execPath && (yield* pathExistsAsFile(process.execPath))) {
      return { command: process.execPath, useElectronAsNode: true };
    }
    return null;
  });

  const resolveWorkspaceDir = Effect.fn("PaplibaWorkbenchService.resolveWorkspaceDir")(function* (
    env: NodeJS.ProcessEnv,
    preferredWorkspaceDir: string | undefined,
    fallbackRepoDir: string | null,
  ) {
    const candidates = [
      preferredWorkspaceDir?.trim(),
      env.PAPLIBA_WORKBENCH_DIR?.trim(),
      fallbackRepoDir ?? undefined,
      homeDir,
    ].filter((value): value is string => Boolean(value && value.length > 0));
    for (const candidate of candidates) {
      if (yield* pathExistsAsDirectory(candidate)) {
        return path.resolve(candidate);
      }
    }
    return homeDir;
  });

  const stopLocked = Effect.fn("PaplibaWorkbenchService.stopLocked")(function* () {
    const active = yield* Ref.getAndSet(sessionRef, null);
    if (active !== null) {
      yield* Scope.close(active.childScope, Exit.void).pipe(Effect.ignore);
    }
    yield* Ref.set(stateRef, STOPPED_STATE);
    return STOPPED_STATE;
  });

  yield* Effect.addFinalizer(() =>
    lock.withPermit(stopLocked()).pipe(Effect.asVoid, Effect.ignore),
  );

  const status = Ref.get(stateRef);

  const stop = Effect.fn("PaplibaWorkbenchService.stop")(function* () {
    return yield* lock.withPermit(stopLocked());
  });

  const start = Effect.fn("PaplibaWorkbenchService.start")(function* (
    input: PaplibaWorkbenchStartInput = {},
  ) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const childEnv = buildAugmentedProcessEnv(platform, homeDir, baseEnv);
        const hints = yield* readSettingsHints();
        const repoInfo = yield* resolveWorkbenchRepo(childEnv, hints.repoDirs);
        const workspaceDir = yield* resolveWorkspaceDir(
          childEnv,
          input.workspaceDir,
          repoInfo?.repoDir ?? null,
        );

        const existing = yield* Ref.get(sessionRef);
        if (
          existing !== null &&
          !input.forceRestart &&
          existing.state.status === "running" &&
          existing.state.workspaceDir === workspaceDir
        ) {
          return existing.state;
        }
        if (existing !== null) {
          yield* stopLocked();
        }

        if (!repoInfo) {
          const errorState: PaplibaWorkbenchState = {
            status: "error",
            url: null,
            port: null,
            workspaceDir,
            pid: null,
            error:
              "Papliba Workbench repository (`t3-code/dev.mjs`) was not found. Clone it to `~/code/papliba-workbench` or set PAPLIBA_WORKBENCH_REPO.",
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const nodeInfo = yield* resolveNodeCommand(childEnv, hints.commands);
        if (!nodeInfo) {
          const errorState: PaplibaWorkbenchState = {
            status: "error",
            url: null,
            port: null,
            workspaceDir,
            pid: null,
            error:
              "Node.js runtime was not found on this machine. Install Node.js >= 20 or set PAPLIBA_WORKBENCH_NODE.",
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const spawnEnv: NodeJS.ProcessEnv = nodeInfo.useElectronAsNode
          ? { ...childEnv, ELECTRON_RUN_AS_NODE: "1" }
          : childEnv;

        const sessionId = yield* Ref.getAndUpdate(nextSessionIdRef, (n) => n + 1);
        yield* Ref.set(stateRef, {
          status: "starting",
          url: null,
          port: null,
          workspaceDir,
          pid: null,
          error: null,
        });

        const childScope = yield* Scope.make();
        const spawned = yield* spawner
          .spawn(
            ChildProcess.make(nodeInfo.command, [repoInfo.devScript, workspaceDir], {
              cwd: repoInfo.repoDir,
              env: spawnEnv,
              extendEnv: false,
              detached: false,
              shell: false,
              stdin: "ignore",
              stdout: "pipe",
              stderr: "pipe",
            }),
          )
          .pipe(
            Scope.provide(childScope),
            Effect.map((child) => ({ ok: true as const, child })),
            Effect.catch((cause) => Effect.succeed({ ok: false as const, cause })),
          );

        if (!spawned.ok) {
          yield* Scope.close(childScope, Exit.void).pipe(Effect.ignore);
          yield* Effect.logWarning("Failed to spawn Papliba Workbench", {
            workspaceDir,
            cause: spawned.cause,
          });
          const errorState: PaplibaWorkbenchState = {
            status: "error",
            url: null,
            port: null,
            workspaceDir,
            pid: null,
            error: "Failed to launch Papliba Workbench (`t3-code/dev.mjs`).",
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const child = spawned.child;
        const pid = Number(child.pid);
        const outputRef = yield* Ref.make("");
        const readyDeferred = yield* Deferred.make<
          | { readonly ok: true; readonly url: string; readonly port: number }
          | { readonly ok: false; readonly error: string }
        >();

        yield* Stream.merge(child.stdout, child.stderr).pipe(
          Stream.decodeText(),
          Stream.runForEach((chunk) =>
            Effect.gen(function* () {
              const combined = yield* Ref.updateAndGet(outputRef, (previous) => {
                const next = previous + chunk;
                return next.length > MAX_OUTPUT_BUFFER_CHARS
                  ? next.slice(next.length - MAX_OUTPUT_BUFFER_CHARS)
                  : next;
              });
              const parsed = parsePaplibaWorkbenchUrl(combined);
              if (parsed !== null) {
                yield* Deferred.succeed(readyDeferred, {
                  ok: true,
                  url: parsed.url,
                  port: parsed.port,
                }).pipe(Effect.ignore);
              }
            }),
          ),
          Effect.ignore,
          Effect.forkIn(childScope),
        );

        yield* child.exitCode.pipe(
          Effect.flatMap((exitCode) =>
            Effect.gen(function* () {
              const code = Number(exitCode);
              const buffered = yield* Ref.get(outputRef);
              const message = summarizeFailureOutput(
                buffered,
                `Papliba Workbench exited with code ${code}.`,
              );
              yield* Deferred.succeed(readyDeferred, {
                ok: false,
                error: message,
              }).pipe(Effect.ignore);

              yield* lock.withPermit(
                Effect.gen(function* () {
                  const active = yield* Ref.get(sessionRef);
                  if (active?.id === sessionId) {
                    yield* Ref.set(sessionRef, null);
                    yield* Ref.set(
                      stateRef,
                      code === 0
                        ? STOPPED_STATE
                        : ({
                            status: "error",
                            url: null,
                            port: null,
                            workspaceDir,
                            pid: null,
                            error: message,
                          } satisfies PaplibaWorkbenchState),
                    );
                  }
                }),
              );
            }),
          ),
          Effect.ignore,
          Effect.forkIn(childScope),
        );

        let committed = false;
        const readyResult = yield* Deferred.await(readyDeferred).pipe(
          Effect.timeoutOption(STARTUP_TIMEOUT),
          Effect.onInterrupt(() =>
            committed
              ? Effect.void
              : Scope.close(childScope, Exit.void).pipe(
                  Effect.andThen(Ref.set(stateRef, STOPPED_STATE)),
                  Effect.ignore,
                ),
          ),
        );

        if (Option.isNone(readyResult)) {
          const buffered = yield* Ref.get(outputRef);
          yield* Scope.close(childScope, Exit.void).pipe(Effect.ignore);
          const errorState: PaplibaWorkbenchState = {
            status: "error",
            url: null,
            port: null,
            workspaceDir,
            pid: null,
            error: summarizeFailureOutput(
              buffered,
              "Timed out waiting for Papliba Workbench to start.",
            ),
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        if (!readyResult.value.ok) {
          yield* Scope.close(childScope, Exit.void).pipe(Effect.ignore);
          const errorState: PaplibaWorkbenchState = {
            status: "error",
            url: null,
            port: null,
            workspaceDir,
            pid: null,
            error: readyResult.value.error,
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const runningState: PaplibaWorkbenchState = {
          status: "running",
          url: readyResult.value.url,
          port: readyResult.value.port,
          workspaceDir,
          pid: Number.isSafeInteger(pid) && pid >= 0 ? pid : null,
          error: null,
        };
        committed = true;
        yield* Ref.set(sessionRef, { id: sessionId, childScope, state: runningState });
        yield* Ref.set(stateRef, runningState);
        yield* Effect.logInfo("Papliba Workbench started", {
          port: runningState.port,
          pid: runningState.pid,
          workspaceDir: runningState.workspaceDir,
        });
        return runningState;
      }),
    );
  });

  return PaplibaWorkbenchService.of({
    status,
    start,
    stop: stop(),
  });
});

export const layer = Layer.effect(PaplibaWorkbenchService, make);
