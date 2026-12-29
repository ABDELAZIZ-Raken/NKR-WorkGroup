// NKR WorkGroup: a project's saved versions and how to look at its site, in one plain answer.
import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ProjectCareInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  /** Changes when the client knows of newer work; only makes it ask again. */
  revision: Schema.optionalKey(Schema.String),
});
export type ProjectCareInput = typeof ProjectCareInput.Type;

export const ProjectCare = Schema.Struct({
  /** False until a first version exists: the Conseil and Undo need one. */
  ready: Schema.Boolean,
  /** The whole user folder or a drive: never one project. */
  tooWide: Schema.Boolean,
  /** Files changed since the last version. */
  changed: NonNegativeInt,
  preview: Schema.NullOr(
    Schema.Union([
      Schema.Struct({ kind: Schema.Literal("page"), file: Schema.String }),
      Schema.Struct({ kind: Schema.Literal("server"), command: Schema.String }),
    ]),
  ),
});
export type ProjectCare = typeof ProjectCare.Type;

export const ProjectSaveVersionInput = Schema.Struct({
  cwd: TrimmedNonEmptyString,
  message: Schema.String.check(Schema.isMaxLength(200)),
});
export type ProjectSaveVersionInput = typeof ProjectSaveVersionInput.Type;

export const ProjectSavedVersion = Schema.Struct({
  files: NonNegativeInt,
  /** New files left out because they look like passwords or keys. */
  leftOut: Schema.Array(Schema.String),
});
export type ProjectSavedVersion = typeof ProjectSavedVersion.Type;

export class ProjectCareError extends Schema.TaggedError<ProjectCareError>()("ProjectCareError", {
  reason: Schema.Literals(["too-wide", "too-big", "nothing", "busy", "failed"]),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return `This project could not be saved: ${this.reason}.`;
  }
}
