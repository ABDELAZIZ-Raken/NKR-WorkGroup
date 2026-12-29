// @effect-diagnostics nodeBuiltinImport:off
import { execFileSync } from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect } from "vite-plus/test";

import * as ServerConfig from "./config.ts";
import * as ProjectCare from "./ProjectCare.ts";
import * as VcsDriverRegistry from "./vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "./vcs/VcsProcess.ts";

const layerTest = ProjectCare.layer.pipe(
  Layer.provideMerge(VcsDriverRegistry.layer),
  Layer.provideMerge(VcsProcess.layer),
  Layer.provideMerge(ServerConfig.ServerConfig.layerTest(process.cwd(), { prefix: "nkr-care-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const folder = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "nkr-care-"))),
  (cwd) => Effect.sync(() => NodeFS.rmSync(cwd, { recursive: true, force: true, maxRetries: 5 })),
);
const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

describe("ProjectCare", () => {
  it.live("prepares a plain folder without saving modules or passwords", () =>
    Effect.gen(function* () {
      const cwd = yield* folder;
      const care = yield* ProjectCare.ProjectCare;
      NodeFS.mkdirSync(NodePath.join(cwd, "node_modules"));
      NodeFS.writeFileSync(NodePath.join(cwd, "node_modules", "x.js"), "1");
      NodeFS.writeFileSync(NodePath.join(cwd, ".env"), "KEY=secret");
      NodeFS.writeFileSync(NodePath.join(cwd, "index.html"), "<h1>é</h1>");
      expect((yield* care.get(cwd)).ready).toBe(false);
      yield* care.save({ cwd, message: "Première version" });
      expect(git(cwd, "ls-files").split("\n")).toEqual([".gitignore", "index.html"]);
      const after = yield* care.get(cwd);
      expect(after).toMatchObject({ ready: true, changed: 0, preview: { kind: "page" } });
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.live("saves new, changed and deleted files, and names the passwords it left out", () =>
    Effect.gen(function* () {
      const cwd = yield* folder;
      const care = yield* ProjectCare.ProjectCare;
      git(cwd, "init");
      NodeFS.writeFileSync(NodePath.join(cwd, "a.txt"), "1");
      NodeFS.writeFileSync(NodePath.join(cwd, "b.txt"), "1");
      yield* care.save({ cwd, message: "" });
      NodeFS.writeFileSync(NodePath.join(cwd, ".gitignore"), "");
      NodeFS.writeFileSync(NodePath.join(cwd, ".env.local"), "KEY=secret");
      NodeFS.writeFileSync(NodePath.join(cwd, "a.txt"), "2");
      NodeFS.rmSync(NodePath.join(cwd, "b.txt"));
      expect((yield* care.get(cwd)).changed).toBe(3);
      const saved = yield* care.save({ cwd, message: "Deux" });
      expect(saved).toEqual({ files: 3, leftOut: [".env.local"] });
      expect(git(cwd, "log", "-1", "--format=%s")).toBe("Deux");
      expect(git(cwd, "ls-files").split("\n")).toEqual([".gitignore", "a.txt"]);
      const again = yield* care.save({ cwd, message: "Rien" }).pipe(Effect.flip);
      expect(again.reason).toBe("nothing");
    }).pipe(Effect.scoped, Effect.provide(layerTest)),
  );

  it.live("never saves the whole user folder or a drive", () =>
    Effect.gen(function* () {
      const care = yield* ProjectCare.ProjectCare;
      for (const cwd of [NodeOS.homedir(), NodePath.parse(NodeOS.homedir()).root]) {
        expect((yield* care.get(cwd)).tooWide).toBe(true);
        expect((yield* care.save({ cwd, message: "" }).pipe(Effect.flip)).reason).toBe("too-wide");
      }
    }).pipe(Effect.provide(layerTest)),
  );

  it("recognises how a site starts", () => {
    const has =
      (...files: ReadonlyArray<string>) =>
      (file: string) =>
        files.includes(file);
    const scripts = { dev: "vite" };
    const packageJson = JSON.stringify({ scripts, devDependencies: { vite: "1" } });
    const command = ProjectCare.serverCommandOf;
    expect(command({ packageJson, has: has("node_modules"), appPy: null })).toBe("npm run dev");
    expect(command({ packageJson, has: has("pnpm-lock.yaml"), appPy: null })).toBe(
      "pnpm install\rpnpm run dev",
    );
    // Nothing to install: installing would only leave a lock file in the project.
    expect(command({ packageJson: JSON.stringify({ scripts }), has: has(), appPy: null })).toBe(
      "npm run dev",
    );
    expect(command({ packageJson: "{", has: has(), appPy: null })).toBeNull();
    expect(command({ packageJson: null, has: has("app.py"), appPy: "app = Flask(__name__)" })).toBe(
      "python -m flask run",
    );
  });
});
