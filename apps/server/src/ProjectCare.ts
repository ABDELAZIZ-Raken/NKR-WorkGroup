// NKR WorkGroup: saves versions of a project on the person's own click, and tells how to open its
// site. Git stays behind the button; nothing here pushes or publishes.
// @effect-diagnostics nodeBuiltinImport:off
import * as NodeOS from "node:os";

import {
  type ProjectCare as ProjectCareState,
  ProjectCareError,
  type ProjectSavedVersion,
  type ProjectSaveVersionInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as VcsDriverRegistry from "./vcs/VcsDriverRegistry.ts";
import { withWorkspaceLease } from "./workspace/workspaceLease.ts";

const MAX_NEW_FILES = 5_000;
const MAX_NEW_BYTES = 200 * 1024 * 1024;
const IGNORED = `# Modules installés et fichiers fabriqués
node_modules/
dist/
build/
.next/
coverage/
.venv/
venv/
__pycache__/

# Mots de passe et clés
.env
.env.*
!.env.example
*.pem
*.key

# Fichiers du système
.DS_Store
Thumbs.db
`;
const SECRET =
  /(^|\/)(\.env(\..+)?|.*\.(pem|key|pfx|p12|keystore)|id_(rsa|ed25519|ecdsa)|credentials\.json|service-account.*\.json)$/i;
const isSecret = (file: string) => SECRET.test(file) && !/\.env\.(example|sample)$/i.test(file);

const isProjectCareError = Schema.is(ProjectCareError);

export class ProjectCare extends Context.Service<
  ProjectCare,
  {
    readonly get: (cwd: string) => Effect.Effect<ProjectCareState, ProjectCareError>;
    /** Saves the project as it is now; the first save also prepares the folder. */
    readonly save: (
      input: ProjectSaveVersionInput,
    ) => Effect.Effect<ProjectSavedVersion, ProjectCareError>;
  }
>()("t3/ProjectCare") {}

/** The command that shows this project's site, from its files; null when none is recognised. */
export function serverCommandOf(input: {
  readonly packageJson: string | null;
  readonly has: (file: string) => boolean;
  readonly appPy: string | null;
}): string | null {
  if (input.packageJson !== null) {
    try {
      const {
        scripts = {},
        dependencies,
        devDependencies,
      } = JSON.parse(input.packageJson) as {
        scripts?: Record<string, unknown>;
        dependencies?: object;
        devDependencies?: object;
      };
      const needsModules = Object.keys({ ...dependencies, ...devDependencies }).length > 0;
      const script = ["dev", "start", "serve"].find((name) => typeof scripts[name] === "string");
      if (script !== undefined) {
        const manager = input.has("pnpm-lock.yaml")
          ? "pnpm"
          : input.has("yarn.lock")
            ? "yarn"
            : input.has("bun.lock") || input.has("bun.lockb")
              ? "bun"
              : "npm";
        const run = `${manager} run ${script}`;
        // Two commands on two lines: Windows PowerShell has no `&&`.
        return !needsModules || input.has("node_modules") ? run : `${manager} install\r${run}`;
      }
    } catch {
      // An unreadable package.json says nothing about a server.
    }
  }
  if (input.has("manage.py")) return "python manage.py runserver";
  if (input.appPy !== null && /\bFlask\s*\(/.test(input.appPy)) return "python -m flask run";
  if (input.has("index.php")) return "php -S 127.0.0.1:8000";
  return null;
}

export const layer = Layer.effect(
  ProjectCare,
  Effect.gen(function* () {
    const registry = yield* VcsDriverRegistry.VcsDriverRegistry;
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const run = Effect.fn("ProjectCare.git")(function* (
      cwd: string,
      args: ReadonlyArray<string>,
      allowNonZeroExit = false,
    ) {
      const driver = yield* registry.get("git");
      return yield* driver.execute({
        operation: "ProjectCare.git",
        cwd,
        args,
        allowNonZeroExit,
        timeoutMs: 120_000,
        maxOutputBytes: 16 * 1024 * 1024,
        outputMode: "error",
      });
    });
    const succeeds = (cwd: string, args: ReadonlyArray<string>) =>
      run(cwd, args, true).pipe(Effect.map((result) => (result.exitCode as number) === 0));
    const failed = (cause: unknown) => new ProjectCareError({ reason: "failed", cause });

    // Saving a home folder would copy every private file in it, and never end.
    const isTooWide = Effect.fn("ProjectCare.isTooWide")(function* (cwd: string) {
      const real = yield* fileSystem.realPath(cwd);
      const home = yield* fileSystem.realPath(NodeOS.homedir());
      const toHome = path.relative(real, home);
      return toHome === "" || (!path.isAbsolute(toHome) && !toHome.startsWith(".."));
    });
    const inRepository = (cwd: string) => succeeds(cwd, ["rev-parse", "--is-inside-work-tree"]);
    // A folder inside someone else's repository (a home folder under Git) is not this project's.
    const hasVersion = (cwd: string) => succeeds(cwd, ["rev-parse", "--verify", "HEAD"]);

    const list = (text: string) => text.split("\0").filter((file) => file !== "");

    const readText = (file: string) =>
      fileSystem.readFileString(file).pipe(Effect.orElseSucceed(() => null));

    const previewOf = Effect.fn("ProjectCare.preview")(function* (cwd: string) {
      const names = new Set(yield* fileSystem.readDirectory(cwd));
      const command = serverCommandOf({
        packageJson: names.has("package.json")
          ? yield* readText(path.join(cwd, "package.json"))
          : null,
        has: (file) => names.has(file),
        appPy: names.has("app.py") ? yield* readText(path.join(cwd, "app.py")) : null,
      });
      if (command !== null) return { kind: "server" as const, command };
      for (const file of ["index.html", "public/index.html"]) {
        if (yield* fileSystem.exists(path.join(cwd, file))) {
          return { kind: "page" as const, file: path.join(cwd, file) };
        }
      }
      return null;
    });

    const get = Effect.fn("ProjectCare.get")(function* (cwd: string) {
      const tooWide = yield* isTooWide(cwd);
      if (tooWide) return { ready: false, tooWide, changed: 0, preview: null };
      const ready = (yield* inRepository(cwd)) && (yield* hasVersion(cwd));
      const changed = ready
        ? list(
            (yield* run(cwd, [
              "status",
              "--porcelain",
              "-z",
              "--no-renames",
              "--untracked-files=all",
              "--",
              ".",
            ])).stdout,
          ).filter((line) => !(line.startsWith("??") && isSecret(line.slice(3)))).length
        : 0;
      return { ready, tooWide, changed, preview: yield* previewOf(cwd) };
    }, Effect.mapError(failed));

    const save = Effect.fn("ProjectCare.save")(function* (input: ProjectSaveVersionInput) {
      const { cwd } = input;
      if (yield* isTooWide(cwd).pipe(Effect.mapError(failed))) {
        return yield* new ProjectCareError({ reason: "too-wide" });
      }
      return yield* withWorkspaceLease(
        cwd,
        Effect.gen(function* () {
          const fresh = !(yield* inRepository(cwd));
          if (fresh) yield* run(cwd, ["init"]);
          if (!(yield* hasVersion(cwd))) {
            const ignoreFile = path.join(cwd, ".gitignore");
            if (!(yield* fileSystem.exists(ignoreFile))) {
              yield* fileSystem.writeFileString(ignoreFile, IGNORED);
            }
          }
          const untracked = list(
            (yield* run(cwd, ["ls-files", "--others", "--exclude-standard", "-z", "--", "."]))
              .stdout,
          );
          const leftOut = untracked.filter(isSecret);
          const added = untracked.filter((file) => !isSecret(file));
          if (added.length > MAX_NEW_FILES) {
            return yield* new ProjectCareError({ reason: "too-big" });
          }
          let bytes = 0;
          for (const file of added) {
            const info = yield* fileSystem.stat(path.join(cwd, file)).pipe(Effect.option);
            if (info._tag === "Some") bytes += Number(info.value.size);
            if (bytes > MAX_NEW_BYTES) return yield* new ProjectCareError({ reason: "too-big" });
          }
          yield* run(cwd, [
            "add",
            "--all",
            "--",
            ".",
            ...leftOut.map((file) => `:(exclude,literal)${file}`),
          ]);
          const files = list(
            (yield* run(cwd, ["diff", "--cached", "--name-only", "-z", "--", "."])).stdout,
          ).length;
          if (files === 0) return yield* new ProjectCareError({ reason: "nothing" });
          const named = yield* succeeds(cwd, ["config", "user.email"]);
          yield* run(cwd, [
            ...(named ? [] : ["-c", "user.name=NKR WorkGroup", "-c", "user.email=nkr@localhost"]),
            "commit",
            "--quiet",
            "-m",
            input.message.trim() || "Version enregistrée",
            "--",
            ".",
          ]);
          return { files, leftOut };
        }),
      ).pipe(Effect.mapError((error) => (isProjectCareError(error) ? error : failed(error))));
    });

    return ProjectCare.of({ get, save });
  }),
);
