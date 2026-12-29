// NKR WorkGroup: how Conseil runs group into conversations, and what each new message is told
// about the ones before it. Kept apart from the page so it can be tested without React.
import type { WorkflowQuestion, WorkflowRun, WorkflowStep } from "@t3tools/contracts";
import type { ConseilContextItem } from "@t3tools/contracts/settings";

export type Json = Record<string, unknown>;
export const asRecord = (value: unknown): Json | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
export const asText = (value: unknown): string => (typeof value === "string" ? value : "");
export const asList = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? value : [];
export const asStrings = (value: unknown): ReadonlyArray<string> =>
  asList(value).filter((item): item is string => typeof item === "string");

/** Several Conseils in a row, each one the next message of the same conversation. */
export interface ConseilConversation {
  readonly id: string;
  /** Oldest first. */
  readonly runs: ReadonlyArray<WorkflowRun>;
}

const CONVERSATION_TAG = "conv:";
// Bounds what is resent with each message: the latest turns matter most.
const HISTORY_TURNS = 8;
const HISTORY_DETAIL_CHARS = 1500;
// Older turns still travel, in one line each, so a long conversation keeps its thread.
const HISTORY_OLDER_TURNS = 30;
const HISTORY_OLDER_CHARS = 200;

export function conversationIdOf(run: WorkflowRun): string {
  const tag = run.tags?.find((candidate) => candidate.startsWith(CONVERSATION_TAG));
  return tag === undefined ? run.runId : tag.slice(CONVERSATION_TAG.length);
}

export function groupConversations(
  runs: ReadonlyArray<WorkflowRun>,
): ReadonlyArray<ConseilConversation> {
  const byId = new Map<string, WorkflowRun[]>();
  for (const run of runs) {
    const id = conversationIdOf(run);
    const list = byId.get(id) ?? [];
    list.push(run);
    byId.set(id, list);
  }
  return [...byId.entries()]
    .map(([id, list]) => ({
      id,
      runs: list.toSorted((left, right) => left.startedAt.localeCompare(right.startedAt)),
    }))
    .toSorted((left, right) =>
      right.runs.at(-1)!.startedAt.localeCompare(left.runs.at(-1)!.startedAt),
    );
}

export const requestOf = (run: WorkflowRun) =>
  asText(asRecord(run.result)?.request) ||
  run.tags?.find((tag) => tag.startsWith("request:"))?.slice("request:".length) ||
  run.title.replace(/^Conseil : /, "");

/** What the next Conseil of a conversation is told about the ones before it. */
export function historyOf(conversation: ConseilConversation) {
  const ended = conversation.runs
    .filter((run) => run.endedAt !== null)
    .slice(-(HISTORY_TURNS + HISTORY_OLDER_TURNS));
  const turns = ended.map((run) => {
    const result = asRecord(run.result);
    const mode = asText(result?.mode) || "inconnu";
    if (result === null) {
      return {
        request: requestOf(run),
        mode,
        summary: `Conseil arrêté${run.detail ? ` : ${run.detail}` : ""}.`,
        details: "",
      };
    }
    if (mode === "code") {
      const files = asStrings(result.filesChanged).join(", ");
      const kept =
        result.choice === "undone"
          ? "retiré du projet par l'humain"
          : result.choice === "keep" || result.choice === "apply"
            ? "gardé par l'humain"
            : "non gardé par l'humain";
      return {
        request: requestOf(run),
        mode,
        summary: asText(result.summary).slice(0, HISTORY_DETAIL_CHARS),
        details: `Branche ${asText(result.branch)} (${kept}) ; tests ${result.testsPassed === true ? "OK" : "en échec"} ; fichiers : ${files || "aucun"}`,
      };
    }
    return {
      request: requestOf(run),
      mode,
      summary: asText(result.summary) || asText(result.answer).slice(0, 300),
      details: asText(result.answer).slice(0, HISTORY_DETAIL_CHARS),
    };
  });
  return turns.map((turn, index) =>
    index >= turns.length - HISTORY_TURNS
      ? turn
      : {
          ...turn,
          request: turn.request.slice(0, HISTORY_OLDER_CHARS),
          summary: turn.summary.slice(0, HISTORY_OLDER_CHARS),
          details: "",
        },
  );
}

