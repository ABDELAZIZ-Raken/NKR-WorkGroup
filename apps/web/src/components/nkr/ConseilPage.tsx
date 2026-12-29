// NKR WorkGroup: the Conseil as one conversation. Claude leads, ChatGPT and Gemini advise; every
// step of the run shows as a message from one of them, and the questions to the person are
// answered with buttons in the conversation. The run itself is the `nkr-conseil` workflow.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  EnvironmentId,
  ThreadId,
  type WorkflowQuestion,
  type WorkflowRun,
  type WorkflowStep,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import {
  ArrowUpIcon,
  BellIcon,
  BellOffIcon,
  ChevronRightIcon,
  CodeIcon,
  LoaderCircleIcon,
  MessageCircleQuestionIcon,
  MonitorIcon,
  PaperclipIcon,
  PlusIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { useLocalStorage } from "../../hooks/useLocalStorage";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn, newMessageId, newThreadId } from "../../lib/utils";
import { useProjects, useQuietThreadShell } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { primaryServerProvidersAtom, serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { terminalEnvironment } from "../../state/terminal";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { AiAvatar, CouncilMarks, type Speaker } from "./AiAvatar";
import { ConseilContextButton, RememberProposal, useConseilContext } from "./ConseilContext";
import { useConseilNotify } from "./ConseilNotifier";
import { type Depth, DEPTHS, useDepth } from "./depth";
import { DIRECT_MODEL, directFilesError, routeOf, useWorkMode } from "./directMode";
import { limitWarningOf } from "./aiStatus";
import { PREVIEW_TERMINAL, ProjectPreview } from "./ProjectPreview";
import { useProjectCare } from "./useProjectCare";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../WorkspaceBreadcrumb";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import ChatMarkdown from "../ChatMarkdown";
import {
  asList,
  asRecord,
  asStrings,
  asText,
  type ConseilConversation,
  contextFor,
  filesInStat,
  groupConversations,
  historyOf,
  type Json,
  keptBranchOf,
  pauseOf,
  progressOf,
  projectRootOf,
  requestOf,
  STAGES,
  stepLine,
} from "./conversations";

export const CONSEIL_WORKFLOW = "nkr-conseil";

// Deleted Conseils leave the list here; the server keeps the run's history, since erasing a
// workflow run is only safe once its engine journal is gone.
export const DELETED_CONSEILS_KEY = "nkr:conseil:deleted";
export const DeletedConseils = Schema.Array(Schema.String);
const NO_PROJECT = "none";
const ADD_PROJECT = "add";

// The accounts and models named in nkr/workflows/conseil.ts.
const LIMITED_AIS = [
  { id: "claudeAgent", name: "Claude", model: DIRECT_MODEL.model },
  { id: "codex", name: "ChatGPT", model: "gpt-6-luna" },
  { id: "antigravity", name: "Gemini", model: "gemini-4-hydrogen" },
] as const;

const MAX_FILES = 10;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

async function toBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  // Chunked: String.fromCharCode on a whole large file overflows the call stack.
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary);
}

const CONSENSUS_LABELS: Record<string, { readonly label: string; readonly tone: string }> = {
  agree: { label: "D'accord sur l'essentiel", tone: "bg-success/15 text-success-foreground" },
  partial: { label: "Accord partiel", tone: "bg-warning/15 text-warning-foreground" },
  disagree: { label: "Désaccord", tone: "bg-destructive/15 text-destructive-foreground" },
};
const CONFIDENCE_LABELS: Record<string, string> = {
  high: "élevée",
  medium: "moyenne",
  low: "faible",
};

// crypto.randomUUID only exists on secure pages (https, localhost); a remote http:// client lacks it.
const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");

export interface ConseilSearch {
  readonly run?: string | undefined;
  /** The project a new conversation starts in. */
  readonly project?: string | undefined;
}

const SPEAKERS: Record<
  Speaker,
  { readonly name: string; readonly role: string; readonly tone: string }
> = {
  claude: { name: "Claude", role: "chef", tone: "text-[#c96442] dark:text-[#e08a6b]" },
  chatgpt: {
    name: "ChatGPT",
    role: "conseiller",
    tone: "text-emerald-700 dark:text-emerald-300",
  },
  gemini: { name: "Gemini", role: "conseiller", tone: "text-indigo-600 dark:text-indigo-300" },
  tests: { name: "Tests", role: "arbitre", tone: "text-violet-700 dark:text-violet-300" },
  you: { name: "Toi", role: "", tone: "text-foreground" },
  system: { name: "Conseil", role: "", tone: "text-foreground" },
};

/** Starters on the empty screen: they fill the box, the person edits and sends. */
const EXAMPLES = [
  {
    label: "Poser une question",
    hint: "Claude répond vite, les deux autres vérifient si tu veux.",
    Icon: MessageCircleQuestionIcon,
    task: "Quelle est la différence entre la RAM et le stockage, en termes simples ?",
    needsProject: false,
  },
  {
    label: "Vérifier mon PC",
    hint: "Ils regardent ton ordinateur, sans rien changer.",
    Icon: MonitorIcon,
    task: "Pourquoi mon PC est-il lent au démarrage ? Regarde ce qui se lance et dis-moi quoi désactiver.",
    needsProject: false,
  },
  {
    label: "Coder dans mon projet",
    hint: "Plan, code, relecture et tests, puis tu décides.",
    Icon: CodeIcon,
    task: "Lis mon projet, explique-moi en 5 lignes ce qu'il fait, puis propose la prochaine amélioration utile.",
    needsProject: true,
  },
] as const;

const CHOICE_LABELS: Record<string, string> = {
  go: "Lancer le code",
  change: "Répondre à Claude",
  stop: "Arrêter",
  apply: "✅ Mettre dans mon projet",
  keep: "📦 Garder pour plus tard",
  discard: "🗑️ Jeter",
};

/** Usual time and who works, from the runs measured so far; waiting for the person not counted. */
const ESTIMATES: Record<Depth, { readonly question: string; readonly project: string }> = {
  fast: { question: "~30 s · Claude seul", project: "~2 min · Claude seul" },
  normal: { question: "~30 s · Claude seul (~2 min à 3 IA)", project: "~2 à 6 min · 3 IA" },
  deep: { question: "~2 min · 3 IA", project: "~4 à 10 min · 3 IA" },
};

const SEVERITY_LABELS: Record<string, string> = {
  blocker: "Bloquant",
  major: "Important",
  minor: "Détail",
};

// --- Reading step results (they are JSON the workflow produced) -------------------------------

function speakerOf(step: WorkflowStep): Speaker {
  if (step.kind === "ask") return "you";
  if (step.name === "attachments") return "you";
  if (step.name === "diff" || step.name === "detect-tests") return "system";
  if (step.name === "plan-revised") return "claude";
  if (step.kind === "step") return "tests";
  if (step.name.endsWith("-chatgpt")) return "chatgpt";
  if (step.name.endsWith("-gemini")) return "gemini";
  return "claude";
}

