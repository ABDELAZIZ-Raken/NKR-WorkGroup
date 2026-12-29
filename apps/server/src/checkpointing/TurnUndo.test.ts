// @effect-diagnostics nodeBuiltinImport:off
import { execFileSync } from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { CheckpointScopeId, RunId, ThreadId, type VcsError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import {
  checkpointRefForScopeOrdinal,
  turnRefsForScopeOrdinal,
} from "../orchestration-v2/CheckpointService.ts";
import type { ProjectionCheckpointContext } from "../orchestration-v2/ProjectionStore.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as CheckpointStore from "./CheckpointStore.ts";
import * as TurnUndo from "./TurnUndo.ts";

const threadId = ThreadId.make("thread-undo");
const scopeId = CheckpointScopeId.make("scope-undo");
const layerNode = Layer.mergeAll(NodeServices.layer, NodeCrypto.layer);
const layerStore = CheckpointStore.layer.pipe(
  Layer.provideMerge(VcsDriverRegistry.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "nkr-undo-" })),
  Layer.provideMerge(layerNode),
);

/** A project folder, the messages sent in it, and the service reading them. */
const withProject = <A, E>(
  body: (project: {
    readonly write: (file: string, content: string | Uint8Array) => void;
    readonly read: (file: string) => Buffer;
    readonly exists: (file: string) => boolean;
    readonly git: (...args: ReadonlyArray<string>) => string;
    /** One message: its start snapshot, what the agent does, its end checkpoint. */
    readonly turn: (work: () => void) => Effect.Effect<void, VcsError>;
    readonly setStatus: (turnCount: number, status: string) => void;
    readonly undo: TurnUndo.TurnUndo["Service"];
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const cwd = yield* Effect.acquireRelease(
      Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "nkr-undo-"))),
      (folder) =>
        Effect.sync(() => NodeFS.rmSync(folder, { recursive: true, force: true, maxRetries: 5 })),
    );
    const git = (...args: ReadonlyArray<string>) =>
      execFileSync("git", args, { cwd, encoding: "utf8" });
    git("init");
    git("config", "user.email", "test@test.com");
    git("config", "user.name", "Test");
    // Git for Windows' default, where files on disk and in Git end their lines differently.
    git("config", "core.autocrlf", "true");
    const write = (file: string, content: string | Uint8Array) =>
      NodeFS.writeFileSync(NodePath.join(cwd, file), content);
    write("page.txt", "un\r\ndeux\r\ntrois\r\nquatre\r\ncinq\r\nsix\r\nsept\r\nhuit\r\n");
    git("add", ".");
    git("commit", "-m", "start");

    const store = yield* CheckpointStore.CheckpointStore;
    const runs: Array<Record<string, unknown>> = [];
    const checkpoints: Array<Record<string, unknown>> = [];
    const context = () =>
      ({
        runs,
        checkpoints,
        checkpointScopes: [{ id: scopeId, runId: null, kind: "root_run", cwd }],
      }) as unknown as ProjectionCheckpointContext;
    const undo = yield* Effect.service(TurnUndo.TurnUndo).pipe(
      Effect.provide(
        TurnUndo.layer.pipe(
          Layer.provide(
            Layer.mock(ThreadManagement.ThreadManagementService)({
              getCheckpointContext: () => Effect.sync(context),
            }),
          ),
        ),
      ),
    );
    const turn = (work: () => void) =>
      Effect.gen(function* () {
        const ordinal = runs.length + 1;
        const refs = yield* turnRefsForScopeOrdinal({ scopeId, ordinalWithinScope: ordinal });
        const ref = yield* checkpointRefForScopeOrdinal({ scopeId, ordinalWithinScope: ordinal });
        yield* store.captureCheckpoint({ cwd, checkpointRef: refs.start });
        work();
        yield* store.captureCheckpoint({ cwd, checkpointRef: ref });
        const runId = RunId.make(`run-${ordinal}`);
        runs.push({ id: runId, ordinal, status: "completed" });
        checkpoints.push({
          id: `checkpoint-${ordinal}`,
          scopeId,
          runId,
          ordinalWithinScope: ordinal,
          appRunOrdinal: ordinal,
          ref,
          status: "ready",
        });
      }).pipe(Effect.provide(layerNode));
    return yield* body({
      write,
      read: (file) => NodeFS.readFileSync(NodePath.join(cwd, file)),
      exists: (file) => NodeFS.existsSync(NodePath.join(cwd, file)),
      git,
      turn,
      setStatus: (turnCount, status) => {
        runs[turnCount - 1]!.status = status;
      },
      undo,
    });
  }).pipe(Effect.scoped, Effect.provide(layerStore));

const failureReason = <A, E extends { readonly reason: string }>(effect: Effect.Effect<A, E>) =>
  effect.pipe(
    Effect.flip,
    Effect.map((error) => error.reason),
  );

