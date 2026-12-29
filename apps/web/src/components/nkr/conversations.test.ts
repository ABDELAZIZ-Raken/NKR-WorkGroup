import type { WorkflowRun } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  addContext,
  contextFor,
  filesInStat,
  folderConversations,
  groupConversations,
  historyOf,
  keptBranchOf,
  newsOf,
  progressOf,
  projectRootOf,
  requestOf,
  stepLine,
} from "./conversations";

const run = (fields: {
  readonly runId: string;
  readonly startedAt: string;
  readonly conversation?: string;
  readonly result?: Record<string, unknown>;
  readonly endedAt?: string | null;
}) =>
  ({
    runId: fields.runId,
    title: `Conseil : demande ${fields.runId}`,
    tags: fields.conversation === undefined ? [] : [`conv:${fields.conversation}`],
    startedAt: fields.startedAt,
    endedAt: fields.endedAt === undefined ? fields.startedAt : fields.endedAt,
    status: "completed",
    detail: null,
    result: fields.result ?? null,
  }) as unknown as WorkflowRun;

describe("groupConversations", () => {
  it("groups runs by conversation tag, oldest message first, newest conversation first", () => {
    const conversations = groupConversations([
      run({ runId: "b", startedAt: "2026-12-20T10:05:00Z", conversation: "one" }),
      run({ runId: "alone", startedAt: "2026-12-20T09:00:00Z" }),
      run({ runId: "a", startedAt: "2026-12-20T10:00:00Z", conversation: "one" }),
    ]);
    expect(conversations.map((conversation) => conversation.id)).toEqual(["one", "alone"]);
    expect(conversations[0]!.runs.map((entry) => entry.runId)).toEqual(["a", "b"]);
  });
});

describe("requestOf", () => {
  it("prefers the request the workflow recorded, else the title without its prefix", () => {
    expect(requestOf(run({ runId: "x", startedAt: "2026-12-20T10:00:00Z" }))).toBe("demande x");
    expect(
      requestOf(
        run({ runId: "y", startedAt: "2026-12-20T10:00:00Z", result: { request: "Corrige" } }),
      ),
    ).toBe("Corrige");
  });
});

describe("keptBranchOf", () => {
  it("returns the newest code kept aside (or that failed to apply) and ignores discarded work", () => {
    const conversation = groupConversations([
      run({
        runId: "a",
        startedAt: "2026-12-20T10:00:00Z",
        conversation: "c",
        result: { mode: "code", choice: "keep", branch: "nkr/first" },
      }),
      run({
        runId: "b",
        startedAt: "2026-12-20T10:10:00Z",
        conversation: "c",
        result: {
          mode: "code",
          choice: "apply",
          branch: "nkr/second",
          applied: { ok: false, reason: "conflict" },
        },
      }),
      run({
        runId: "c",
        startedAt: "2026-12-20T10:20:00Z",
        conversation: "c",
        result: { mode: "code", choice: "discard", branch: "nkr/third" },
      }),
    ])[0]!;
    expect(keptBranchOf(conversation)).toBe("nkr/second");
  });

  it("starts from the project folder once code was applied to it", () => {
    const conversation = groupConversations([
      run({
        runId: "a",
        startedAt: "2026-12-20T10:00:00Z",
        conversation: "c",
        result: { mode: "code", choice: "keep", branch: "nkr/first" },
      }),
      run({
        runId: "b",
        startedAt: "2026-12-20T10:10:00Z",
        conversation: "c",
        result: { mode: "code", choice: "apply", branch: "nkr/second", applied: { ok: true } },
      }),
    ])[0]!;
    expect(keptBranchOf(conversation)).toBeNull();
  });
});

describe("historyOf", () => {
  it("skips unfinished runs and details only the latest eight turns", () => {
    const runs = Array.from({ length: 10 }, (_, index) =>
      run({
        runId: `r${index}`,
        startedAt: `2026-12-20T10:${String(index).padStart(2, "0")}:00Z`,
        conversation: "c",
        result: { mode: "question", summary: `réponse ${index}`, answer: "détails" },
      }),
    );
    runs.push(
      run({ runId: "live", startedAt: "2026-12-20T11:00:00Z", conversation: "c", endedAt: null }),
    );
    const history = historyOf(groupConversations(runs)[0]!);
    expect(history).toHaveLength(10);
    expect(history.map((turn) => turn.details !== "").indexOf(true)).toBe(2);
    expect(history.at(-1)!.summary).toBe("réponse 9");
  });
});