/** What a step says, in plain words; null to leave the step out of the conversation. */
function stepBody(step: WorkflowStep): ReactNode {
  const result = asRecord(step.result);
  const name = step.name;
  // Shown by the short "plan-revised" step: this one can pass the journal's size cap.
  if (name === "decide-plan") return null;
  if (name === "attachments") {
    const names = asStrings(step.result).map((file) => file.replace(/^.*[\\/]\d+-/, ""));
    return names.length === 0 ? null : <Bullets title="Fichiers joints" items={names} />;
  }
  if (name === "detect-tests") {
    const command = asText(step.result);
    return command === "" ? null : (
      <p>
        Commande de test trouvée dans le projet : <code>{command}</code>
      </p>
    );
  }
  if (result === null) return step.said ?? null;
  if (name === "diff") return <DiffView changes={result} />;

  const evidenceList = (value: unknown) =>
    asList(value)
      .map(asRecord)
      .filter((item): item is Json => item !== null)
      .map((item) => `${asText(item.command)} → ${asText(item.finding)}`);

  if (name === "lead") {
    // The real plan follows in its own message; this first draft would only repeat it.
    if (result.kind === "code") {
      return <p className="text-muted-foreground">Il faut toucher au code. Je prépare un plan.</p>;
    }
    if (result.kind === "clarify") {
      return (
        <>
          <p className="font-medium">Avant de commencer, j'ai besoin de savoir :</p>
          <Bullets items={asStrings(result.questions)} />
          <p className="mt-2 text-xs text-muted-foreground">Réponds dans le champ en bas.</p>
        </>
      );
    }
    return (
      <>
        <p className="text-xs text-muted-foreground">
          {result.kind === "pc"
            ? "Question sur ton PC"
            : result.kind === "review"
              ? "Revue de code"
              : "Question"}{" "}
          : {asText(result.reason)}
        </p>
        {asText(result.summary) ? (
          <Md className="mt-2 font-semibold" text={asText(result.summary)} />
        ) : null}
        <Md className="mt-2" text={asText(result.answer)} />
        <Bullets title="Ce que j'ai vérifié sur ton PC" items={evidenceList(result.evidence)} />
        <Bullets title="Actions proposées (rien n'a été fait)" items={asStrings(result.actions)} />
      </>
    );
  }
  if (name === "final-answer") {
    const rejected = asList(result.rejected)
      .map(asRecord)
      .filter((item): item is Json => item !== null)
      .map(
        (item) =>
          `${asText(item.from)} : « ${asText(item.point).replace(/^[«"\s]+|[»"\s]+$/g, "")} » — ${asText(item.why)}`,
      );
    const disagreements = asList(result.disagreements)
      .map(asRecord)
      .filter((item): item is Json => item !== null);
    const consensus = CONSENSUS_LABELS[asText(result.consensus)];
    const confidence = CONFIDENCE_LABELS[asText(result.confidence)];
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold tracking-wide text-primary uppercase">
            Réponse finale
          </p>
          {consensus ? (
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", consensus.tone)}>
              {consensus.label}
            </span>
          ) : null}
          {confidence ? (
            <span className="text-xs text-muted-foreground">Confiance : {confidence}</span>
          ) : null}
        </div>
        {asText(result.summary) ? (
          <Md className="mt-2 text-base font-semibold" text={asText(result.summary)} />
        ) : null}
        <Md className="mt-2" text={asText(result.answer)} />
        {disagreements.length > 0 ? (
          <div className="mt-3 rounded-lg border border-warning/40 bg-warning/5 p-3">
            <p className="text-xs font-semibold">Points de désaccord</p>
            {disagreements.map((item, index) => {
              const positions = asRecord(item.positions) ?? {};
              return (
                <div key={index} className="mt-2">
                  <p className="font-medium">{asText(item.point)}</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted-foreground">
                    {Object.entries(positions).map(([who, position]) => (
                      <li key={who}>
                        <span className="font-medium text-foreground">{who}</span> :{" "}
                        {asText(position)}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-1">
                    <span className="font-medium">Retenu :</span> {asText(item.resolution)}
                  </p>
                </div>
              );
            })}
          </div>
        ) : null}
        <Bullets title="Points d'accord" items={asStrings(result.agreements)} />
        <Bullets title="Actions proposées (rien n'a été fait)" items={asStrings(result.actions)} />
        <Bullets title="Repris des autres" items={asStrings(result.accepted)} />
        <Bullets title="Écarté (et pourquoi)" items={rejected} />
      </>
    );
  }
  if (name.startsWith("answer-")) {
    return (
      <>
        <p className="text-xs text-muted-foreground">Sa réponse, sans avoir vu celle de Claude</p>
        {asText(result.summary) ? (
          <Md className="mt-2 font-semibold" text={asText(result.summary)} />
        ) : null}
        <Md className="mt-2" text={asText(result.answer)} />
        <Bullets title="Ce que j'ai vérifié sur ton PC" items={evidenceList(result.evidence)} />
        <Bullets title="Actions proposées (rien n'a été fait)" items={asStrings(result.actions)} />
      </>
    );
  }

  if (name.startsWith("research-")) {
    return (
      <>
        <Md text={asText(result.summary)} />
        <Bullets title="Fichiers concernés" items={asStrings(result.relevantFiles)} />
        <Bullets title="Pièges à éviter" items={asStrings(result.pitfalls)} />
      </>
    );
  }
  if (name === "plan" || name.startsWith("plan-revise-")) {
    return (
      <>
        <Md text={asText(result.summary)} />
        <TechnicalDetails steps={result.steps} risks={result.risks} />
      </>
    );
  }
  if (name.startsWith("advice-") || name.startsWith("review-") || name.startsWith("critique-")) {
    const found = asList(result.findings)
      .map(asRecord)
      .filter((finding): finding is Json => finding !== null);
    const findings = found.map((finding) => {
      const severity = asText(finding.severity);
      return `${SEVERITY_LABELS[severity] ?? severity} : ${asText(finding.issue)}`;
    });
    const technical = [
      ...asStrings(result.technical),
      ...found.map((finding) =>
        [asText(finding.file), asText(finding.technical)].filter(Boolean).join(" : "),
      ),
    ].filter(Boolean);
    return (
      <>
        <p className="font-medium">
          {result.opinion === "good" || result.verdict === "approve"
            ? "Ça me paraît bon."
            : "J'ai des remarques."}
        </p>
        <Bullets items={[...asStrings(result.points), ...findings]} />
        <Bullets title="Mes vérifications sur ton PC" items={evidenceList(result.checks)} />
        <Bullets title="Suggestions" items={asStrings(result.suggestions)} />
        {technical.length === 0 ? null : (
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
              Détails techniques
            </summary>
            <Bullets items={technical} />
          </details>
        )}
      </>
    );
  }
  if (name === "plan-revised" || name.startsWith("decide-")) {
    const report = asRecord(result.report);
    const rejected = asList(result.rejected)
      .map(asRecord)
      .filter((item): item is Json => item !== null)
      .map(
        (item) =>
          `${asText(item.from)} : « ${asText(item.point).replace(/^[«"\s]+|[»"\s]+$/g, "")} » — ${asText(item.why)}`,
      );
    return (
      <>
        {report === null ? null : <p>{asText(report.summary)}</p>}
        {name === "plan-revised" ? (
          <>
            <p className="text-xs text-muted-foreground">Plan revu après les avis :</p>
            <Md text={asText(result.summary)} />
          </>
        ) : null}
        {asStrings(result.accepted).length + rejected.length === 0 ? null : (
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
              Avis des conseillers : {asStrings(result.accepted).length} repris, {rejected.length}{" "}
              refusé{rejected.length > 1 ? "s" : ""}
            </summary>
            <Bullets title="Avis retenus" items={asStrings(result.accepted)} />
            <Bullets title="Avis refusés (et pourquoi)" items={rejected} />
          </details>
        )}
        {result.done === true ? <p className="font-medium">Pour moi, c'est terminé.</p> : null}
      </>
    );
  }
  if (name.startsWith("tests-chatgpt")) {
    const files = asList(result.files)
      .map(asRecord)
      .filter((file): file is Json => file !== null)
      .map((file) => asText(file.path));
    return (
      <>
        <p>J'ai écrit {files.length} fichier(s) de test pour Claude.</p>
        <Bullets items={files} />
        {asText(result.notes) ? (
          <p className="text-muted-foreground">{asText(result.notes)}</p>
        ) : null}
      </>
    );
  }
  if (name === "develop") {
    return (
      <>
        <Md text={asText(result.summary)} />
        <Bullets title="Fichiers modifiés" items={asStrings(result.filesChanged)} />
      </>
    );
  }
  if (name.startsWith("tests-")) {
    return (
      <>
        <p className="font-medium">
          {result.passed === true ? "✅ Tous les tests passent." : "❌ Des tests échouent."}
          {name === "tests-project" ? " (dans ton projet)" : ""}
        </p>
        <details className="mt-1">
          <summary className="cursor-pointer text-xs text-muted-foreground">Voir la sortie</summary>
          <pre className="mt-1 max-h-64 overflow-auto rounded bg-muted p-2 text-2xs whitespace-pre-wrap">
            {asText(result.output)}
          </pre>
        </details>
      </>
    );
  }
  if (step.kind === "ask") {
    const choice = asText(result.choice);
    return (
      <p>
        {CHOICE_LABELS[choice] ?? choice}
        {asText(result.reason) ? ` — ${asText(result.reason)}` : ""}
      </p>
    );
  }
  return step.said ?? null;
}

/** What a working agent is doing now, from its thread's live state. */
function LiveStatus(props: { readonly environmentId: EnvironmentId; readonly step: WorkflowStep }) {
  const { step } = props;
  const shell = useQuietThreadShell(
    step.threadId === null
      ? null
      : scopeThreadRef(
          step.environmentId === null
            ? props.environmentId
            : EnvironmentId.make(step.environmentId),
          ThreadId.make(step.threadId),
        ),
  );
  const state =
    shell === null
      ? workingLabel(step)
      : shell.hasPendingApprovals === true
        ? "attend ton approbation (ouvre « voir son travail »)"
        : shell.hasPendingUserInput === true
          ? "te pose une question (ouvre « voir son travail »)"
          : shell.runtime?.status === "preparing" || shell.runtime?.status === "starting"
            ? "démarre…"
            : workingLabel(step);
  return <>{state}</>;
}

function DiffView(props: { readonly changes: Json }) {
  const patch = asText(props.changes.patch);
  if (patch === "") return <p className="text-muted-foreground">Aucun fichier modifié.</p>;
  return (
    <>
      <Bullets title="Fichiers modifiés" items={filesInStat(asText(props.changes.stat))} />
      <details className="mt-2">
        <summary className="cursor-pointer text-xs text-muted-foreground">
          Voir les lignes modifiées
        </summary>
        <pre className="mt-1 max-h-96 overflow-auto rounded bg-muted p-2 text-2xs">
          {patch.split("\n").map((line, index) => (
            <span
              key={index}
              className={cn(
                "block",
                line.startsWith("+") && !line.startsWith("+++") && "text-success-foreground",
                line.startsWith("-") && !line.startsWith("---") && "text-destructive-foreground",
                line.startsWith("@@") && "text-info-foreground",
              )}
            >
              {line || " "}
            </span>
          ))}
        </pre>
        {props.changes.truncated === true ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Trop long pour tout afficher : seul le début est montré.
          </p>
        ) : null}
      </details>
    </>
  );
}

function Bullets(props: {
  readonly title?: string;
  readonly items: ReadonlyArray<string>;
  readonly ordered?: boolean;
}) {
  if (props.items.length === 0) return null;
  const List = props.ordered ? "ol" : "ul";
  return (
    <div className="mt-2">
      {props.title ? (
        <p className="text-xs font-medium text-muted-foreground">{props.title}</p>
      ) : null}
      <List className={cn("mt-1 space-y-1 pl-5", props.ordered ? "list-decimal" : "list-disc")}>
        {props.items.map((item, index) => (
          <li key={index}>
            <Md text={props.ordered ? item.replace(/^\s*\d+[.)]\s*/, "") : item} />
          </li>
        ))}
      </List>
    </div>
  );
}

// --- Conversation pieces --------------------------------------------------------------------

function Message(props: {
  readonly speaker: Speaker;
  readonly children: ReactNode;
  readonly working?: boolean;
  readonly aside?: ReactNode;
  /** One line shown in place of the message until it is clicked. */
  readonly line?: string;
  /** Starts unfolded, for the message a question is about. */
  readonly unfolded?: boolean;
}) {
  const who = SPEAKERS[props.speaker];
  const mine = props.speaker === "you";
  return (
    <div className={cn("flex gap-3", mine && "flex-row-reverse")}>
      <AiAvatar speaker={props.speaker} />
      <div className={cn("min-w-0 max-w-[85%]", mine && "text-right")}>
        <div
          className={cn(
            "mb-1 flex items-center gap-2 text-xs text-muted-foreground",
            mine && "justify-end",
          )}
        >
          <span className={cn("font-semibold", who.tone)}>{who.name}</span>
          {who.role ? (
            <span className="rounded-full bg-muted px-1.5 py-px text-[10px] tracking-wide uppercase">
              {who.role}
            </span>
          ) : null}
          {props.aside}
        </div>
        <div
          className={cn(
            "rounded-2xl px-4 py-3 text-left text-sm leading-relaxed [overflow-wrap:anywhere]",
            mine
              ? "rounded-tr-md bg-primary text-primary-foreground"
              : "rounded-tl-md border bg-card shadow-xs",
          )}
        >
          {props.working ? (
            <span className="inline-flex items-center gap-2 text-muted-foreground">
              <LoaderCircleIcon className="size-4 animate-spin" aria-hidden />
              {props.children}
            </span>
          ) : props.line ? (
            <details className="group/message" open={props.unfolded === true}>
              <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open/message:rotate-90"
                  aria-hidden
                />
                <span className="min-w-0 truncate group-open/message:hidden">{props.line}</span>
                <span className="hidden text-xs text-muted-foreground group-open/message:inline">
                  <T>Replier</T>
                </span>
              </summary>
              <div className="mt-2">{props.children}</div>
            </details>
          ) : (
            props.children
          )}
        </div>
      </div>
    </div>
  );
}

function workingLabel(step: WorkflowStep): string {
  const name = step.name;
  if (name === "lead") return "lit ta demande et réfléchit…";
  if (name.startsWith("advice-answer")) return "vérifie la réponse de Claude…";
  if (name.startsWith("answer-")) return "répond de son côté, sans voir les autres…";
  if (name === "final-answer") return "compare les trois réponses…";
  if (name.startsWith("research-")) return "explore le projet…";
  if (name === "plan") return "écrit le plan…";
  if (name.startsWith("plan-revise-")) return "revoit le plan avec ta réponse…";
  if (name.startsWith("advice-")) return "lit le plan et prépare son avis…";
  if (name === "decide-plan") return "décide quoi faire des avis…";
  if (name === "tests-chatgpt") return "écrit des tests…";
  if (name === "develop") return "code dans une copie isolée du projet…";
  const stage = /^develop-(\d+)$/.exec(name)?.[1];
  if (stage !== undefined) return `code l'étape ${stage} du chantier…`;
  if (name.startsWith("tests-")) return "lancement des tests…";
  if (name.startsWith("review-")) return "relit le code…";
  if (name.startsWith("decide-")) return "corrige et décide…";
  return "travaille…";
}

/** Where a code request stands: Plan → Avis → Code → Tests → Ta décision. */
function Timeline(props: {
  readonly steps: ReadonlyArray<WorkflowStep>;
  readonly status: WorkflowRun["status"];
  readonly ended: boolean;
}) {
  const progress = progressOf(props.steps);
  if (progress === null) return null;
  const finished = props.status === "completed";
  return (
    <ol
      aria-label="Progression"
      className={cn(
        "flex items-center gap-1 rounded-full border bg-card px-3 py-1.5 text-xs shadow-xs sm:gap-2",
        // Kept in view while the messages scroll under it.
        !props.ended && "sticky top-2 z-10",
      )}
    >
      {STAGES.map((stage, index) => {
        const skipped = index === 1 && progress.adviceSkipped;
        const failed = index === 3 && progress.testsFailed && (finished || progress.stage > 3);
        const done = !skipped && !failed && (finished || index < progress.stage);
        const current = !finished && index === progress.stage;
        return (
          <li
            key={stage}
            aria-current={current ? "step" : undefined}
            title={skipped ? "Étape sautée : petit changement ou mode Rapide" : undefined}
            className={cn(
              "flex items-center gap-1 sm:gap-2",
              index > 0 && "flex-auto",
              current ? "font-semibold text-primary" : "text-muted-foreground",
              done && "text-foreground",
            )}
          >
            {index > 0 ? <span className="h-px min-w-1 flex-1 bg-border" aria-hidden /> : null}
            <span
              className={cn(
                "grid size-4 shrink-0 place-items-center rounded-full border text-[10px]",
                done && "border-success/40 bg-success/15 text-success-foreground",
                current && "border-primary bg-primary text-primary-foreground",
                failed && "border-destructive/40 bg-destructive/15 text-destructive-foreground",
              )}
              aria-hidden
            >
              {done ? "✓" : failed ? "✕" : skipped ? "–" : current && props.ended ? "■" : index + 1}
            </span>
            {/* On a phone only the current stage keeps its name. */}
            <span className={cn("whitespace-nowrap", !current && "sr-only sm:not-sr-only")}>
              {stage}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function QuestionCard(props: {
  readonly environmentId: EnvironmentId;
  readonly question: WorkflowQuestion;
}) {
  const request = asRecord(props.question.request);
  const data = asRecord(request?.data);
  const developer = asRecord(data?.developer);
  const stages = asStrings(asRecord(data?.plan)?.stages);
  const worktree = asText(developer?.worktreePath);
  const page = asText(data?.previewPage);
  const care = useProjectCare(props.environmentId, worktree === "" ? null : worktree);
  const closeTerminal = useAtomCommand(terminalEnvironment.close, { reportFailure: false });
  const details = asList(request?.choiceDetails)
    .map(asRecord)
    .filter((choice): choice is Json => choice !== null);
  const choices =
    details.length > 0
      ? details.map((choice) => ({
          value: asText(choice.value),
          description: asText(choice.description),
          requireReason: choice.requireReason === true,
        }))
      : asStrings(request?.choices).map((value) => ({
          value,
          description: "",
          requireReason: false,
        }));
  const answer = useAtomCommand(serverEnvironment.answerWorkflowQuestion, {
    label: "conseil answer",
  });
  const [busy, setBusy] = useState(false);
  const [reasonFor, setReasonFor] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const send = async (choice: string, why?: string) => {
    setBusy(true);
    // A site still running would keep the working copy from being removed.
    if (props.question.thread !== null && care.state?.preview?.kind === "server") {
      await closeTerminal({
        environmentId: props.environmentId,
        input: { threadId: props.question.thread.threadId, terminalId: PREVIEW_TERMINAL },
      });
    }
    await answer({
      environmentId: props.environmentId,
      input: {
        runId: props.question.runId,
        name: props.question.name,
        choice,
        ...(why ? { reason: why } : {}),
      },
    });
    setBusy(false);
  };

  return (
    <div className="rounded-2xl border border-primary/50 bg-primary/5 p-5 shadow-sm ring-4 ring-primary/5">
      <p className="flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase">
        <span className="size-2 rounded-full bg-primary" aria-hidden />
        <T>À toi de décider</T>
      </p>
      <p className="mt-1 text-sm">{asText(request?.title)}</p>
      <Bullets
        title="Gros chantier : Claude code et teste une étape après l'autre"
        items={stages.length > 1 ? stages : []}
        ordered
      />
      <Bullets title="Ce que tu pourras essayer" items={asStrings(developer?.tryIt)} />
      {props.question.thread !== null && worktree !== "" ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <ProjectPreview
            environmentId={props.environmentId}
            threadId={props.question.thread.threadId}
            cwd={worktree}
            worktreePath={worktree}
            preview={
              care.state?.preview?.kind !== "server" && page !== ""
                ? { kind: "page", file: page }
                : (care.state?.preview ?? null)
            }
          />
        </div>
      ) : null}
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {choices.map((choice, index) => {
          const hintId = `${props.question.runId}-${props.question.name}-${choice.value}`;
          return (
            <div key={choice.value} className="flex flex-col gap-1.5">
              <Button
                size="sm"
                variant={index === 0 ? "default" : "outline"}
                disabled={busy}
                aria-describedby={hintId}
                onClick={() =>
                  choice.requireReason ? setReasonFor(choice.value) : void send(choice.value)
                }
              >
                {CHOICE_LABELS[choice.value] ?? choice.value}
              </Button>
              <p id={hintId} className="text-xs text-muted-foreground">
                {choice.description}
              </p>
            </div>
          );
        })}
      </div>
      {reasonFor === null ? null : (
        <div className="mt-3 flex gap-2">
          <Input
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !busy && reason.trim() !== "") {
                void send(reasonFor, reason.trim());
              }
            }}
            placeholder={reasonFor === "change" ? "Ta réponse à Claude…" : "Pourquoi ?"}
            autoFocus
          />
          <Button
            size="sm"
            disabled={busy || reason.trim() === ""}
            onClick={() => void send(reasonFor, reason.trim())}
          >
            <T>Envoyer</T>
          </Button>
        </div>
      )}
    </div>
  );
}

/** A Conseil that stopped on the way: why, and the button that makes it go on. */
function PauseCard(props: { readonly environmentId: EnvironmentId; readonly run: WorkflowRun }) {
  const resume = useAtomCommand(serverEnvironment.resumeWorkflowRun, { label: "conseil resume" });
  const [busy, setBusy] = useState(false);
  const pause = pauseOf(props.run);
  if (pause === null) return null;
  const at =
    pause.resumesAt === null
      ? null
      : new Date(pause.resumesAt).toLocaleTimeString("fr-FR", {
          hour: "2-digit",
          minute: "2-digit",
        });
  return (
    <div className="rounded-2xl border border-warning/40 bg-warning/5 p-5 text-sm">
      <p className="font-medium">
        {pause.limit
          ? "⏸️ Claude a atteint la limite de ton abonnement."
          : "⏸️ Le Conseil s'est arrêté en route."}
      </p>
      <p className="mt-1 text-muted-foreground">
        Rien n'est perdu : les étapes finies sont gardées.
        {at === null ? "" : ` Prochain essai tout seul à ${at}.`}
      </p>
      <Button
        size="sm"
        className="mt-3"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void resume({
            environmentId: props.environmentId,
            input: { runId: props.run.runId },
          }).then(() => setBusy(false));
        }}
      >
        <T>Reprendre maintenant</T>
      </Button>
      {props.run.detail ? (
        <details className="mt-2 text-xs text-muted-foreground">
          <summary className="cursor-pointer hover:text-foreground">Détails techniques</summary>
          <p className="mt-1">{props.run.detail}</p>
        </details>
      ) : null}
    </div>
  );
}

/** After code reached the project: look at it, and keep it as a version. */
function ProjectCareBar(props: {
  readonly environmentId: EnvironmentId;
  readonly cwd: string;
  readonly message: string;
  readonly threadId: string | null;
  readonly revision: string;
}) {
  const care = useProjectCare(props.environmentId, props.cwd, props.revision);
  if (care.state === null) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      {props.threadId === null ? null : (
        <ProjectPreview
          environmentId={props.environmentId}
          threadId={props.threadId}
          cwd={props.cwd}
          preview={care.state.preview}
        />
      )}
      {care.state.changed > 0 ? (
        <Button
          size="sm"
          variant="outline"
          disabled={care.busy}
          title="Garde l'état actuel du projet sur ton PC. Rien n'est publié."
          onClick={() => void care.save(props.message)}
        >
          <T>💾 Enregistrer une version</T>
        </Button>
      ) : null}
      {care.note === null ? null : (
        <span className={cn("text-xs", !care.note.ok && "text-destructive-foreground")}>
          {care.note.text}
        </span>
      )}
    </div>
  );
}

