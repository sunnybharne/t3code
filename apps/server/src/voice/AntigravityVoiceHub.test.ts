import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as AntigravityVoiceHub from "./AntigravityVoiceHub.ts";

const encoder = new TextEncoder();

function makeMockSpawner(input: {
  readonly banner: string;
  readonly onSpawn?: (command: ChildProcess.StandardCommand) => void;
  readonly exitCode?: number;
  readonly immediateExit?: boolean;
}) {
  let nextPid = 4200;
  let closeCount = 0;

  const spawner = ChildProcessSpawner.make((command) =>
    Effect.gen(function* () {
      if (command._tag !== "StandardCommand") {
        return yield* Effect.die("Expected StandardCommand");
      }
      input.onSpawn?.(command);
      const pid = ChildProcessSpawner.ProcessId(nextPid++);
      const exitDeferred = yield* Deferred.make<ChildProcessSpawner.ExitCode>();
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          closeCount += 1;
        }).pipe(
          Effect.andThen(
            Deferred.succeed(exitDeferred, ChildProcessSpawner.ExitCode(0)).pipe(Effect.ignore),
          ),
        ),
      );
      if (input.immediateExit) {
        yield* Deferred.succeed(
          exitDeferred,
          ChildProcessSpawner.ExitCode(input.exitCode ?? 1),
        ).pipe(Effect.ignore);
      }
      const stdout = Stream.succeed(encoder.encode(input.banner));
      const stderr = Stream.empty;
      return ChildProcessSpawner.makeHandle({
        pid,
        exitCode: Deferred.await(exitDeferred),
        exitStatus: Effect.map(Deferred.await(exitDeferred), (code) => ({
          _tag: "Exited" as const,
          code,
        })),
        isRunning: Effect.map(Deferred.isDone(exitDeferred), (done) => !done),
        kill: () =>
          Deferred.succeed(exitDeferred, ChildProcessSpawner.ExitCode(0)).pipe(Effect.asVoid),
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout,
        stderr,
        all: stdout,
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );

  return {
    layer: Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, spawner),
    getCloseCount: () => closeCount,
  };
}

it.describe("AntigravityVoiceHub", () => {
  it("parses tokenized loopback hub URLs from ANSI-formatted agy output", () => {
    const raw =
      "\u001b[32m  Antigravity server is running.\u001b[0m\n" +
      "  ➜  Open in your browser:  \u001b[36mhttp://localhost:4499/#t=abc123def456\u001b[0m\n";
    assert.deepStrictEqual(AntigravityVoiceHub.parseAntigravityHubUrl(raw), {
      url: "http://localhost:4499/#t=abc123def456",
      port: 4499,
    });
  });

  it("ignores non-loopback URLs when parsing hub output", () => {
    assert.isNull(
      AntigravityVoiceHub.parseAntigravityHubUrl(
        "Open https://antigravity.google/docs or http://192.168.1.20:4400/#t=nope",
      ),
    );
  });

  it("orders controller workspace candidates with explicit cwd and scode-communicator first", () => {
    assert.deepStrictEqual(
      AntigravityVoiceHub.resolveControllerWorkspaceCandidates(
        "darwin",
        "/Users/sunny",
        { ANTIGRAVITY_VOICE_HUB_CWD: "/custom/voice" },
        "/explicit/cwd",
      ),
      [
        "/explicit/cwd",
        "/custom/voice",
        "/Users/sunny/code/scode-communicator",
        "/Users/sunny/scode-communicator",
        "/Users/sunny",
      ],
    );
  });

  it.effect("starts, reuses, restarts, and cleanly stops the managed agy --hub process", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tempDir = yield* fs.makeTempDirectoryScoped();
      const fakeAgy = `${tempDir}/agy`;
      yield* fs.writeFileString(fakeAgy, "#!/bin/sh\n");

      const spawnedArgs: string[][] = [];
      const mock = makeMockSpawner({
        banner: "Open in your browser: http://localhost:4455/#t=token123\n",
        onSpawn: (cmd) => {
          spawnedArgs.push([...cmd.args]);
        },
      });

      const envLayer = Layer.mergeAll(
        Layer.succeed(HostProcess.Platform, "darwin"),
        Layer.succeed(HostProcess.HomeDirectory, tempDir),
        Layer.succeed(HostProcess.Environment, {
          ANTIGRAVITY_CLI_PATH: fakeAgy,
          PATH: "/usr/bin:/bin",
        }),
        mock.layer,
      );

      yield* Effect.gen(function* () {
        const hub = yield* AntigravityVoiceHub.AntigravityVoiceHub;
        const initial = yield* hub.status;
        assert.strictEqual(initial.status, "stopped");

        const started = yield* hub.start({ cwd: tempDir });
        assert.strictEqual(started.status, "running");
        assert.strictEqual(started.url, "http://localhost:4455/#t=token123");
        assert.strictEqual(started.port, 4455);
        assert.strictEqual(spawnedArgs.length, 1);
        assert.strictEqual(spawnedArgs[0]?.[0], "--hub");

        // Second start without forceRestart reuses the live session.
        const reused = yield* hub.start({ cwd: tempDir });
        assert.strictEqual(reused.pid, started.pid);
        assert.strictEqual(spawnedArgs.length, 1);

        // forceRestart closes the prior scope and launches a fresh child.
        const restarted = yield* hub.start({ cwd: tempDir, forceRestart: true });
        assert.strictEqual(restarted.status, "running");
        assert.notStrictEqual(restarted.pid, started.pid);
        assert.strictEqual(spawnedArgs.length, 2);
        assert.strictEqual(mock.getCloseCount(), 1);

        const stopped = yield* hub.stop;
        assert.strictEqual(stopped.status, "stopped");
        assert.isNull(stopped.url);
        assert.strictEqual(mock.getCloseCount(), 2);
      }).pipe(Effect.provide(AntigravityVoiceHub.layer.pipe(Layer.provide(envLayer))));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("reports an error state when agy --hub exits immediately without printing a URL", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tempDir = yield* fs.makeTempDirectoryScoped();
      const fakeAgy = `${tempDir}/agy`;
      yield* fs.writeFileString(fakeAgy, "#!/bin/sh\n");

      const mock = makeMockSpawner({
        banner: "Error: not signed in to Antigravity\n",
        exitCode: 1,
        immediateExit: true,
      });

      const envLayer = Layer.mergeAll(
        Layer.succeed(HostProcess.Platform, "darwin"),
        Layer.succeed(HostProcess.HomeDirectory, tempDir),
        Layer.succeed(HostProcess.Environment, {
          ANTIGRAVITY_CLI_PATH: fakeAgy,
          PATH: "/usr/bin:/bin",
        }),
        mock.layer,
      );

      yield* Effect.gen(function* () {
        const hub = yield* AntigravityVoiceHub.AntigravityVoiceHub;
        const failed = yield* hub.start({ cwd: tempDir });
        assert.strictEqual(failed.status, "error");
        assert.isNull(failed.url);
        assert.include(failed.error ?? "", "not signed in to Antigravity");
      }).pipe(Effect.provide(AntigravityVoiceHub.layer.pipe(Layer.provide(envLayer))));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
