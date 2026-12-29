// NKR WorkGroup: the Conseil workflow ships with the app and is written into the workflows folder
// at startup, so it is there without copying files by hand. Older versions ship beside it while
// runs started with them may still be waiting.
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { NKR_WORKFLOW_FILES } from "./nkrBundledWorkflows.generated.ts";

export const seedNkrWorkflows = Effect.fn("NkrWorkflows.seed")(function* (directory: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(directory, { recursive: true });
  for (const [name, source] of Object.entries(NKR_WORKFLOW_FILES)) {
    const file = path.join(directory, name);
    const current = yield* fileSystem.readFileString(file).pipe(Effect.option);
    if (current._tag === "Some" && current.value === source) continue;
    yield* fileSystem.writeFileString(file, source);
    yield* Effect.logInfo("NKR workflow installed", { file });
  }
});