function Conversation(props: {
  readonly environmentId: EnvironmentId;
  readonly run: WorkflowRun;
  readonly questions: ReadonlyArray<WorkflowQuestion>;
  /** Asks the Conseil to check a quick answer; only offered on the newest one. */
  readonly onVerify?: (run: WorkflowRun) => void;
  /** Applies code kept aside to the project; only offered on the newest message. */
  readonly onApply?: (run: WorkflowRun) => void;
  /** Takes code that was just applied back out of the project. */
  readonly onUndo?: (run: WorkflowRun) => void;
  /** Sends a review's remarks to the Direct conversation that made the change. */
  readonly onSendBack?: (run: WorkflowRun) => void;
  readonly isLast?: boolean;
}) {
  const detail = useEnvironmentQuery(
    serverEnvironment.workflowRun({
      environmentId: props.environmentId,
      input: { runId: props.run.runId },
    }),
  );
  const steps = detail.data?.steps ?? [];
  const bottom = useRef<HTMLDivElement | null>(null);
  const task = requestOf(props.run);
  const ended = props.run.endedAt !== null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the newest message in view, like a chat
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [steps.length, props.questions.length, ended]);

  const openQuestionNames = new Set(props.questions.map((question) => question.name));
  // What an open question is about stays unfolded: the newest plan, or the changes made.
  const subject = openQuestionNames.has("result-ok")
    ? "diff"
    : props.questions.length > 0
      ? steps.findLast(
          (step) => step.name === "plan-revised" || /^plan(-revise-\d+)?$/.test(step.name),
        )?.name
      : undefined;
  const messages = steps.map((step) => {
    if (step.kind === "ask" && step.status === "running") return null;
    if (step.kind !== "agent" && step.kind !== "step" && step.kind !== "ask") return null;
    const speaker = speakerOf(step);
    const thread =
      step.threadId === null ? null : (
        <Link
          to="/$environmentId/$threadId"
          params={{
            environmentId: step.environmentId ?? props.environmentId,
            threadId: step.threadId,
          }}
          className="underline-offset-2 hover:underline"
        >
          <T>voir son travail</T>
        </Link>
      );
    if (step.status === "running") {
      return (
        <Message key={step.name} speaker={speaker} working aside={thread}>
          <LiveStatus environmentId={props.environmentId} step={step} />
        </Message>
      );
    }
    if (step.status === "failed") {
      return (
        <Message key={step.name} speaker={speaker} aside={thread}>
          <p className="text-muted-foreground">
            {props.run.status === "paused"
              ? "S'est arrêté pendant cette étape."
              : "N'a pas pu participer à cette étape."}
          </p>
          {step.detail ? (
            <details className="mt-1 text-xs text-muted-foreground">
              <summary className="cursor-pointer hover:text-foreground">Détails techniques</summary>
              <p className="mt-1">{step.detail}</p>
            </details>
          ) : null}
        </Message>
      );
    }
    const body = stepBody(step);
    if (body === null) return null;
    return (
      <Message
        key={step.name}
        speaker={speaker}
        aside={thread}
        line={stepLine(step)}
        unfolded={step.name === subject}
      >
        {body}
      </Message>
    );
  });
  const shown = messages.filter((message) => message !== null).length;
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6">
      <Timeline steps={steps} status={props.run.status} ended={ended} />
      <Message speaker="you">{task}</Message>
      {/* Live, every step shows; once over, the result leads and the debate folds away. */}
      {ended ? (
        <>
          {props.run.status === "completed" ? (
            <ResultCard
              run={props.run}
              onVerify={props.isLast ? props.onVerify : undefined}
              onApply={props.isLast ? props.onApply : undefined}
              onUndo={props.isLast ? props.onUndo : undefined}
              onSendBack={props.isLast ? props.onSendBack : undefined}
              environmentId={props.environmentId}
              threadId={steps.findLast((step) => /^develop/.test(step.name))?.threadId ?? null}
              isLast={props.isLast === true}
            />
          ) : (
            <Message speaker="system">
              <p className="text-muted-foreground">
                Conseil arrêté
                {props.run.detail
                  ? ` : ${props.run.detail}`
                  : progressOf(steps) === null
                    ? "."
                    : " : ton projet n'a pas changé. Tu peux redemander ci-dessous."}
              </p>
            </Message>
          )}
          {shown === 0 ? null : (
            <details className="group">
              <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-xs text-muted-foreground shadow-xs hover:text-foreground [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  className="size-3.5 transition-transform group-open:rotate-90"
                  aria-hidden
                />
                Voir la discussion des IA ({shown} message{shown > 1 ? "s" : ""})
              </summary>
              <div className="mt-4 flex flex-col gap-5">{messages}</div>
            </details>
          )}
        </>
      ) : (
        messages
      )}
      {props.questions
        .filter((question) => openQuestionNames.has(question.name))
        .map((question) => (
          <QuestionCard
            key={question.name}
            environmentId={props.environmentId}
            question={question}
          />
        ))}
      <PauseCard environmentId={props.environmentId} run={props.run} />
      <div ref={bottom} />
    </div>
  );
}

