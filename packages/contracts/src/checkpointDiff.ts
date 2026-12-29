import * as Schema from "effect/Schema";
import * as SchemaIssue from "effect/SchemaIssue";
import * as Struct from "effect/Struct";

import { NonNegativeInt, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Ends a checkpoint diff the server cut off at its output size limit. */
export const CHECKPOINT_DIFF_TRUNCATED_MARKER = "\n\n[truncated]";

export const TurnCountRange = Schema.Struct({
  fromTurnCount: NonNegativeInt,
  toTurnCount: NonNegativeInt,
}).check(
  Schema.makeFilter(
    (input) =>
      input.fromTurnCount <= input.toTurnCount ||
      new SchemaIssue.InvalidValue({
        message: "fromTurnCount must be less than or equal to toTurnCount",
      }),
    { identifier: "OrchestrationTurnDiffRange" },
  ),
);

/** One tracked repository's patch in a thread that reaches several. */
export const ThreadTurnRepositoryDiff = Schema.Struct({
  name: TrimmedNonEmptyString,
  /** The project's tracked path; matches the checkpoint scope's `repositoryPath`. */
  repositoryPath: TrimmedNonEmptyString,
  /** The repository folder from the thread's cwd, `/`-separated; may start with `../`. */
  relativePath: Schema.String,
  /** Paths are relative to the repository, as Git prints them. */
  diff: Schema.String,
});
export type ThreadTurnRepositoryDiff = typeof ThreadTurnRepositoryDiff.Type;

export const ThreadTurnDiff = TurnCountRange.mapFields(
  Struct.assign({
    threadId: ThreadId,
    /** The thread folder's own patch; empty when that folder is not a Git repository. */
    diff: Schema.String,
    /** Tracked repositories that changed in the range. Absent when the thread has none. */
    repositories: Schema.optionalKey(Schema.Array(ThreadTurnRepositoryDiff)),
  }),
  { unsafePreserveChecks: true },
);

export const OrchestrationGetTurnDiffInput = TurnCountRange.mapFields(
  Struct.assign({
    threadId: ThreadId,
    ignoreWhitespace: Schema.optionalKey(Schema.Boolean),
  }),
  { unsafePreserveChecks: true },
);
export type OrchestrationGetTurnDiffInput = typeof OrchestrationGetTurnDiffInput.Type;

export const OrchestrationGetTurnDiffResult = ThreadTurnDiff;
export type OrchestrationGetTurnDiffResult = typeof OrchestrationGetTurnDiffResult.Type;

export const OrchestrationGetFullThreadDiffInput = Schema.Struct({
  threadId: ThreadId,
  toTurnCount: NonNegativeInt,
  ignoreWhitespace: Schema.optionalKey(Schema.Boolean),
});
export type OrchestrationGetFullThreadDiffInput = typeof OrchestrationGetFullThreadDiffInput.Type;

export const OrchestrationGetFullThreadDiffResult = ThreadTurnDiff;
export type OrchestrationGetFullThreadDiffResult = typeof OrchestrationGetFullThreadDiffResult.Type;

/** One message whose file changes can be undone, or put back, in the project folder itself. */
const TurnUndoTarget = Schema.Struct({
  turnCount: NonNegativeInt,
  files: Schema.Array(Schema.String),
  /** The folder and its hidden Git snapshots before and after the message. */
  cwd: Schema.String,
  from: Schema.String,
  to: Schema.String,
});

export const OrchestrationGetTurnUndoInput = Schema.Struct({
  threadId: ThreadId,
  /** Changes when the client knows of newer work; only makes it ask again. */
  revision: Schema.optionalKey(Schema.String),
});
export type OrchestrationGetTurnUndoInput = typeof OrchestrationGetTurnUndoInput.Type;

export const OrchestrationTurnUndo = Schema.Struct({
  undo: Schema.NullOr(TurnUndoTarget),
  redo: Schema.NullOr(TurnUndoTarget),
});
export type OrchestrationTurnUndo = typeof OrchestrationTurnUndo.Type;

export const OrchestrationUndoTurnInput = Schema.Struct({
  threadId: ThreadId,
  /** The turn the client showed; the server refuses when another one is next. */
  turnCount: NonNegativeInt,
  action: Schema.Literals(["undo", "redo"]),
});
export type OrchestrationUndoTurnInput = typeof OrchestrationUndoTurnInput.Type;

export class OrchestrationUndoTurnError extends Schema.TaggedError<OrchestrationUndoTurnError>()(
  "OrchestrationUndoTurnError",
  {
    reason: Schema.Literals(["busy", "conflict", "stale", "unavailable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `This turn could not be undone or put back: ${this.reason}.`;
  }
}

export class OrchestrationGetTurnDiffError extends Schema.TaggedError<OrchestrationGetTurnDiffError>()(
  "OrchestrationGetTurnDiffError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}

export class OrchestrationGetFullThreadDiffError extends Schema.TaggedError<OrchestrationGetFullThreadDiffError>()(
  "OrchestrationGetFullThreadDiffError",
  {
    message: TrimmedNonEmptyString,
    cause: Schema.optional(Schema.Defect()),
  },
) {}