describe("projectRootOf", () => {
  it("reads the project from a stopped run's tag when no result says it", () => {
    const stopped = {
      ...run({ runId: "a", startedAt: "2026-12-20T10:00:00Z", conversation: "c" }),
      tags: ["conv:c", "project:C:\\demo"],
    } as WorkflowRun;
    expect(projectRootOf(groupConversations([stopped])[0]!)).toBe("C:\\demo");
  });

  it("is null for a conversation without a project", () => {
    const conversation = groupConversations([
      run({
        runId: "a",
        startedAt: "2026-12-20T10:00:00Z",
        conversation: "c",
        result: { mode: "question", noProject: true, project: "C:\\home" },
      }),
    ])[0]!;
    expect(projectRootOf(conversation)).toBeNull();
  });
});

describe("progressOf", () => {
  const steps = (...names: ReadonlyArray<string>) => names.map((name) => ({ name, result: null }));

  it("has no stages for a question", () => {
    expect(progressOf(steps("lead", "answer-chatgpt", "final-answer"))).toBeNull();
  });

  it("follows a code request to the decision, and never goes back", () => {
    expect(progressOf(steps("lead", "plan"))?.stage).toBe(0);
    const advised = ["lead", "plan", "advice-plan-chatgpt", "decide-plan", "plan-ok"];
    expect(progressOf(steps(...advised, "plan-revise-1"))?.stage).toBe(1);
    expect(progressOf(steps(...advised, "tests-chatgpt"))?.stage).toBe(2);
    expect(progressOf(steps(...advised, "develop", "tests-1", "decide-1"))?.stage).toBe(3);
    expect(progressOf(steps(...advised, "develop", "tests-final-1", "result-ok"))).toEqual({
      stage: 4,
      adviceSkipped: false,
      testsFailed: false,
    });
  });

  it("goes by the newest test run", () => {
    const tested = (name: string, passed: boolean) => ({ name, result: { passed } });
    const start = steps("plan", "develop");
    expect(progressOf([...start, tested("tests-1", false)])?.testsFailed).toBe(true);
    expect(
      progressOf([...start, tested("tests-1", false), tested("tests-final-1", true)])?.testsFailed,
    ).toBe(false);
  });

  it("notes when a small change skipped the advice", () => {
    expect(progressOf(steps("lead", "plan", "develop"))).toEqual({
      stage: 2,
      adviceSkipped: true,
      testsFailed: false,
    });
  });
});

describe("stepLine", () => {
  const line = (name: string, result: unknown, kind = "agent") =>
    stepLine({ name, kind, result, said: null } as Parameters<typeof stepLine>[0]);

  it("sums up each kind of step in one line", () => {
    expect(line("plan", { summary: "On ajoute **un total**.\nPuis on teste." })).toBe(
      "On ajoute un total. Puis on teste.",
    );
    expect(
      line("review-1-gemini", { opinion: "concerns", findings: [{ issue: "Total faux." }] }),
    ).toBe("J'ai des remarques. Total faux.");
    expect(line("tests-1", { passed: false, output: "x" }, "step")).toBe("❌ Des tests échouent.");
    expect(line("tests-chatgpt", { files: [{}, {}] })).toBe(
      "J'ai écrit 2 fichiers de test pour Claude.",
    );
    expect(line("diff", { stat: " a.js | 2 +-\n 1 file changed, 1 insertion(+)" }, "step")).toBe(
      "1 fichier modifié",
    );
  });

  it("leaves short messages and the person's own unfolded", () => {
    expect(line("lead", { kind: "code", reason: "x" })).toBe("");
    expect(line("plan-ok", { choice: "go" }, "ask")).toBe("");
  });
});

it("lists the files of a diff stat", () => {
  expect(
    filesInStat(
      " src/cart.js | 8 ++++\n test/a.test.js | 20 ++\n 2 files changed, 28 insertions(+)",
    ),
  ).toEqual(["src/cart.js", "test/a.test.js"]);
});

describe("À retenir", () => {
  const everywhere = { text: "Je parle français", project: null };
  const here = { text: "Clients artisans", project: "C:\\a" };
  const elsewhere = { text: "Autre", project: "C:\\b" };

  it("sends what holds everywhere and what is about the project, nothing else", () => {
    expect(contextFor([here, elsewhere, everywhere], "C:\\a")).toEqual([everywhere, here]);
    expect(contextFor([here, everywhere], null)).toEqual([everywhere]);
  });

  it("adds once, tidied, and stays bounded", () => {
    expect(addContext([here], { text: " Clients  artisans ", project: "C:\\a" })).toEqual([here]);
    expect(addContext([], { text: "  ", project: null })).toEqual([]);
    const many = Array.from({ length: 40 }, (_, index) => ({ text: `${index}`, project: null }));
    const next = addContext(many, everywhere);
    expect(next).toHaveLength(40);
    expect(next.at(-1)).toEqual(everywhere);
  });
});