/** The outcome of a finished Conseil, in a few lines; the debate that led to it stays folded. */
function ResultCard(props: {
  readonly run: WorkflowRun;
  readonly onVerify?: ((run: WorkflowRun) => void) | undefined;
  readonly onApply?: ((run: WorkflowRun) => void) | undefined;
  readonly onUndo?: ((run: WorkflowRun) => void) | undefined;
  readonly onSendBack?: ((run: WorkflowRun) => void) | undefined;
  readonly environmentId: EnvironmentId;
  /** Where Claude wrote the code, which a preview opens beside. */
  readonly threadId: string | null;
  readonly isLast: boolean;
}) {
  const result = asRecord(props.run.result) ?? {};
  const consensus = CONSENSUS_LABELS[asText(result.consensus)];
  const confidence = CONFIDENCE_LABELS[asText(result.confidence)];
  const applied = asRecord(result.applied);
  const files = asStrings(result.filesChanged);
  const disagreements = asList(result.disagreements)
    .map(asRecord)
    .filter((item): item is Json => item !== null);
  const isCode = result.mode === "code";
  const discarded = isCode && result.choice === "discard";
  const projectTests = asRecord(result.projectTests);
  const undo = asRecord(result.undo);
  const inProject = applied?.ok === true || undo?.ok === false;
  const canPutIn = result.choice === "keep" || result.choice === "undone" || applied?.ok === false;
  const proposals = asList(result.remember)
    .map(asRecord)
    .filter((item): item is Json => item !== null && asText(item.text) !== "");
  return (
    <div className="rounded-2xl border border-primary/25 bg-linear-to-b from-primary/[0.06] to-card p-5 text-sm shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        {result.quick === true ? <AiAvatar speaker="claude" /> : <CouncilMarks />}
        <p className="text-xs font-semibold tracking-wide text-primary uppercase">
          {result.quick === true
            ? "Réponse rapide de Claude"
            : result.mode === "review"
              ? "Avis de ChatGPT et Gemini"
              : "Résultat du Conseil"}
        </p>
        {consensus ? (
          <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", consensus.tone)}>
            {consensus.label}
          </span>
        ) : null}
        {confidence ? (
          <span className="text-xs text-muted-foreground">Confiance : {confidence}</span>
        ) : null}
        {isCode && typeof result.testsPassed === "boolean" ? (
          <span className="text-xs">
            {result.testsPassed ? "✅ Tests OK" : "❌ Tests en échec"}
          </span>
        ) : null}
      </div>
      {result.verified === true ? (
        <p className="mt-2 text-xs font-medium">
          {asStrings(result.corrections).length === 0
            ? "✅ Le Conseil confirme la réponse rapide de Claude."
            : "✏️ Le Conseil a corrigé la réponse rapide :"}
        </p>
      ) : null}
      <Bullets title="" items={asStrings(result.corrections)} />
      {discarded ? (
        <p className="mt-2 text-xs text-muted-foreground">Ce que ce code aurait fait :</p>
      ) : null}
      {asText(result.summary) ? (
        <Md
          className={cn("mt-2 font-semibold", discarded && "text-muted-foreground")}
          text={asText(result.summary)}
        />
      ) : null}
      {!isCode && asText(result.answer) ? (
        <Md className="mt-2" text={asText(result.answer)} />
      ) : null}
      {disagreements.length > 0 ? (
        <p className="mt-2 text-xs text-warning-foreground">
          {disagreements.length} point{disagreements.length > 1 ? "s" : ""} de désaccord entre les
          IA : voir la discussion ci-dessous.
        </p>
      ) : null}
      <Absences items={asStrings(result.absences)} />
      <Bullets title="Fichiers modifiés" items={discarded ? [] : files} />
      <Bullets title="Ce que tu peux faire (rien n'a été fait)" items={asStrings(result.actions)} />
      {inProject || result.choice === "keep" ? (
        <Bullets title="Ce que tu peux essayer" items={asStrings(result.tryIt)} />
      ) : null}
      {applied?.ok === true ? (
        <p className="mt-2 font-medium text-success-foreground">
          ✅ C'est dans ton projet. Vérifie les changements, puis publie-les toi-même.
        </p>
      ) : applied?.ok === false ? (
        <div className="mt-2 text-destructive-foreground">
          <p>Impossible de le mettre dans ton projet. Le code est gardé pour plus tard.</p>
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer">Détails techniques</summary>
            <p className="mt-1">{asText(applied.reason)}</p>
          </details>
        </div>
      ) : null}
      {projectTests === null ? null : projectTests.passed === true ? (
        <p className="mt-1 text-success-foreground">
          ✅ Vérifié dans ton projet : tous les tests passent.
        </p>
      ) : (
        <div className="mt-2 text-destructive-foreground">
          <p className="font-medium">
            ❌ Dans ton projet, des tests ne passent pas. Tu peux annuler, ou demander à Claude de
            corriger.
          </p>
          <details className="mt-1 text-xs">
            <summary className="cursor-pointer">Détails techniques</summary>
            <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap">
              {asText(projectTests.output)}
            </pre>
          </details>
        </div>
      )}
      {asText(result.sourceThread) === "" ? null : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {props.onSendBack && asText(result.forClaude) !== "" ? (
            <Button size="sm" onClick={() => props.onSendBack?.(props.run)}>
              <T>Demander à Claude de corriger</T>
            </Button>
          ) : null}
          <Link
            to="/$environmentId/$threadId"
            params={{
              environmentId: props.environmentId,
              threadId: asText(result.sourceThread),
            }}
            className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          >
            <T>Revenir à la conversation</T>
          </Link>
        </div>
      )}
      {props.isLast && applied?.ok === true && result.noProject !== true ? (
        <ProjectCareBar
          environmentId={props.environmentId}
          cwd={asText(result.project)}
          message={asText(result.summary) || requestOf(props.run)}
          threadId={props.threadId}
          revision={props.run.runId}
        />
      ) : null}
      {props.onUndo && inProject && asText(result.branch) && result.noProject !== true ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => props.onUndo?.(props.run)}>
            <T>↩️ Annuler</T>
          </Button>
          <p className="text-xs text-muted-foreground">
            Retire ce code. Ton projet redevient comme avant.
          </p>
        </div>
      ) : null}
      {result.choice === "discard" ? (
        <p className="mt-2 text-muted-foreground">🗑️ Code jeté : ton projet n'a pas changé.</p>
      ) : null}
      {canPutIn ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {result.choice === "keep" ? (
            <p className="text-muted-foreground">
              📦 Code gardé pour plus tard, ton projet n'a pas changé.
            </p>
          ) : null}
          {props.onApply && asText(result.branch) && result.noProject !== true ? (
            <Button size="sm" variant="outline" onClick={() => props.onApply?.(props.run)}>
              {result.choice === "undone" ? (
                <T>✅ Remettre dans mon projet</T>
              ) : (
                <T>✅ Mettre dans mon projet</T>
              )}
            </Button>
          ) : null}
        </div>
      ) : null}
      {proposals.map((item) => (
        <RememberProposal
          key={asText(item.text)}
          text={asText(item.text)}
          project={
            item.project === true && result.noProject !== true ? asText(result.project) : null
          }
        />
      ))}
      {props.onVerify && result.quick === true ? (
        <Button
          size="sm"
          variant="outline"
          className="mt-3"
          onClick={() => props.onVerify?.(props.run)}
        >
          <T>Vérifier avec le Conseil (ChatGPT et Gemini)</T>
        </Button>
      ) : null}
    </div>
  );
}

