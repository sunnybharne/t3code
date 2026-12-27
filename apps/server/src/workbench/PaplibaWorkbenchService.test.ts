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

import * as PaplibaWorkbenchService from "./PaplibaWorkbenchService.ts";

const encoder = new TextEncoder();

function makeMockSpawner(input: {
  readonly banner: string;
  readonly onSpawn?: (command: ChildProcess.StandardCommand) => void;
  readonly exitCode?: number;
  readonly immediateExit?: boolean;
}) {
  let nextPid = 6100;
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

it.describe("PaplibaWorkbenchService", () => {
  it("parses tokenized loopback workbench URLs from t3-code/dev.mjs output", () => {
    const raw =
      "Papliba Workbench v0.5.0 (T3 Code host)\n" +
      "URL:       http://127.0.0.1:53124/#token=deadbeef01234567\n" +
      "Host:      Sunny Code\n";
    assert.deepStrictEqual(PaplibaWorkbenchService.parsePaplibaWorkbenchUrl(raw), {
      url: "http://127.0.0.1:53124/#token=deadbeef01234567",
      port: 53124,
    });
  });

  it("ignores non-loopback URLs when parsing workbench output", () => {
    assert.isNull(
      PaplibaWorkbenchService.parsePaplibaWorkbenchUrl(
        "Docs: https://papliba.com/docs/ or http://192.168.1.20:4400/#token=nope",
      ),
    );
  });

  it("orders repo candidates with env override and configured MCP hints first", () => {
    assert.deepStrictEqual(
      PaplibaWorkbenchService.resolvePaplibaWorkbenchRepoCandidates(
        "darwin",
        "/Users/sunny",
        { PAPLIBA_WORKBENCH_REPO: "/custom/workbench" },
        ["/configured/papliba-workbench"],
      ),
      [
        "/custom/workbench",
        "/configured/papliba-workbench",
        "/Users/sunny/code/papliba-workbench",
        "/Users/sunny/papliba-workbench",
      ],
    );
  });

  it.effect(
    "starts, reuses for same workspace, switches workspace, restarts, and stops cleanly",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const tempDir = yield* fs.makeTempDirectoryScoped();
        const repoDir = `${tempDir}/papliba-workbench`;
        const workspaceA = `${tempDir}/project-a`;
        const workspaceB = `${tempDir}/project-b`;
        const fakeNode = `${tempDir}/node`;
        yield* fs.makeDirectory(`${repoDir}/t3-code`, { recursive: true });
        yield* fs.makeDirectory(workspaceA, { recursive: true });
        yield* fs.makeDirectory(workspaceB, { recursive: true });
        yield* fs.writeFileString(`${repoDir}/t3-code/dev.mjs`, "// mock\n");
        yield* fs.writeFileString(fakeNode, "#!/bin/sh\n");

        const spawnedArgs: string[][] = [];
        const mock = makeMockSpawner({
          banner: "URL:       http://127.0.0.1:51234/#token=abc123def456\n",
          onSpawn: (cmd) => {
            spawnedArgs.push(cmd.args.map(String));
          },
        });

        const envLayer = Layer.mergeAll(
          Layer.succeed(HostProcess.Platform, "darwin"),
          Layer.succeed(HostProcess.HomeDirectory, tempDir),
          Layer.succeed(HostProcess.Environment, {
            PAPLIBA_WORKBENCH_REPO: repoDir,
            PAPLIBA_WORKBENCH_NODE: fakeNode,
            PATH: "/usr/bin:/bin",
          }),
          mock.layer,
        );

        yield* Effect.gen(function* () {
          const workbench = yield* PaplibaWorkbenchService.PaplibaWorkbenchService;
          const initial = yield* workbench.status;
          assert.strictEqual(initial.status, "stopped");

          const started = yield* workbench.start({ workspaceDir: workspaceA });
          assert.strictEqual(started.status, "running");
          assert.strictEqual(started.url, "http://127.0.0.1:51234/#token=abc123def456");
          assert.strictEqual(started.port, 51234);
          assert.strictEqual(spawnedArgs.length, 1);

          // Same workspace without forceRestart reuses the live session.
          const reused = yield* workbench.start({ workspaceDir: workspaceA });
          assert.strictEqual(reused.pid, started.pid);
          assert.strictEqual(spawnedArgs.length, 1);

          // Switching workspace closes the prior session and starts on the new repo.
          const switched = yield* workbench.start({ workspaceDir: workspaceB });
          assert.strictEqual(switched.status, "running");
          assert.notStrictEqual(switched.pid, started.pid);
          assert.strictEqual(spawnedArgs.length, 2);
          assert.strictEqual(mock.getCloseCount(), 1);

          // forceRestart restarts even on the same workspace.
          const restarted = yield* workbench.start({
            workspaceDir: workspaceB,
            forceRestart: true,
          });
          assert.strictEqual(restarted.status, "running");
          assert.notStrictEqual(restarted.pid, switched.pid);
          assert.strictEqual(spawnedArgs.length, 3);
          assert.strictEqual(mock.getCloseCount(), 2);

          const stopped = yield* workbench.stop;
          assert.strictEqual(stopped.status, "stopped");
          assert.isNull(stopped.url);
          assert.strictEqual(mock.getCloseCount(), 3);
        }).pipe(Effect.provide(PaplibaWorkbenchService.layer.pipe(Layer.provide(envLayer))));
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect("redacts workbench auth tokens when dev.mjs exits with an error", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const tempDir = yield* fs.makeTempDirectoryScoped();
      const repoDir = `${tempDir}/papliba-workbench`;
      const fakeNode = `${tempDir}/node`;
      yield* fs.makeDirectory(`${repoDir}/t3-code`, { recursive: true });
      yield* fs.writeFileString(`${repoDir}/t3-code/dev.mjs`, "// mock\n");
      yield* fs.writeFileString(fakeNode, "#!/bin/sh\n");

      const mock = makeMockSpawner({
        banner: "Fatal error near #token=secretvalue123456\n",
        exitCode: 1,
        immediateExit: true,
      });

      const envLayer = Layer.mergeAll(
        Layer.succeed(HostProcess.Platform, "darwin"),
        Layer.succeed(HostProcess.HomeDirectory, tempDir),
        Layer.succeed(HostProcess.Environment, {
          PAPLIBA_WORKBENCH_REPO: repoDir,
          PAPLIBA_WORKBENCH_NODE: fakeNode,
          PATH: "/usr/bin:/bin",
        }),
        mock.layer,
      );

      yield* Effect.gen(function* () {
        const workbench = yield* PaplibaWorkbenchService.PaplibaWorkbenchService;
        const failed = yield* workbench.start({ workspaceDir: tempDir });
        assert.strictEqual(failed.status, "error");
        assert.isNull(failed.url);
        assert.include(failed.error ?? "", "#token=[redacted]");
        assert.notInclude(failed.error ?? "", "secretvalue123456");
      }).pipe(Effect.provide(PaplibaWorkbenchService.layer.pipe(Layer.provide(envLayer))));
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
