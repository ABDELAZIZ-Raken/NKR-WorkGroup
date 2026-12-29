// The Git half of the Conseil: it starts from the project as the person sees it, uncommitted work
// included, and gives back only what changed since.
// @effect-diagnostics nodeBuiltinImport:off
import { execFileSync } from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import * as Effect from "effect/Effect";
import { afterEach, beforeAll, beforeEach, expect, it } from "vite-plus/test";

interface ConseilGit {
  readonly hasGitHistory: (project: string) => Effect.Effect<boolean>;
  readonly startPointOf: (
    project: string,
    keptBranch: string | null,
    branch: string,
  ) => Effect.Effect<string, Error>;
  readonly applyToProject: (
    project: string,
    branch: string,
  ) => Effect.Effect<ReadonlyArray<string>, Error>;
  readonly undoInProject: ConseilGit["applyToProject"];
  readonly removeCopy: (
    project: string,
    branch: string,
    discarded: boolean,
  ) => Effect.Effect<boolean, Error>;
}

let conseil: ConseilGit;
let root: string;
let project: string;

const git = (cwd: string, ...args: ReadonlyArray<string>) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "core.autocrlf=false", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
const write = (cwd: string, name: string, text: string) =>
  NodeFS.writeFileSync(NodePath.join(cwd, name), text);
const read = (name: string) =>
  NodeFS.readFileSync(NodePath.join(project, name), "utf8").replace(/\r\n/g, "\n");

/** What the Conseil does between its start and "apply": a worktree, edits, one commit. */
const codeOn = async (
  branch: string,
  keptBranch: string | null,
  edit: (worktree: string) => void,
) => {
  const start = await Effect.runPromise(conseil.startPointOf(project, keptBranch, branch));
  const worktree = NodePath.join(root, branch);
  git(project, "worktree", "add", "-q", "-b", branch, worktree, start);
  edit(worktree);
  git(worktree, "add", "-A");
  git(worktree, "commit", "-q", "-m", branch);
};

beforeAll(async () => {
  // The workflow file reads these as globals, as the server's loader provides them.
  const { Effect: effect, Schema, Option, ...T3 } = await import("./api.ts");
  Object.assign(globalThis, { T3, Effect: effect, Schema, Option });
  const file = NodePath.resolve(import.meta.dirname, "../../../../nkr/workflows/conseil.ts");
  conseil = (await import(/* @vite-ignore */ NodeURL.pathToFileURL(file).href)) as ConseilGit;
});

beforeEach(() => {
  root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "nkr-conseil-git-"));
  project = NodePath.join(root, "project");
  NodeFS.mkdirSync(project);
  git(project, "init", "-q");
  git(project, "config", "core.autocrlf", "false");
  write(project, "cart.js", "one\ntwo\nthree\n");
  git(project, "add", "-A");
  git(project, "commit", "-q", "-m", "start");
});