/** The project folder the conversation works in; null for a conversation without one. */
export function projectRootOf(conversation: ConseilConversation): string | null {
  for (const run of conversation.runs.toReversed()) {
    const result = asRecord(run.result);
    if (result?.noProject === true) return null;
    if (asText(result?.project)) return asText(result?.project);
    // A running or stopped Conseil has no result yet; it tags its project when it starts.
    const tagged = run.tags?.find((tag) => tag.startsWith("project:"));
    if (tagged !== undefined) return tagged.slice("project:".length);
  }
  return null;
}

/** One line of the sidebar, whatever kind of conversation it is. */
export interface ListedConversation {
  /** Its project's folder; null without a project. */
  readonly root: string | null;
  readonly at: number;
  /** Works right now, or waits for the person. */
  readonly live: boolean;
}

/**
 * The sidebar's folders. What is live comes first and nowhere else; a project comes before
 * another by its latest conversation, or by when it was added.
 */
export function folderConversations<
  Item extends ListedConversation,
  Project extends { readonly workspaceRoot: string; readonly createdAt: string },
>(items: ReadonlyArray<Item>, projects: ReadonlyArray<Project>) {
  const newestFirst = items.toSorted((left, right) => right.at - left.at);
  const rest = newestFirst.filter((item) => !item.live);
  const roots = new Set(projects.map((project) => project.workspaceRoot));
  return {
    live: newestFirst.filter((item) => item.live),
    projects: projects
      .map((project) => {
        const own = newestFirst.filter((item) => item.root === project.workspaceRoot);
        return {
          project,
          items: own.filter((item) => !item.live),
          at: Math.max(Date.parse(project.createdAt), own[0]?.at ?? 0),
        };
      })
      .toSorted((left, right) => right.at - left.at),
    noProject: rest.filter((item) => item.root === null),
    removed: rest.filter((item) => item.root !== null && !roots.has(item.root)),
  };
}

/**
 * The newest code the person kept aside in this conversation, which the next change builds on.
 * Once code is applied, the project folder already holds it, so the next change starts from there.
 */
export function keptBranchOf(conversation: ConseilConversation): string | null {
  for (const run of conversation.runs.toReversed()) {
    const result = asRecord(run.result);
    if (result?.mode !== "code" || !asText(result.branch)) continue;
    if (result.choice === "undone") return null;
    if (result.choice === "apply" && asRecord(result.applied)?.ok !== false) return null;
    if (result.choice === "keep" || result.choice === "apply") return asText(result.branch);
  }
  return null;
}

/** A code request's stages, in order, as the person follows them. */
export const STAGES = ["Plan", "Avis", "Code", "Tests", "Ta décision"] as const;

function stageOfStep(name: string): number {
  if (name === "result-ok") return 4;
  if (/^(tests|review|decide)-(final-)?\d/.test(name)) return 3;
  if (/^(tests-chatgpt|start-point|develop(-\d+)?|tests-stage-\d+)$/.test(name)) return 2;
  if (name.startsWith("advice-plan") || name === "decide-plan" || name === "plan-revised") return 1;
  return name === "plan" ? 0 : -1;
}

/** How far a code request got (an index in STAGES); null when the run writes no code. */
export function progressOf(steps: ReadonlyArray<Pick<WorkflowStep, "name" | "result">>): {
  readonly stage: number;
  readonly adviceSkipped: boolean;
  readonly testsFailed: boolean;
} | null {
  const reached = steps.map((step) => stageOfStep(step.name));
  if (!reached.includes(0)) return null;
  const stage = Math.max(...reached);
  const lastTests = steps.findLast((step) => /^tests-(final-)?\d/.test(step.name));
  return {
    stage,
    adviceSkipped: stage > 1 && !reached.includes(1),
    testsFailed: asRecord(lastTests?.result)?.passed === false,
  };
}

const count = (total: number, one: string, many = `${one}s`) =>
  `${total} ${total > 1 ? many : one}`;