/** Who was missing, in plain words; the exact error ("Gemini … : reason") stays folded. */
function Absences(props: { readonly items: ReadonlyArray<string> }) {
  if (props.items.length === 0) return null;
  const names = [...new Set(props.items.map((item) => item.split(" ")[0]))].join(" et ");
  return (
    <div className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs">
      <p className="font-medium">⚠️ {names} n'a pas pu aider : le Conseil a continué sans.</p>
      <p className="mt-1 text-muted-foreground">
        Vérifie que l'IA est bien connectée dans Réglages → Fournisseurs.
      </p>
      <details className="mt-1">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
          Détails techniques
        </summary>
        <Bullets items={props.items} />
      </details>
    </div>
  );
}

/** The plan's steps and risks, folded: the plain summary above is what the person decides on. */
function TechnicalDetails(props: { readonly steps: unknown; readonly risks: unknown }) {
  const steps = asStrings(props.steps);
  const risks = asStrings(props.risks);
  if (steps.length === 0 && risks.length === 0) return null;
  return (
    <details className="mt-2">
      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
        Détails techniques du plan
      </summary>
      <Bullets title="Étapes" items={steps} ordered />
      <Bullets title="Risques" items={risks} />
    </details>
  );
}

/** Agent text is Markdown: bold, lists and `code` render instead of showing raw symbols. */
function Md(props: { readonly text: string; readonly className?: string }) {
  return (
    <ChatMarkdown
      text={props.text}
      cwd={undefined}
      {...(props.className ? { className: props.className } : {})}
    />
  );
}

