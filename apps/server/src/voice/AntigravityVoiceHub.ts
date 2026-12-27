import * as NodeNet from "node:net";
import {
  isLoopbackAntigravityHubUrl,
  type AntigravityVoiceHubStartInput,
  type AntigravityVoiceHubState,
} from "@t3tools/contracts/antigravityVoiceHub";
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

const STOPPED_STATE: AntigravityVoiceHubState = {
  status: "stopped",
  url: null,
  port: null,
  cwd: null,
  pid: null,
  error: null,
};

// Strip CSI/OSC terminal color escapes that `agy --hub` emits around the launch banner.
const ANSI_ESCAPE_PATTERN = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*(?:\u0007|\u001b\\)/g;
const HUB_URL_PATTERN = /http:\/\/(?:localhost|127\.0\.0\.1):(\d+)\/[^\s"'<>]*/g;

function stripAnsiEscapes(text: string): string {
  return text.replace(ANSI_ESCAPE_PATTERN, "");
}

export function parseAntigravityHubUrl(output: string): {
  readonly url: string;
  readonly port: number;
} | null {
  const cleaned = stripAnsiEscapes(output);
  let fallback: { readonly url: string; readonly port: number } | null = null;
  for (const match of cleaned.matchAll(HUB_URL_PATTERN)) {
    const rawUrl = match[0].replace(/[),.;]+$/, "");
    const port = Number.parseInt(match[1] ?? "", 10);
    if (!Number.isInteger(port) || port <= 0 || port > 65_535) continue;
    if (!isLoopbackAntigravityHubUrl(rawUrl)) continue;
    const candidate = { url: rawUrl, port };
    if (rawUrl.includes("#t=")) return candidate;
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
          ...(env.LOCALAPPDATA ? [`${env.LOCALAPPDATA}\\Programs\\antigravity`] : []),
          `${homeDir}\\.local\\bin`,
        ]
      : [`${homeDir}/.local/bin`, "/opt/homebrew/bin", "/usr/local/bin"];
  const currentEntries = (env[pathKey] ?? "").split(delimiter).filter(Boolean);
  const merged = [...new Set([...extraDirs, ...currentEntries])];
  return {
    ...env,
    [pathKey]: merged.join(delimiter),
  };
}

function resolveAntigravityCliCandidates(
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
): ReadonlyArray<string> {
  const candidates: string[] = [];
  const configured = env.ANTIGRAVITY_CLI_PATH?.trim();
  if (configured) candidates.push(configured);
  if (platform === "win32") {
    if (env.LOCALAPPDATA) {
      candidates.push(`${env.LOCALAPPDATA}\\Programs\\antigravity\\agy.exe`);
    }
    candidates.push(`${homeDir}\\.local\\bin\\agy.exe`);
  } else {
    candidates.push(`${homeDir}/.local/bin/agy`, "/opt/homebrew/bin/agy", "/usr/local/bin/agy");
  }
  return [...new Set(candidates)];
}

export function resolveControllerWorkspaceCandidates(
  platform: NodeJS.Platform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  preferredCwd?: string,
): ReadonlyArray<string> {
  const sep = platform === "win32" ? "\\" : "/";
  const candidates = [
    preferredCwd?.trim(),
    env.ANTIGRAVITY_VOICE_HUB_CWD?.trim(),
    `${homeDir}${sep}.sunnycode${sep}voice-commander`,
    homeDir,
  ].filter((value): value is string => Boolean(value && value.length > 0));
  return [...new Set(candidates)];
}