afterEach(() => {
  NodeFS.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

it("starts from uncommitted and new files without touching the project", async () => {
  write(project, "cart.js", "one\ntwo\nthree\nmine\n");
  write(project, "new.js", "new\n");
  const before = git(project, "status", "--porcelain");

  const start = await Effect.runPromise(conseil.startPointOf(project, null, "a"));

  expect(git(project, "show", `${start}:cart.js`)).toBe("one\ntwo\nthree\nmine");
  expect(git(project, "show", `${start}:new.js`)).toBe("new");
  expect(git(project, "status", "--porcelain")).toBe(before);
});

it("starts from HEAD itself when nothing is uncommitted", async () => {
  const start = await Effect.runPromise(conseil.startPointOf(project, null, "a"));
  expect(start).toBe(git(project, "rev-parse", "HEAD"));
});

it("applies only the new changes on top of the person's uncommitted work", async () => {
  write(project, "cart.js", "one\ntwo\nthree\nmine\n");
  write(project, "new.js", "new\n");
  await codeOn("a", null, (worktree) => {
    write(worktree, "cart.js", "ONE\ntwo\nthree\nmine\n");
    write(worktree, "added.js", "added\n");
  });

  const files = await Effect.runPromise(conseil.applyToProject(project, "a"));

  expect(files).toEqual(["added.js", "cart.js"]);
  expect(read("cart.js")).toBe("ONE\ntwo\nthree\nmine\n");
  expect(read("new.js")).toBe("new\n");
  expect(read("added.js")).toBe("added\n");
});

it("applies a chain of kept code in one go", async () => {
  write(project, "cart.js", "one\ntwo\nthree\nmine\n");
  await codeOn("a", null, (worktree) => write(worktree, "first.js", "first\n"));
  await codeOn("b", "a", (worktree) => write(worktree, "second.js", "second\n"));

  const files = await Effect.runPromise(conseil.applyToProject(project, "b"));

  expect(files).toEqual(["first.js", "second.js"]);
  expect(read("cart.js")).toBe("one\ntwo\nthree\nmine\n");
});

it("changes nothing when the project moved on and the code no longer fits", async () => {
  await codeOn("a", null, (worktree) => {
    write(worktree, "cart.js", "one\nTWO\nthree\n");
    write(worktree, "added.js", "added\n");
  });
  write(project, "cart.js", "one\nother\nthree\n");

  await expect(Effect.runPromise(conseil.applyToProject(project, "a"))).rejects.toThrow();

  expect(read("cart.js")).toBe("one\nother\nthree\n");
  expect(NodeFS.existsSync(NodePath.join(project, "added.js"))).toBe(false);
});

it("tells a project without Git history apart", async () => {
  const plain = NodePath.join(root, "plain");
  NodeFS.mkdirSync(plain);
  expect(await Effect.runPromise(conseil.hasGitHistory(plain))).toBe(false);
  git(plain, "init", "-q");
  expect(await Effect.runPromise(conseil.hasGitHistory(plain))).toBe(false);
  expect(await Effect.runPromise(conseil.hasGitHistory(project))).toBe(true);
});

it("undoes applied code and leaves the person's own work, then can put it back", async () => {
  write(project, "cart.js", "one\ntwo\nthree\nmine\n");
  await codeOn("a", null, (worktree) => {
    write(worktree, "cart.js", "ONE\ntwo\nthree\nmine\n");
    write(worktree, "added.js", "added\n");
  });
  await Effect.runPromise(conseil.applyToProject(project, "a"));

  await Effect.runPromise(conseil.undoInProject(project, "a"));
  expect(read("cart.js")).toBe("one\ntwo\nthree\nmine\n");
  expect(NodeFS.existsSync(NodePath.join(project, "added.js"))).toBe(false);

  await Effect.runPromise(conseil.applyToProject(project, "a"));
  expect(read("cart.js")).toBe("ONE\ntwo\nthree\nmine\n");
});

it("refuses to undo over lines the person changed since, and changes nothing", async () => {
  await codeOn("a", null, (worktree) => {
    write(worktree, "cart.js", "ONE\ntwo\nthree\n");
    write(worktree, "added.js", "added\n");
  });
  await Effect.runPromise(conseil.applyToProject(project, "a"));
  write(project, "cart.js", "ONE again\ntwo\nthree\n");

  await expect(Effect.runPromise(conseil.undoInProject(project, "a"))).rejects.toThrow();

  expect(read("cart.js")).toBe("ONE again\ntwo\nthree\n");
  expect(read("added.js")).toBe("added\n");
});

it("removes the working copy but keeps applied code undoable", async () => {
  const branch = "nkr/conseil-a";
  await codeOn(branch, null, (worktree) => write(worktree, "added.js", "added\n"));
  await Effect.runPromise(conseil.applyToProject(project, branch));

  expect(await Effect.runPromise(conseil.removeCopy(project, branch, false))).toBe(true);
  expect(NodeFS.existsSync(NodePath.join(root, branch))).toBe(false);

  await Effect.runPromise(conseil.undoInProject(project, branch));
  expect(NodeFS.existsSync(NodePath.join(project, "added.js"))).toBe(false);
});

it("removes a discarded copy with its branch, and never another branch's", async () => {
  await codeOn("nkr/conseil-a", null, (worktree) => write(worktree, "added.js", "added\n"));
  await codeOn("mine", null, (worktree) => write(worktree, "mine.js", "mine\n"));

  await Effect.runPromise(conseil.removeCopy(project, "nkr/conseil-a", true));
  expect(await Effect.runPromise(conseil.removeCopy(project, "mine", true))).toBe(false);

  expect(git(project, "branch", "--format=%(refname:short)").split("\n")).toContain("mine");
  expect(git(project, "branch", "--list", "nkr/*")).toBe("");
  expect(NodeFS.existsSync(NodePath.join(root, "mine", "mine.js"))).toBe(true);
  expect(read("cart.js")).toBe("one\ntwo\nthree\n");
});