const oneLine = (text: string) => text.replace(/[*`#]/g, "").replace(/\s+/g, " ").trim();

/** A step in one line, for its folded message; "" when the message is short enough to show whole. */
export function stepLine(step: Pick<WorkflowStep, "name" | "kind" | "result" | "said">): string {
  const { name } = step;
  if (step.kind === "ask" || name === "attachments" || name === "detect-tests") return "";
  const result = asRecord(step.result);
  if (result === null) return oneLine(step.said ?? "");
  if (name === "lead" && (result.kind === "code" || result.kind === "clarify")) return "";
  if (name === "diff") {
    const files = /(\d+) files? changed/.exec(asText(result.stat))?.[1];
    return files === undefined
      ? ""
      : `${count(Number(files), "fichier modifié", "fichiers modifiés")}`;
  }
  if (name === "tests-chatgpt") {
    return `J'ai écrit ${count(asList(result.files).length, "fichier")} de test pour Claude.`;
  }
  if (name.startsWith("tests-")) {
    return result.passed === true ? "✅ Tous les tests passent." : "❌ Des tests échouent.";
  }
  if (name.startsWith("advice-") || name.startsWith("review-")) {
    const first = asText(asRecord(asList(result.findings)[0])?.issue);
    const remarks = [...asStrings(result.points), ...(first === "" ? [] : [first])];
    const verdict = result.opinion === "good" ? "Ça me paraît bon." : "J'ai des remarques.";
    return oneLine(remarks.length === 0 ? verdict : `${verdict} ${remarks[0]}`);
  }
  if (name.startsWith("decide-")) return oneLine(asText(asRecord(result.report)?.summary));
  if (name === "plan-revised") return oneLine(`Plan revu : ${asText(result.summary)}`);
  return oneLine(asText(result.summary));
}

/** The files named in a `git diff --stat`. */
export const filesInStat = (stat: string): ReadonlyArray<string> =>
  stat
    .split("\n")
    .filter((line) => line.includes(" | "))
    .map((line) => line.slice(0, line.lastIndexOf(" | ")).trim());

const CONTEXT_MAX_ITEMS = 40;

/** What to keep in mind for a project: what holds everywhere, then what is about it. */
export const contextFor = (items: ReadonlyArray<ConseilContextItem>, project: string | null) => [
  ...items.filter((item) => item.project === null),
  ...items.filter((item) => item.project !== null && item.project === project),
];

/** Adds an item once; past the limit, the oldest one goes. */
export function addContext(
  items: ReadonlyArray<ConseilContextItem>,
  item: ConseilContextItem,
): ReadonlyArray<ConseilContextItem> {
  const text = item.text.replace(/\s+/g, " ").trim();
  if (text === "") return items;
  if (items.some((other) => other.text === text && other.project === item.project)) return items;
  return [...items, { text, project: item.project }].slice(-CONTEXT_MAX_ITEMS);
}

const isPaused = (run: WorkflowRun) => run.endedAt === null && run.status === "paused";

/** Why a Conseil is on pause, in plain words, and when it goes on by itself; null when it is not. */
export function pauseOf(
  run: WorkflowRun,
): { readonly limit: boolean; readonly resumesAt: string | null } | null {
  if (!isPaused(run)) return null;
  return { limit: run.detail?.includes("usage limit") === true, resumesAt: run.resumesAt };
}

export interface NewsSeen {
  readonly questions: ReadonlySet<string>;
  readonly running: ReadonlySet<string>;
  readonly paused: ReadonlySet<string>;
}

/** What is new since last time: a question to answer, or a Conseil that finished. */
export function newsOf(
  seen: NewsSeen | null,
  runs: ReadonlyArray<WorkflowRun>,
  questions: ReadonlyArray<Pick<WorkflowQuestion, "runId" | "name">>,
) {
  const mine = runs.filter((run) => run.workflow === "nkr-conseil");
  const keyOf = (question: Pick<WorkflowQuestion, "runId" | "name">) =>
    `${question.runId}/${question.name}`;
  const next: NewsSeen = {
    questions: new Set(questions.map(keyOf)),
    running: new Set(mine.filter((run) => run.endedAt === null).map((run) => run.runId)),
    paused: new Set(mine.filter(isPaused).map((run) => run.runId)),
  };
  const news: Array<{
    readonly kind: "question" | "done" | "paused";
    readonly run: WorkflowRun;
  }> = [];
  // What was already there when the app opened is not news.
  if (seen === null) return { news, next };
  for (const question of questions) {
    if (seen.questions.has(keyOf(question))) continue;
    const run = mine.find((candidate) => candidate.runId === question.runId);
    if (run !== undefined) news.push({ kind: "question", run });
  }
  for (const run of mine) {
    if (next.paused.has(run.runId) && !seen.paused.has(run.runId)) {
      news.push({ kind: "paused", run });
    }
    if (run.status !== "completed" || !seen.running.has(run.runId)) continue;
    // Code ends right after the person's own click: nothing to announce.
    if (asRecord(run.result)?.mode === "code") continue;
    news.push({ kind: "done", run });
  }
  return { news, next };
}