describe("after an undo", () => {
  const conversation = (choice: string) => ({
    id: "c",
    runs: [
      run({
        runId: "a",
        startedAt: "1",
        result: { mode: "code", choice: "keep", branch: "nkr/conseil-a" },
      }),
      run({
        runId: "b",
        startedAt: "2",
        result: { mode: "code", choice, branch: "nkr/conseil-b" },
      }),
    ],
  });

  it("starts the next change from the project, and tells the AIs the code is gone", () => {
    expect(keptBranchOf(conversation("undone"))).toBeNull();
    expect(historyOf(conversation("undone")).at(-1)!.details).toContain("retiré du projet");
  });
});

it("keeps older turns in one line each", () => {
  const runs = Array.from({ length: 12 }, (_, index) =>
    run({
      runId: `${index}`,
      startedAt: `${index}`,
      result: { mode: "question", request: `q${index}`, summary: "s".repeat(500), answer: "a" },
    }),
  );
  const history = historyOf({ id: "c", runs });
  expect(history).toHaveLength(12);
  expect(history[0]).toMatchObject({ request: "q0", details: "" });
  expect(history[0]!.summary).toHaveLength(200);
  expect(history[11]).toMatchObject({ details: "a" });
});

describe("newsOf", () => {
  const conseil = (runId: string, ended: boolean, mode = "question") =>
    ({
      ...run({ runId, startedAt: "1", endedAt: ended ? "2" : null, result: { mode } }),
      workflow: "nkr-conseil",
      status: ended ? "completed" : "running",
    }) as WorkflowRun;
  const ask = { runId: "a", name: "plan-ok" };

  it("says nothing of what was there at the start, then announces each thing once", () => {
    const first = newsOf(null, [conseil("a", false)], [ask]);
    expect(first.news).toEqual([]);
    const second = newsOf(
      first.next,
      [conseil("a", false)],
      [ask, { runId: "a", name: "result-ok" }],
    );
    expect(second.news.map((item) => item.kind)).toEqual(["question"]);
    expect(
      newsOf(second.next, [conseil("a", false)], [{ runId: "a", name: "result-ok" }]).news,
    ).toEqual([]);
  });

  it("announces a pause once", () => {
    const paused = { ...conseil("a", false), status: "paused" } as WorkflowRun;
    const { next } = newsOf(null, [conseil("a", false)], []);
    const second = newsOf(next, [paused], []);
    expect(second.news.map((item) => item.kind)).toEqual(["paused"]);
    expect(newsOf(second.next, [paused], []).news).toEqual([]);
  });

  it("announces an answer, not code the person just decided on", () => {
    const { next } = newsOf(null, [conseil("a", false), conseil("b", false)], []);
    const { news } = newsOf(next, [conseil("a", true), conseil("b", true, "code")], []);
    expect(news.map((item) => `${item.kind} ${item.run.runId}`)).toEqual(["done a"]);
  });
});

it("files each conversation once: live first, then its project, without one, or removed", () => {
  const item = (id: string, root: string | null, at: number, live = false) => ({
    id,
    root,
    at,
    live,
  });
  const folders = folderConversations(
    [
      item("old", "a", 1),
      item("new", "a", 5),
      item("busy", "b", 9, true),
      item("question", null, 3),
      item("lost", "gone", 2),
    ],
    ["a", "b", "just-added"].map((workspaceRoot, index) => ({
      workspaceRoot,
      createdAt: new Date([0, 0, 7][index]!).toISOString(),
    })),
  );
  const ids = (list: ReadonlyArray<{ readonly id: string }>) => list.map(({ id }) => id);
  expect(ids(folders.live)).toEqual(["busy"]);
  expect(
    folders.projects.map(({ project, items }) => [project.workspaceRoot, ids(items)]),
  ).toEqual([
    ["b", []],
    ["just-added", []],
    ["a", ["new", "old"]],
  ]);
  expect(ids(folders.noProject)).toEqual(["question"]);
  expect(ids(folders.removed)).toEqual(["lost"]);
});

it("shows the whole request of a run that has no result", () => {
  const stopped = {
    ...run({ runId: "a", startedAt: "1" }),
    tags: ["request:une très longue demande"],
  };
  expect(requestOf(stopped)).toBe("une très longue demande");
});