/** The request behind a put-in or undo message, without piling up their prefixes. */
const baseRequestOf = (run: WorkflowRun) =>
  requestOf(run).replace(/^((Mettre dans mon projet|Annuler)( le code gardé)? : )+/, "");

const WORK_MODES = [
  { value: "auto", label: "Auto", hint: "Petite retouche : Direct. Changement risqué : Conseil." },
  { value: "conseil", label: "Conseil", hint: "Claude, ChatGPT et Gemini : plus sûr, plus lent." },
  { value: "direct", label: "⚡ Direct", hint: "Claude seul, tout de suite, dans ton projet." },
] as const;

function Choices<Value extends string>(props: {
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
    readonly hint: string;
  }>;
  readonly value: Value;
  readonly onChange: (value: Value) => void;
}) {
  return (
    <div role="radiogroup" aria-label={props.label} className="flex rounded-md border p-0.5">
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={props.value === option.value}
          title={option.hint}
          onClick={() => props.onChange(option.value)}
          className={cn(
            "rounded px-2 py-0.5 text-xs",
            props.value === option.value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

// --- Page ----------------------------------------------------------------------------------

export function ConseilPage() {
  const gt = useGT();
  const navigate = useNavigate();
  const search = useSearch({ from: "/_chat/conseil" });
  const environmentId = usePrimaryEnvironmentId();
  const workflowIds = useWorkflowEnvironmentIds();
  const workflowsOn = environmentId !== null && workflowIds.includes(environmentId);
  const live = useEnvironmentQuery(
    environmentId === null ? null : serverEnvironment.workflowsLive({ environmentId, input: {} }),
  );
  const [deleted] = useLocalStorage<ReadonlyArray<string>, ReadonlyArray<string>>(
    DELETED_CONSEILS_KEY,
    [],
    DeletedConseils,
  );
  const allQuestions = live.data?.questions ?? [];
  const conversations = groupConversations(
    (live.data?.runs ?? []).filter(
      (run) => run.workflow === CONSEIL_WORKFLOW && !deleted.includes(run.runId),
    ),
  );
  // `run` in the address names a conversation, or any run of one (older links).
  const openConversation =
    conversations.find(
      (conversation) =>
        conversation.id === search.run || conversation.runs.some((run) => run.runId === search.run),
    ) ?? null;
  const lastRun = openConversation?.runs.at(-1) ?? null;
  const stillWorking = lastRun !== null && lastRun.endedAt === null;
  const lastResult = asRecord(lastRun?.result);

  const projects = useProjects().filter(
    (project) => project.environmentId === environmentId && project.isScratch !== true,
  );
  // No project by default: a question or a question about the PC needs none.
  // In the address, so the sidebar and "add a project" can open one here.
  const projectId = search.project ?? NO_PROJECT;
  const setProjectId = (id: string) =>
    void navigate({
      to: "/conseil",
      search: id === NO_PROJECT ? {} : { project: id },
      replace: true,
    });
  // A conversation keeps the project it started with.
  const conversationRoot = openConversation === null ? null : projectRootOf(openConversation);
  const conversationProject =
    conversationRoot === null
      ? null
      : (projects.find((candidate) => candidate.workspaceRoot === conversationRoot) ?? null);
  const project =
    openConversation !== null
      ? conversationProject
      : (projects.find((candidate) => candidate.id === projectId) ?? null);
  // Agents still need a folder to start in; without a project, the widest one (usually the home
  // folder) suits questions about the PC, and the brief tells them not to explore it.
  const workingProject =
    project ??
    projects.toSorted((left, right) => left.workspaceRoot.length - right.workspaceRoot.length)[0] ??
    null;
  const [task, setTask] = useState("");
  const { items: contextItems } = useConseilContext();
  const [notify, setNotify] = useConseilNotify();
  const [testCommand, setTestCommand] = useState("");
  const [depth, setDepth] = useDepth();
  const [files, setFiles] = useState<ReadonlyArray<File>>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const addFiles = (list: FileList) => {
    const next = [...files, ...Array.from(list)];
    const total = next.reduce((sum, file) => sum + file.size, 0);
    if (next.length > MAX_FILES) {
      setFileError(`${MAX_FILES} fichiers au maximum.`);
    } else if (total > MAX_TOTAL_BYTES) {
      setFileError("10 Mo au maximum pour l'ensemble des fichiers.");
    } else {
      setFileError(null);
      setFiles(next);
    }
  };
  const [showOptions, setShowOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const start = useAtomCommand(serverEnvironment.startWorkflowRun, { label: "conseil start" });
  const cancel = useAtomCommand(serverEnvironment.cancelWorkflowRun, { label: "conseil stop" });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { label: "direct start" });
  const [workMode, setWorkMode] = useWorkMode();
  // An open Conseil goes on as one; Direct conversations have their own page.
  const unreadable = directFilesError(files);
  const route = routeOf(task, project !== null);
  const auto = openConversation === null && workMode === "auto";
  const direct =
    openConversation === null &&
    (auto ? route.mode === "direct" && unreadable === null : workMode === "direct");
  const care = useProjectCare(environmentId, project?.workspaceRoot ?? null, lastRun?.runId);
  const providers = useAtomValue(primaryServerProvidersAtom);
  const now = useNowMinute();
  const limits = LIMITED_AIS.filter((ai) => !direct || ai.id === "claudeAgent").flatMap((ai) => {
    const provider = providers.find((candidate) => candidate.instanceId === ai.id);
    return limitWarningOf(ai.name, ai.model, provider?.usageLimits, now) ?? [];
  });
  const filesProblem = fileError ?? (direct ? unreadable : null);
  const canSend =
    (direct ? project !== null && filesProblem === null : workflowsOn) &&
    workingProject !== null &&
    (task.trim() !== "" || files.length > 0) &&
    !busy &&
    !stillWorking;

  const open = (id: string | undefined) =>
    void navigate({ to: "/conseil", search: id === undefined ? {} : { run: id } });

  /**
   * `again` re-asks an earlier quick answer, checked this time by ChatGPT and Gemini; with
   * "apply", it applies that earlier message's kept code to the project instead.
   */
  const launch = async (again?: WorkflowRun, action: "verify" | "apply" | "undo" = "verify") => {
    const earlier = asRecord(again?.result);
    const text =
      again === undefined
        ? task.trim() ||
          `Regarde ${files.length === 1 ? `« ${files[0]?.name} »` : "les fichiers joints"} et dis-moi ce que tu en penses.`
        : action === "apply"
          ? `Mettre dans mon projet : ${baseRequestOf(again)}`
          : action === "undo"
            ? `Annuler : ${baseRequestOf(again)}`
            : requestOf(again);
    const ready = again === undefined ? canSend : workflowsOn && !busy && !stillWorking;
    if (!ready || text === "" || environmentId === null || workingProject === null) return;
    setBusy(true);
    // Asked on a click, as browsers require; the desktop app has it already.
    if (notify && typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission().catch(() => undefined);
    }
    const context = contextFor(contextItems, project?.workspaceRoot ?? null);
    const conversationId = openConversation?.id ?? newId();
    const keptBranch = openConversation === null ? null : keptBranchOf(openConversation);
    const tests =
      project === null
        ? ""
        : testCommand.trim() || (openConversation === null ? "" : asText(lastResult?.testCommand));
    const attachments =
      again === undefined
        ? await Promise.all(
            files.map(async (file) => ({ name: file.name, base64: await toBase64(file) })),
          )
        : [];
    const result = await start({
      environmentId,
      input: {
        workflow: CONSEIL_WORKFLOW,
        input: {
          conversation: conversationId,
          // The answer being checked stays out of the history: the advisers must answer blind.
          ...(openConversation === null
            ? {}
            : {
                history: historyOf({
                  ...openConversation,
                  runs: openConversation.runs.filter((entry) => entry.runId !== again?.runId),
                }),
              }),
          project: workingProject.workspaceRoot,
          task: text,
          ...(again === undefined
            ? {}
            : action === "apply"
              ? {
                  applyBranch: asText(earlier?.branch),
                  ...(asText(earlier?.pendingNotes)
                    ? { applyNotes: asText(earlier?.pendingNotes) }
                    : {}),
                }
              : action === "undo"
                ? {
                    undoBranch: asText(earlier?.branch),
                    ...(typeof earlier?.notesBefore === "string"
                      ? { undoNotes: earlier.notesBefore }
                      : {}),
                  }
                : {
                    verify: true,
                    checking: [asText(earlier?.summary), asText(earlier?.answer)].join("\n\n"),
                    attachedPaths: asStrings(earlier?.attachedFiles),
                  }),
          ...(attachments.length === 0 ? {} : { attachments }),
          depth,
          ...(context.length === 0 ? {} : { context: context.map((item) => item.text) }),
          ...(project === null ? { noProject: true } : {}),
          ...(tests === "" ? {} : { testCommand: tests }),
          ...(keptBranch === null || project === null ? {} : { baseRef: keptBranch }),
        },
        idempotencyKey: newId(),
      },
    });
    setBusy(false);
    if (AsyncResult.isSuccess(result)) {
      if (again === undefined) {
        setTask("");
        setFiles([]);
      }
      open(conversationId);
    }
  };

  const launchDirect = async () => {
    if (!canSend || environmentId === null || project === null) return;
    setBusy(true);
    const threadId = newThreadId();
    const createdAt = new Date().toISOString();
    const text = task.trim() || "Regarde ces images et dis-moi ce que tu en penses.";
    const title = text.split("\n")[0]!.slice(0, 80);
    const thread = {
      modelSelection: DIRECT_MODEL,
      runtimeMode: "auto",
      interactionMode: "default",
    } as const;
    const result = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text,
          attachments: await Promise.all(
            files.map(async (file) => ({
              type: "image" as const,
              name: file.name,
              mimeType: file.type,
              sizeBytes: file.size,
              dataUrl: `data:${file.type};base64,${await toBase64(file)}`,
            })),
          ),
        },
        ...thread,
        titleSeed: title,
        bootstrap: {
          createThread: {
            ...thread,
            projectId: project.id,
            title,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(result)) return;
    setTask("");
    setFiles([]);
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };
  const send = () => void (direct ? launchDirect() : launch());

  const sendBack = async (review: WorkflowRun) => {
    const result = asRecord(review.result);
    const threadId = ThreadId.make(asText(result?.sourceThread));
    if (environmentId === null || busy) return;
    setBusy(true);
    const sent = await startTurn({
      environmentId,
      input: {
        threadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          text: `ChatGPT et Gemini ont relu ton dernier changement. Vérifie chaque remarque, corrige celles qui sont justes et dis-moi simplement lesquelles tu écartes et pourquoi :\n\n${asText(result?.forClaude)}`,
          attachments: [],
        },
        modelSelection: DIRECT_MODEL,
        runtimeMode: "auto",
        interactionMode: "default",
        createdAt: new Date().toISOString(),
      },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(sent)) return;
    await navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
    });
  };

  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden overscroll-y-none">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
        <WorkspacePageHeader electron={isElectron} reserveNativeControls className="border-b">
          <WorkspaceBreadcrumb ariaLabel={gt("Conseil")} className="flex-1">
            {project === null ? null : (
              <>
                <WorkspaceBreadcrumbItem>
                  <span className="max-w-48 truncate">{project.title}</span>
                </WorkspaceBreadcrumbItem>
                <WorkspaceBreadcrumbSeparator />
              </>
            )}
            <WorkspaceBreadcrumbItem current>
              <h1 className="truncate">
                {openConversation === null
                  ? "Nouvelle conversation"
                  : requestOf(openConversation.runs[0]!)}
              </h1>
            </WorkspaceBreadcrumbItem>
          </WorkspaceBreadcrumb>
          <button
            type="button"
            aria-pressed={notify}
            aria-label={
              notify
                ? gt("Notifications activées : clique pour les couper")
                : gt("Notifications coupées : clique pour les activer")
            }
            className="rounded p-1.5 text-muted-foreground hover:text-foreground"
            onClick={() => setNotify(!notify)}
          >
            {notify ? (
              <BellIcon className="size-4" aria-hidden />
            ) : (
              <BellOffIcon className="size-4" aria-hidden />
            )}
          </button>
          <ConseilContextButton
            project={project?.workspaceRoot ?? null}
            projectTitle={project?.title ?? null}
          />
          {lastRun !== null && stillWorking && environmentId !== null ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void cancel({
                  environmentId,
                  input: { runId: lastRun.runId, reason: "Arrêté depuis la conversation" },
                })
              }
            >
              <SquareIcon className="size-3" aria-hidden />
              <T>Arrêter</T>
            </Button>
          ) : null}
        </WorkspacePageHeader>

        <div className="flex min-h-0 flex-1">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {openConversation !== null && environmentId !== null ? (
                openConversation.runs.map((run) => (
                  <Conversation
                    key={run.runId}
                    environmentId={environmentId}
                    run={run}
                    questions={allQuestions.filter((question) => question.runId === run.runId)}
                    onVerify={(again) => void launch(again)}
                    onApply={(kept) => void launch(kept, "apply")}
                    onUndo={(applied) => void launch(applied, "undo")}
                    onSendBack={(review) => void sendBack(review)}
                    isLast={run.runId === lastRun?.runId}
                  />
                ))
              ) : (
                <div className="mx-auto flex max-w-2xl flex-col items-center gap-3 px-6 pt-16 text-center sm:pt-24">
                  <CouncilMarks size="lg" />
                  <p className="mt-3 text-3xl font-semibold tracking-tight">
                    {project === null
                      ? "Que veux-tu faire ?"
                      : `Que veux-tu faire dans « ${project.title} » ?`}
                  </p>
                  <p className="max-w-lg text-sm text-balance text-muted-foreground">
                    <T>
                      Claude dirige, ChatGPT et Gemini le conseillent. Ils se parlent ici, se
                      souviennent de toute la conversation, et tu décides quand c'est important.
                    </T>
                  </p>
                  <div className="mt-6 grid w-full gap-3 sm:grid-cols-3">
                    {EXAMPLES.map((example) => (
                      <button
                        key={example.label}
                        type="button"
                        className="group flex flex-col items-start gap-2 rounded-2xl border bg-card p-4 text-left shadow-xs transition-colors hover:border-primary/40 hover:bg-accent"
                        onClick={() => {
                          if (!example.needsProject) setProjectId(NO_PROJECT);
                          setTask(example.task);
                        }}
                      >
                        <span className="grid size-9 place-items-center rounded-xl bg-primary/10 text-primary">
                          <example.Icon className="size-4.5" aria-hidden />
                        </span>
                        <span className="text-sm font-medium">{example.label}</span>
                        <span className="text-xs text-muted-foreground">{example.hint}</span>
                      </button>
                    ))}
                  </div>
                  {workflowsOn ? null : (
                    <p className="text-sm text-destructive">
                      <T>Les Conseils sont désactivés : active Réglages → Labs → Workflows.</T>
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Composer: a message in an open conversation continues it, with its history. */}
            <div className="border-t bg-background p-3">
              <div
                className="mx-auto max-w-3xl rounded-2xl border bg-card p-2 shadow-sm"
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => {
                  event.preventDefault();
                  addFiles(event.dataTransfer.files);
                }}
              >
                {files.length === 0 && filesProblem === null ? null : (
                  <div className="mb-1 flex flex-wrap items-center gap-1 px-1">
                    {files.map((file, index) => (
                      <span
                        key={`${file.name}-${index}`}
                        className="flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-xs"
                      >
                        <PaperclipIcon className="size-3" aria-hidden />
                        <span className="max-w-40 truncate">{file.name}</span>
                        <button
                          type="button"
                          aria-label={gt("Retirer {name}", { name: file.name })}
                          className="text-muted-foreground hover:text-foreground"
                          onClick={() =>
                            setFiles((current) => current.filter((_, i) => i !== index))
                          }
                        >
                          <XIcon className="size-3" aria-hidden />
                        </button>
                      </span>
                    ))}
                    {filesProblem === null ? null : (
                      <span className="text-xs text-destructive-foreground">{filesProblem}</span>
                    )}
                  </div>
                )}
                <Textarea
                  value={task}
                  onChange={(event) => setTask(event.target.value)}
                  onPaste={(event) => {
                    // A pasted screenshot arrives as a file; pasted text keeps its normal path.
                    if (event.clipboardData.files.length > 0) {
                      event.preventDefault();
                      addFiles(event.clipboardData.files);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      send();
                    }
                  }}
                  placeholder={
                    openConversation === null
                      ? gt("Décris ce que tu veux faire…")
                      : stillWorking
                        ? gt(
                            "Le Conseil travaille encore : attends sa réponse ou réponds à sa question…",
                          )
                        : gt("Écris la suite : les IA se souviennent de toute la conversation…")
                  }
                  rows={2}
                  className="border-0 shadow-none focus-visible:ring-0"
                />
                <div className="mt-1 flex items-end gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    {openConversation !== null ? (
                      <span className="text-xs text-muted-foreground">
                        {project === null ? "Sans projet" : `Projet : ${project.title}`}
                        {keptBranchOf(openConversation) === null
                          ? ""
                          : " · continue sur le code d'avant"}
                      </span>
                    ) : projects.length === 0 ? (
                      <span className="flex items-center gap-2 text-xs text-muted-foreground">
                        <T>Les IA ont besoin d'un dossier pour travailler.</T>
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => openCommandPalette({ open: "add-project" })}
                        >
                          <PlusIcon aria-hidden />
                          <T>Ajouter un projet</T>
                        </Button>
                      </span>
                    ) : (
                      <Select
                        value={project?.id ?? NO_PROJECT}
                        onValueChange={(value) => {
                          if (value === ADD_PROJECT) openCommandPalette({ open: "add-project" });
                          else if (value !== null) setProjectId(value);
                        }}
                      >
                        <SelectTrigger size="sm" aria-label={gt("Projet")} className="max-w-72">
                          <SelectValue>
                            {project === null
                              ? direct
                                ? "Choisis un projet"
                                : "Sans projet : clique pour en choisir un"
                              : `Projet : ${project.title}`}
                          </SelectValue>
                        </SelectTrigger>
                        <SelectPopup>
                          <SelectItem value={NO_PROJECT}>
                            Sans projet : question générale ou sur mon PC
                          </SelectItem>
                          {projects.map((candidate) => (
                            <SelectItem key={candidate.id} value={candidate.id}>
                              {candidate.title}
                            </SelectItem>
                          ))}
                          <SelectItem value={ADD_PROJECT}>
                            <span className="flex items-center gap-2 text-primary">
                              <PlusIcon className="size-3.5" aria-hidden />
                              <T>Ajouter un projet…</T>
                            </span>
                          </SelectItem>
                        </SelectPopup>
                      </Select>
                    )}
                    {openConversation === null ? (
                      <Choices
                        label={gt("Qui travaille")}
                        options={WORK_MODES}
                        value={workMode}
                        onChange={setWorkMode}
                      />
                    ) : null}
                    {direct || auto ? null : (
                      <Choices
                        label={gt("Profondeur")}
                        options={DEPTHS}
                        value={depth}
                        onChange={setDepth}
                      />
                    )}
                    {project === null || direct || auto ? null : (
                      <button
                        type="button"
                        className="text-xs text-muted-foreground underline-offset-2 hover:underline"
                        onClick={() => setShowOptions((shown) => !shown)}
                      >
                        {testCommand.trim() === ""
                          ? "Tests : trouvés automatiquement"
                          : `Tests : ${testCommand.trim()}`}
                      </button>
                    )}
                  </div>
                  <label
                    className="shrink-0 cursor-pointer rounded p-1 text-muted-foreground hover:text-foreground"
                    title={gt("Joindre des fichiers (ou glisse-les, ou colle une capture)")}
                  >
                    <PaperclipIcon className="size-4" aria-hidden />
                    <span className="sr-only">
                      <T>Joindre des fichiers</T>
                    </span>
                    <input
                      type="file"
                      multiple
                      className="hidden"
                      onChange={(event) => {
                        if (event.target.files) addFiles(event.target.files);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <Button
                    size="icon-sm"
                    onClick={send}
                    disabled={!canSend}
                    aria-label={gt("Envoyer")}
                  >
                    {busy ? (
                      <LoaderCircleIcon className="animate-spin" aria-hidden />
                    ) : (
                      <ArrowUpIcon aria-hidden />
                    )}
                  </Button>
                </div>
                {limits.length === 0 ? null : (
                  <p className="mt-1 px-1 text-xs text-warning-foreground">
                    ⚠️ {limits.join(" · ")}. Un travail coupé par la limite pourra reprendre après.
                  </p>
                )}
                {project === null || care.state === null || care.state.ready || stillWorking ? (
                  care.note === null ? null : (
                    <p className="mt-1 px-1 text-xs">{care.note.text}</p>
                  )
                ) : care.state.tooWide ? (
                  <p className="mt-1 px-1 text-xs text-warning-foreground">
                    ⚠️ Ce dossier contient tout ton PC : choisis plutôt le dossier d'un seul projet.
                  </p>
                ) : (
                  <div className="mt-1 flex flex-wrap items-center gap-2 px-1 text-xs">
                    <span>
                      {care.note?.text ??
                        "Ce projet n'a pas encore de sauvegarde : il en faut une pour pouvoir annuler."}
                    </span>
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={care.busy}
                      title="Enregistre une première version sur ton PC. Rien n'est publié."
                      onClick={() => void care.save("Première version")}
                    >
                      <T>Préparer mon projet</T>
                    </Button>
                  </div>
                )}
                {stillWorking ? null : (
                  <p className="mt-1 px-1 text-right text-xs text-muted-foreground">
                    {direct
                      ? project === null
                        ? "Direct travaille dans un projet : choisis-en un, ou passe en Conseil."
                        : `${auto ? `Auto → ⚡ Direct (${route.why}).` : "⚡"} Claude seul modifie ton projet tout de suite, sans demander.`
                      : `${auto ? `Auto → Conseil (${unreadable !== null && route.mode === "direct" ? "fichier joint" : route.why}). ` : ""}⏱ ${ESTIMATES[depth][project === null ? "question" : "project"]}`}
                  </p>
                )}
                {showOptions && project !== null && !direct && !auto ? (
                  <div className="mt-2 flex items-center gap-2 px-1">
                    <span className="text-xs whitespace-nowrap text-muted-foreground">
                      <T>Commande de test</T>
                    </span>
                    <Input
                      value={testCommand}
                      onChange={(event) => setTestCommand(event.target.value)}
                      placeholder="npm test"
                      className="h-8"
                    />
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </div>
    </SidebarInset>
  );
}