describe("TurnUndo", () => {
  it.live("undoes a message and keeps what the person changed before and after it", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const original = project.read("page.txt").toString();
        yield* project.turn(() => project.write("claude1.txt", "premier\n"));
        project.write("perso.txt", "mon travail\n");
        yield* project.turn(() => {
          project.write("page.txt", original.replace("deux", "DEUX"));
          project.write("nouveau.txt", "x\n");
        });
        project.write("page.txt", project.read("page.txt").toString().replace("huit", "HUIT"));

        const offered = yield* project.undo.get(threadId);
        expect(offered.undo).toMatchObject({ turnCount: 2, files: ["nouveau.txt", "page.txt"] });

        const after = yield* project.undo.run({ threadId, turnCount: 2, action: "undo" });
        expect(project.read("page.txt").toString()).toBe(original.replace("huit", "HUIT"));
        expect(project.exists("nouveau.txt")).toBe(false);
        expect(project.read("perso.txt").toString()).toBe("mon travail\n");
        expect(after).toMatchObject({
          undo: { turnCount: 1, files: ["claude1.txt"] },
          redo: { turnCount: 2, files: ["nouveau.txt", "page.txt"] },
        });
      }),
    ),
  );

  it.live("goes back message by message, then puts them back in order", () =>
    withProject((project) =>
      Effect.gen(function* () {
        yield* project.turn(() => project.write("a.txt", "1\n"));
        yield* project.turn(() => project.write("a.txt", "2\n"));
        yield* project.undo.run({ threadId, turnCount: 2, action: "undo" });
        const empty = yield* project.undo.run({ threadId, turnCount: 1, action: "undo" });
        expect(project.exists("a.txt")).toBe(false);
        expect(empty).toMatchObject({ undo: null, redo: { turnCount: 1, files: ["a.txt"] } });
        yield* project.undo.run({ threadId, turnCount: 1, action: "redo" });
        const full = yield* project.undo.run({ threadId, turnCount: 2, action: "redo" });
        expect(project.read("a.txt").toString().trim()).toBe("2");
        expect(full).toMatchObject({ undo: { turnCount: 2, files: ["a.txt"] }, redo: null });
      }),
    ),
  );

  it.live("does not bring an undone change back when a later message is undone", () =>
    withProject((project) =>
      Effect.gen(function* () {
        yield* project.turn(() => project.write("a.txt", "1\n"));
        yield* project.undo.run({ threadId, turnCount: 1, action: "undo" });
        yield* project.turn(() => project.write("b.txt", "2\n"));
        yield* project.undo.run({ threadId, turnCount: 2, action: "undo" });
        expect(project.exists("a.txt")).toBe(false);
        expect(project.exists("b.txt")).toBe(false);
      }),
    ),
  );

  it.live("changes nothing when the same lines were edited since", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const original = project.read("page.txt").toString();
        yield* project.turn(() => {
          project.write("page.txt", original.replace("deux", "DEUX"));
          project.write("autre.txt", "x\n");
        });
        const mine = original.replace("deux", "à moi");
        project.write("page.txt", mine);
        const reason = yield* failureReason(
          project.undo.run({ threadId, turnCount: 1, action: "undo" }),
        );
        expect(reason).toBe("conflict");
        expect(project.read("page.txt").toString()).toBe(mine);
        expect(project.exists("autre.txt")).toBe(true);
        expect((yield* project.undo.get(threadId)).undo?.turnCount).toBe(1);
      }),
    ),
  );

  it.live("restores files that are not UTF-8 text byte for byte", () =>
    withProject((project) =>
      Effect.gen(function* () {
        const latin = Buffer.from("caf\xe9\r\nth\xe9\r\n", "latin1");
        const image = Buffer.from([0x89, 0x50, 0, 1, 2, 0xff, 0xfe, 0, 13, 10]);
        project.write("latin.txt", latin);
        project.write("image é.png", image);
        project.git("add", ".");
        project.git("commit", "-m", "files");
        yield* project.turn(() => {
          project.write("latin.txt", Buffer.from("rien\r\n"));
          project.write("image é.png", Buffer.from([1, 0, 2]));
        });
        yield* project.undo.run({ threadId, turnCount: 1, action: "undo" });
        expect(project.read("latin.txt").equals(latin)).toBe(true);
        expect(project.read("image é.png").equals(image)).toBe(true);
      }),
    ),
  );

  // Git for Windows sees the files behind a folder link as the project's own.
  it.live("never touches the files behind a folder link the message made", () =>
    withProject(({ turn, git, undo }) =>
      Effect.gen(function* () {
        const root = git("rev-parse", "--show-toplevel").trim();
        const outside = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "nkr-outside-"));
        const original = NodePath.join(outside, "photo.txt");
        NodeFS.writeFileSync(original, "précieux");
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => NodeFS.rmSync(outside, { recursive: true, force: true })),
        );
        yield* turn(() => NodeFS.symlinkSync(outside, NodePath.join(root, "lien"), "junction"));
        const { undo: last } = yield* undo.get(threadId);
        if (last !== null) {
          yield* undo
            .run({ threadId, action: "undo", turnCount: last.turnCount })
            .pipe(Effect.ignore);
        }
        expect(NodeFS.readFileSync(original, "utf8")).toBe("précieux");
      }).pipe(Effect.scoped),
    ),
  );

  it.live("refuses while an agent works, and refuses an outdated button", () =>
    withProject((project) =>
      Effect.gen(function* () {
        yield* project.turn(() => project.write("a.txt", "1\n"));
        project.setStatus(1, "running");
        expect(yield* project.undo.get(threadId)).toEqual({ undo: null, redo: null });
        const undo = project.undo.run({ threadId, turnCount: 1, action: "undo" });
        expect(yield* failureReason(undo)).toBe("busy");
        project.setStatus(1, "completed");
        const old = project.undo.run({ threadId, turnCount: 7, action: "undo" });
        expect(yield* failureReason(old)).toBe("stale");
        expect(project.exists("a.txt")).toBe(true);
      }),
    ),
  );
});