function summarizeFailureOutput(output: string, fallback: string): string {
  const cleaned = stripAnsiEscapes(output)
    .replace(/#t=[A-Za-z0-9_-]+/g, "#t=[redacted]")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return fallback;
  return cleaned.length > MAX_ERROR_EXCERPT_CHARS
    ? cleaned.slice(cleaned.length - MAX_ERROR_EXCERPT_CHARS)
    : cleaned;
}

function allocateLoopbackPort(): Effect.Effect<number | null> {
  return Effect.callback<number | null>((resume) => {
    const server = NodeNet.createServer();
    server.unref();
    server.once("error", () => {
      resume(Effect.succeed(null));
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address !== null ? address.port : null;
      server.close(() => {
        resume(Effect.succeed(port));
      });
    });
    return Effect.sync(() => {
      try {
        server.close();
      } catch {
        // Ignore already-closed server handles during interruption.
      }
    });
  });
}

interface ManagedHubSession {
  readonly id: number;
  readonly childScope: Scope.Closeable;
  readonly state: AntigravityVoiceHubState;
}

export class AntigravityVoiceHub extends Context.Service<
  AntigravityVoiceHub,
  {
    readonly status: Effect.Effect<AntigravityVoiceHubState>;
    readonly start: (
      input?: AntigravityVoiceHubStartInput,
    ) => Effect.Effect<AntigravityVoiceHubState>;
    readonly stop: Effect.Effect<AntigravityVoiceHubState>;
  }
>()("t3/voice/AntigravityVoiceHub") {}

const make = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const homeDir = yield* HostProcess.HomeDirectory;
  const baseEnv = yield* HostProcess.Environment;

  const lock = yield* Semaphore.make(1);
  const stateRef = yield* Ref.make<AntigravityVoiceHubState>(STOPPED_STATE);
  const sessionRef = yield* Ref.make<ManagedHubSession | null>(null);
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

  const resolveCliCommand = Effect.fn("AntigravityVoiceHub.resolveCliCommand")(function* (
    env: NodeJS.ProcessEnv,
  ) {
    for (const candidate of resolveAntigravityCliCandidates(platform, homeDir, env)) {
      if (yield* pathExistsAsFile(candidate)) return candidate;
    }
    const resolved = yield* resolveCommandPath(platform === "win32" ? "agy.exe" : "agy", {
      env,
    }).pipe(
      Effect.provideService(FileSystem.FileSystem, fileSystem),
      Effect.provideService(Path.Path, path),
      Effect.orElseSucceed(() => null),
    );
    if (resolved) return resolved;
    return null;
  });

  const resolveWorkspaceDir = Effect.fn("AntigravityVoiceHub.resolveWorkspaceDir")(function* (
    env: NodeJS.ProcessEnv,
    preferredCwd?: string,
  ) {
    for (const candidate of resolveControllerWorkspaceCandidates(
      platform,
      homeDir,
      env,
      preferredCwd,
    )) {
      if (yield* pathExistsAsDirectory(candidate)) return path.resolve(candidate);
    }
    return homeDir;
  });

  const stopLocked = Effect.fn("AntigravityVoiceHub.stopLocked")(function* () {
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

  const stop = Effect.fn("AntigravityVoiceHub.stop")(function* () {
    return yield* lock.withPermit(stopLocked());
  });

  const start = Effect.fn("AntigravityVoiceHub.start")(function* (
    input: AntigravityVoiceHubStartInput = {},
  ) {
    return yield* lock.withPermit(
      Effect.gen(function* () {
        const existing = yield* Ref.get(sessionRef);
        if (existing !== null && !input.forceRestart && existing.state.status === "running") {
          return existing.state;
        }
        if (existing !== null) {
          yield* stopLocked();
        }

        const childEnv = buildAugmentedProcessEnv(platform, homeDir, baseEnv);
        const cliCommand = yield* resolveCliCommand(childEnv);
        const cwd = yield* resolveWorkspaceDir(childEnv, input.cwd);
        if (!cliCommand) {
          const errorState: AntigravityVoiceHubState = {
            status: "error",
            url: null,
            port: null,
            cwd,
            pid: null,
            error:
              "Antigravity CLI (`agy`) was not found on this machine. Install `agy` or set ANTIGRAVITY_CLI_PATH.",
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const port = yield* allocateLoopbackPort();
        if (port === null) {
          const errorState: AntigravityVoiceHubState = {
            status: "error",
            url: null,
            port: null,
            cwd,
            pid: null,
            error: "Could not allocate a free localhost port for Antigravity Voice Hub.",
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const sessionId = yield* Ref.getAndUpdate(nextSessionIdRef, (n) => n + 1);
        yield* Ref.set(stateRef, {
          status: "starting",
          url: null,
          port,
          cwd,
          pid: null,
          error: null,
        });

        const childScope = yield* Scope.make();
        const spawned = yield* spawner
          .spawn(
            ChildProcess.make(cliCommand, ["--hub", `--hub-port=${port}`], {
              cwd,
              env: childEnv,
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
          yield* Effect.logWarning("Failed to spawn Antigravity Voice Hub", {
            cwd,
            port,
            cause: spawned.cause,
          });
          const errorState: AntigravityVoiceHubState = {
            status: "error",
            url: null,
            port: null,
            cwd,
            pid: null,
            error: "Failed to launch `agy --hub`.",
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
              const parsed = parseAntigravityHubUrl(combined);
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
                `Antigravity Voice Hub exited with code ${code}.`,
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
                    const nextState: AntigravityVoiceHubState =
                      code === 0
                        ? STOPPED_STATE
                        : {
                            status: "error",
                            url: null,
                            port: null,
                            cwd,
                            pid: null,
                            error: message,
                          };
                    yield* Ref.set(stateRef, nextState);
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
          const errorState: AntigravityVoiceHubState = {
            status: "error",
            url: null,
            port: null,
            cwd,
            pid: null,
            error: summarizeFailureOutput(
              buffered,
              "Timed out waiting for Antigravity Voice Hub to start.",
            ),
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        if (!readyResult.value.ok) {
          yield* Scope.close(childScope, Exit.void).pipe(Effect.ignore);
          const errorState: AntigravityVoiceHubState = {
            status: "error",
            url: null,
            port: null,
            cwd,
            pid: null,
            error: readyResult.value.error,
          };
          yield* Ref.set(stateRef, errorState);
          return errorState;
        }

        const runningState: AntigravityVoiceHubState = {
          status: "running",
          url: readyResult.value.url,
          port: readyResult.value.port,
          cwd,
          pid: Number.isSafeInteger(pid) && pid >= 0 ? pid : null,
          error: null,
        };
        committed = true;
        yield* Ref.set(sessionRef, { id: sessionId, childScope, state: runningState });
        yield* Ref.set(stateRef, runningState);
        yield* Effect.logInfo("Antigravity Voice Hub started", {
          port: runningState.port,
          pid: runningState.pid,
          cwd: runningState.cwd,
        });
        return runningState;
      }),
    );
  });

  return AntigravityVoiceHub.of({
    status,
    start,
    stop: stop(),
  });
});

export const layer = Layer.effect(AntigravityVoiceHub, make);
