// NKR WorkGroup: undoes one message's file changes in the project folder itself, where a
// checkpoint restore is refused because it would also drop work that is not the agent's.
import {
  OrchestrationUndoTurnError,
  type OrchestrationTurnUndo,
  type OrchestrationUndoTurnInput,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Digest from "effect/crypto/Digest";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import { turnRefsForScopeOrdinal } from "../orchestration-v2/CheckpointService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import { withCheckpointRestoreReservation } from "../workspace/workspaceLease.ts";
import * as CheckpointStore from "./CheckpointStore.ts";

const MAX_TURNS = 30;
const SETTLED = new Set(["completed", "interrupted", "cancelled", "failed", "rolled_back"]);
const DIFF_ARGS = ["--no-renames", "--no-color", "--no-ext-diff", "--no-textconv"];

export class TurnUndo extends Context.Service<
  TurnUndo,
  {
    /** The change that can be undone now, and the one that can be put back. */
    readonly get: (
      threadId: ThreadId,
    ) => Effect.Effect<OrchestrationTurnUndo, OrchestrationUndoTurnError>;
    readonly run: (
      input: OrchestrationUndoTurnInput,
    ) => Effect.Effect<OrchestrationTurnUndo, OrchestrationUndoTurnError>;
  }
>()("t3/checkpointing/TurnUndo") {}

interface Turn {
  readonly turnCount: number;
  readonly cwd: string;
  readonly from: string;
  readonly to: string;
  readonly undoneRef: string;
  readonly files: ReadonlyArray<string>;
}

export const layer = Layer.effect(
  TurnUndo,
  Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const checkpointStore = yield* CheckpointStore.CheckpointStore;
    const registry = yield* VcsDriverRegistry.VcsDriverRegistry;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const digest = yield* Digest.Digest;

    const failure = (reason: OrchestrationUndoTurnError["reason"]) => (cause?: unknown) =>
      new OrchestrationUndoTurnError({ reason, ...(cause === undefined ? {} : { cause }) });

    const git = Effect.fn("TurnUndo.git")(function* (cwd: string, args: ReadonlyArray<string>) {
      const driver = yield* registry.get("git");
      const result = yield* driver.execute({ operation: "TurnUndo.git", cwd, args });
      return result.stdout;
    });

    const inspect = Effect.fn("TurnUndo.inspect")(function* (threadId: ThreadId) {
      const context = yield* threads.getCheckpointContext(threadId);
      const captured = new Set(context.checkpoints.map((checkpoint) => checkpoint.runId));
      const newest = context.runs.toSorted((left, right) => right.ordinal - left.ordinal)[0];
      // A turn's end is recorded just after it settles; until then an older turn looks like the last.
      const capturing =
        newest !== undefined &&
        (newest.status === "completed" || newest.status === "interrupted") &&
        !captured.has(newest.id);
      const busy = capturing || context.runs.some((run) => !SETTLED.has(run.status));
      const kept = new Set(
        context.runs.filter((run) => run.status !== "rolled_back").map((run) => run.id),
      );
      const candidates = context.checkpoints
        .filter(
          (checkpoint) =>
            checkpoint.status === "ready" &&
            checkpoint.runId !== null &&
            checkpoint.appRunOrdinal !== null &&
            kept.has(checkpoint.runId),
        )
        .toSorted((left, right) => right.ordinalWithinScope - left.ordinalWithinScope)
        .slice(0, MAX_TURNS);
      let undo: Turn | null = null;
      let redo: Turn | null = null;
      for (const checkpoint of candidates) {
        const scope = context.checkpointScopes.find((entry) => entry.id === checkpoint.scopeId);
        if (scope === undefined || typeof scope.repositoryPath === "string") continue;
        const refs = yield* turnRefsForScopeOrdinal({
          scopeId: checkpoint.scopeId,
          ordinalWithinScope: checkpoint.ordinalWithinScope,
        }).pipe(Effect.provideService(Digest.Digest, digest));
        const cwd = scope.cwd;
        const known = yield* checkpointStore.hasCheckpointRef({ cwd, checkpointRef: refs.start });
        // Older messages have no snapshot of how they started: nothing past this one is certain.
        if (!known) break;
        const range = { cwd, fromCheckpointRef: refs.start, toCheckpointRef: checkpoint.ref };
        // Files a pull or a branch switch brought in are not the message's own changes.
        const authored = yield* checkpointStore.listAuthoredPaths(range);
        const files = (yield* git(cwd, [
          "-c",
          "diff.relative=false",
          "diff",
          "--name-only",
          "-z",
          ...DIFF_ARGS,
          `${refs.start}^{commit}`,
          `${checkpoint.ref}^{commit}`,
        ]))
          .split("\0")
          .filter((file) => file !== "" && (authored === null || authored.has(file)));
        if (files.length === 0) continue;
        const turn: Turn = {
          turnCount: checkpoint.ordinalWithinScope,
          cwd,
          from: refs.start,
          to: checkpoint.ref,
          undoneRef: refs.undone,
          files,
        };
        if (yield* checkpointStore.hasCheckpointRef({ cwd, checkpointRef: refs.undone })) {
          redo = turn;
          continue;
        }
        undo = turn;
        break;
      }
      return { busy, undo, redo };
    });

    const publicTurn = (turn: Turn | null) => {
      if (turn === null) return null;
      const { undoneRef: _undoneRef, ...shown } = turn;
      return shown;
    };

    const get = Effect.fn("TurnUndo.get")(function* (threadId: ThreadId) {
      const { busy, undo, redo } = yield* inspect(threadId).pipe(
        Effect.mapError(failure("unavailable")),
      );
      if (busy) return { undo: null, redo: null };
      return { undo: publicTurn(undo), redo: publicTurn(redo) };
    });

    /** Whether a folder on the way to one of these files is a link, whose files live elsewhere. */
    const goesThroughLink = Effect.fn("TurnUndo.goesThroughLink")(function* (
      root: string,
      files: ReadonlyArray<string>,
    ) {
      const folders = new Set<string>();
      for (const file of files) {
        let folder = path.dirname(file);
        while (folder !== "." && !folders.has(folder)) {
          folders.add(folder);
          folder = path.dirname(folder);
        }
      }
      const links = yield* Effect.forEach(
        folders,
        (folder) =>
          fileSystem.readLink(path.join(root, folder)).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          ),
        { concurrency: 16 },
      );
      return links.includes(true);
    });

    const apply = Effect.fn("TurnUndo.apply")(function* (
      turn: Turn,
      action: OrchestrationUndoTurnInput["action"],
    ) {
      const root = (yield* git(turn.cwd, ["rev-parse", "--show-toplevel"])).trim();
      // Git for Windows follows a folder link: undoing there would delete or change the originals.
      if (yield* goesThroughLink(root, turn.files)) return yield* failure("conflict")();
      const folder = yield* fileSystem.makeTempDirectoryScoped({ prefix: "nkr-undo-" });
      const patch = path.join(folder, "turn.patch");
      // Written by git itself: decoding the patch as text would damage files that are not UTF-8.
      yield* git(root, [
        "-c",
        "diff.noprefix=false",
        "-c",
        "diff.mnemonicPrefix=false",
        "diff",
        "--binary",
        "--full-index",
        ...DIFF_ARGS,
        `--output=${patch}`,
        `${turn.from}^{commit}`,
        `${turn.to}^{commit}`,
        "--",
        ...turn.files.map((file) => `:(top,literal)${file}`),
      ]);
      // Git checks the whole patch first, so a file changed since leaves every file as it was.
      yield* git(root, [
        "-c",
        "core.longpaths=true",
        "apply",
        ...(action === "undo" ? ["--reverse"] : []),
        "--whitespace=nowarn",
        patch,
      ]);
    });

    const run = Effect.fn("TurnUndo.run")(function* (input: OrchestrationUndoTurnInput) {
      const before = yield* inspect(input.threadId).pipe(Effect.mapError(failure("unavailable")));
      const cwd = (before.undo ?? before.redo)?.cwd;
      if (cwd === undefined) return yield* failure("stale")();
      yield* withCheckpointRestoreReservation(
        fileSystem,
        path,
        cwd,
        Effect.gen(function* () {
          // Read again now that no message can start in this folder.
          const { busy, undo, redo } = yield* inspect(input.threadId).pipe(
            Effect.mapError(failure("unavailable")),
          );
          if (busy) return yield* failure("busy")();
          const turn = input.action === "undo" ? undo : redo;
          if (turn === null || turn.turnCount !== input.turnCount) return yield* failure("stale")();
          const mark = (undone: boolean) =>
            git(
              turn.cwd,
              undone
                ? ["update-ref", turn.undoneRef, turn.to]
                : ["update-ref", "-d", turn.undoneRef],
            );
          const undoing = input.action === "undo";
          // Marked first, so a failed mark never leaves changed files recorded as untouched.
          yield* mark(undoing).pipe(Effect.mapError(failure("unavailable")));
          yield* apply(turn, input.action).pipe(
            Effect.scoped,
            Effect.tapError(() => mark(!undoing).pipe(Effect.ignore)),
            Effect.mapError(failure("conflict")),
          );
        }).pipe(Effect.uninterruptible),
      );
      return yield* get(input.threadId);
    });

    return TurnUndo.of({ get, run });
  }),
);
