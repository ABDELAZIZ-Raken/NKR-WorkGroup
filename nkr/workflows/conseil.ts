// NKR WorkGroup — « Conseil » : Claude dirige, ChatGPT et Gemini le conseillent et l'aident.
//
// Claude parle toujours en premier : il lit la demande et choisit le mode.
//
//   • question : question générale. Claude répond, ChatGPT et Gemini vérifient, Claude donne la
//     réponse finale. Personne ne lit les dossiers.
//   • pc : question sur cet ordinateur. Claude examine le PC avec des commandes en LECTURE SEULE et
//     cite ses preuves. Une petite question reçoit sa réponse tout de suite ; sinon ChatGPT et
//     Gemini examinent aussi le PC, et Claude tranche. Les actions utiles sont seulement proposées.
//   • code : Claude écrit le plan → avis des conseillers → Claude décide → tu valides →
//     ChatGPT écrit des tests si le projet n'en a pas → Claude code dans un worktree isolé → tests lancés par le Conseil
//     lui-même + relectures → Claude corrige → tu décides. Rien n'est fusionné automatiquement.
//
// Un conseiller indisponible (pas connecté, quota) est noté et le Conseil continue sans lui.

import { exec, execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const { workflow, agent, ask, stop, title, tags, step } = T3;

// `instanceId` est l'id du fournisseur dans Réglages → Providers ; `model` est le slug du modèle.
// Codex avec un compte ChatGPT refuse gpt-6.1-sol et gpt-6-astra ; gpt-6-luna est accepté.
const DEFAULT_ROLES = {
  chief: { instanceId: "claudeAgent", model: "claude-opus-5-6" },
  // Claude, fast: reads the request first and answers questions; Opus takes over for code.
  quick: { instanceId: "claudeAgent", model: "claude-sonnet-5-6" },
  chatgpt: { instanceId: "codex", model: "gpt-6-luna" },
  // A personal Google account only offers Gemini 4 Hydrogen; gemini-4-carbon is refused.
  gemini: { instanceId: "antigravity", model: "gemini-4-hydrogen" },
};

const Model = Schema.Struct({ instanceId: Schema.String, model: Schema.String });

/** Un échange précédent de la même conversation. */
const Turn = Schema.Struct({
  request: Schema.String,
  mode: Schema.String,
  summary: Schema.String,
  details: Schema.String,
});

const Payload = Schema.Struct({
  /** Conversation à laquelle appartient cette demande (plusieurs Conseils à la suite). */
  conversation: Schema.optional(Schema.String),
  /** Ce qui s'est passé avant dans la conversation, du plus ancien au plus récent. */
  history: Schema.optional(Schema.Array(Turn)),
  /** Fichiers joints par l'humain, en base64 ; le Conseil les écrit sur le disque pour les agents. */
  attachments: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, base64: Schema.String })),
  ),
  /** Dossier du projet (ou son id T3) où travaillent les agents. */
  project: Schema.String,
  /** La demande, en langage naturel. */
  task: Schema.String,
  /** true quand aucun projet n'a été choisi : les agents ne doivent pas explorer ce dossier. */
  noProject: Schema.optional(Schema.Boolean),
  /** Commande de test lancée par le Conseil lui-même (mode code). */
  testCommand: Schema.optional(Schema.String),
  /** Ref de départ du worktree (par défaut HEAD). */
  baseRef: Schema.optional(Schema.String),
  maxRounds: Schema.optional(Schema.Number),
  /** false pour se passer de Gemini. */
  gemini: Schema.optional(Schema.Boolean),
  /** true pour faire vérifier la réponse par ChatGPT et Gemini même si Claude la juge simple. */
  verify: Schema.optional(Schema.Boolean),
  /** Avec verify : la réponse rapide à vérifier. Seul Claude la voit, après les réponses à l'aveugle. */
  checking: Schema.optional(Schema.String),
  /** Fichiers déjà joints plus tôt dans la conversation (chemins dans le dossier des pièces jointes). */
  attachedPaths: Schema.optional(Schema.Array(Schema.String)),
  /** Applique à ce projet le code d'une branche gardée de côté, sans relancer le Conseil. */
  applyBranch: Schema.optional(Schema.String),
  /** Notes du projet préparées quand ce code a été gardé, écrites s'il est appliqué. */
  applyNotes: Schema.optional(Schema.String),
  /** Retire de ce projet le code d'une branche qui y a été appliquée. */
  undoBranch: Schema.optional(Schema.String),
  /** Notes du projet telles qu'elles étaient avant ce code, remises en place avec l'annulation. */
  undoNotes: Schema.optional(Schema.String),
  /** Ce que l'humain a demandé de toujours garder en tête (bouton « À retenir »). */
  context: Schema.optional(Schema.Array(Schema.String)),
  /** fast : Claude seul ; normal : le Conseil quand ça vaut le coup ; deep : toujours le Conseil, Claude Opus partout. */
  depth: Schema.optional(Schema.Literals(["fast", "normal", "deep"])),
  /** Un changement fait en Direct, que ChatGPT et Gemini relisent (bouton « Avis des autres »). */
  reviewChange: Schema.optional(
    Schema.Struct({
      from: Schema.String,
      to: Schema.String,
      files: Schema.Array(Schema.String),
      /** La conversation Direct où renvoyer les remarques. */
      thread: Schema.String,
      /** Ce que l'humain avait demandé à Claude. */
      request: Schema.String,
    }),
  ),
  models: Schema.optional(
    Schema.Struct({
      chief: Schema.optional(Model),
      quick: Schema.optional(Model),
      chatgpt: Schema.optional(Model),
      gemini: Schema.optional(Model),
    }),
  ),
});

const Plan = Schema.Struct({
  summary: Schema.String,
  steps: Schema.Array(Schema.String),
  risks: Schema.Array(Schema.String),
  testStrategy: Schema.String,
  /** Petit changement (quelques lignes, un ou deux fichiers, sans risque) : le Conseil saute les étapes lourdes. */
  small: Schema.optional(Schema.Boolean),
  /** Gros chantier : 2 à 6 étapes livrables, codées et testées l'une après l'autre. */
  stages: Schema.optional(Schema.Array(Schema.String)),
});

const Evidence = Schema.Struct({ command: Schema.String, finding: Schema.String });

const Remember = Schema.Struct({
  text: Schema.String,
  /** true si cela ne concerne que ce projet, false si c'est vrai partout. */
  project: Schema.Boolean,
});

const Lead = Schema.Struct({
  /** Préférences ou faits durables que l'humain vient de dire, proposés pour « À retenir ». */
  remember: Schema.optional(Schema.Array(Remember)),
  kind: Schema.Literals(["question", "pc", "code", "review", "clarify"]),
  /** Mode clarify : au plus deux questions à poser à l'humain avant de commencer. */
  questions: Schema.optional(Schema.Array(Schema.String)),
  /** Pourquoi ce mode, en une phrase. */
  reason: Schema.String,
  /** Modes question et pc : true si une erreur aurait des conséquences et mérite l'avis de ChatGPT et Gemini. */
  needsCouncil: Schema.optional(Schema.Boolean),
  /** La réponse en une phrase (modes question et pc). */
  summary: Schema.optional(Schema.String),
  /** Détails de la réponse (modes question et pc). */
  answer: Schema.optional(Schema.String),
  /** Commandes lancées et ce qu'elles montrent (mode pc). */
  evidence: Schema.optional(Schema.Array(Evidence)),
  /** Actions proposées à l'utilisateur, jamais exécutées (mode pc). */
  actions: Schema.optional(Schema.Array(Schema.String)),
  /** Plan (mode code). */
  plan: Schema.optional(Plan),
});

const Advice = Schema.Struct({
  opinion: Schema.Literals(["good", "concerns"]),
  points: Schema.Array(Schema.String),
  suggestions: Schema.Array(Schema.String),
  /** Vérifications faites par le conseiller lui-même (mode pc). */
  checks: Schema.optional(Schema.Array(Evidence)),
  /** Le détail technique pour Claude (fichiers, fonctions, code), replié dans l'app. */
  technical: Schema.optional(Schema.Array(Schema.String)),
});

const Rejected = Schema.Struct({ from: Schema.String, point: Schema.String, why: Schema.String });

const FinalAnswer = Schema.Struct({
  /** La réponse en une phrase. */
  summary: Schema.String,
  answer: Schema.String,
  actions: Schema.Array(Schema.String),
  accepted: Schema.Array(Schema.String),
  rejected: Schema.Array(Rejected),
  /** Avec une vérification : ce qui change par rapport à la réponse rapide (vide si elle était juste). */
  corrections: Schema.optional(Schema.Array(Schema.String)),
  /** Les trois réponses indépendantes vont-elles dans le même sens ? */
  consensus: Schema.optional(Schema.Literals(["agree", "partial", "disagree"])),
  /** À quel point Claude est sûr de la réponse finale. */
  confidence: Schema.optional(Schema.Literals(["high", "medium", "low"])),
  agreements: Schema.optional(Schema.Array(Schema.String)),
  disagreements: Schema.optional(
    Schema.Array(
      Schema.Struct({
        point: Schema.String,
        /** Ce que dit chacune : { "Claude": "...", "ChatGPT": "...", "Gemini": "..." }. */
        positions: Schema.Record(Schema.String, Schema.String),
        /** Ce que Claude retient, et pourquoi. */
        resolution: Schema.String,
      }),
    ),
  ),
});

/** Réponse donnée par un conseiller sans voir celle de Claude. */
const BlindAnswer = Schema.Struct({
  summary: Schema.String,
  answer: Schema.String,
  evidence: Schema.optional(Schema.Array(Evidence)),
  actions: Schema.optional(Schema.Array(Schema.String)),
});

const Decision = Schema.Struct({
  plan: Plan,
  accepted: Schema.Array(Schema.String),
  rejected: Schema.Array(Rejected),
});

const TestFile = Schema.Struct({ path: Schema.String, content: Schema.String });

const Tests = Schema.Struct({ files: Schema.Array(TestFile), notes: Schema.String });

const DevReport = Schema.Struct({
  /** Ce que fait maintenant le projet, pour l'humain (pas le récit du travail des IA). */
  summary: Schema.String,
  worktreePath: Schema.String,
  branch: Schema.String,
  filesChanged: Schema.Array(Schema.String),
  testsPassed: Schema.Boolean,
  testOutput: Schema.String,
  /** Ce que l'humain peut essayer lui-même, et ce qu'il doit voir. */
  tryIt: Schema.optional(Schema.Array(Schema.String)),
});

const Finding = Schema.Struct({
  severity: Schema.Literals(["blocker", "major", "minor"]),
  file: Schema.String,
  /** Le problème en une phrase simple, pour l'humain. */
  issue: Schema.String,
  /** Le détail technique pour Claude (ligne, fonction, cas exact), replié dans l'app. */
  technical: Schema.optional(Schema.String),
});

const Review = Schema.Struct({
  opinion: Schema.Literals(["good", "concerns"]),
  findings: Schema.Array(Finding),
});

const ChiefFix = Schema.Struct({
  report: DevReport,
  /** Notes du projet réécrites en entier (mémoire longue), enregistrées si l'humain garde le résultat. */
  notes: Schema.optional(Schema.String),
  /** Claude juge le travail terminé (les tests doivent aussi passer pour sortir de la boucle). */
  done: Schema.Boolean,
  accepted: Schema.Array(Schema.String),
  rejected: Schema.Array(Rejected),
});

const TestRun = Schema.Struct({ passed: Schema.Boolean, output: Schema.String });

const json = (value) => JSON.stringify(value, null, 2);
const sameModel = (a, b) => a.instanceId === b.instanceId && a.model === b.model;
// Keeps logs short enough for a brief or a question.
const tail = (text, max) => (text.length > max ? `…${text.slice(-max)}` : text);
const nameOf = { chatgpt: "ChatGPT", gemini: "Gemini" };

// Reviewers split the review so the two passes do not cover the same ground. The author never
// reviews alone: another model catches what its own blind spots hide.
const MISSIONS = {
  chatgpt:
    "TA MISSION : les bugs et les cas limites. Valeurs vides, zéro, dernier élément, arrondis, erreurs non gérées, comportement faux, tests qui manquent pour ce qui est risqué.",
  gemini:
    "TA MISSION : la sécurité et la cohérence avec le reste du projet. Failles (entrées non vérifiées, secrets, injection), appels cassés ailleurs dans le projet, conventions et fonctions existantes non réutilisées.",
};

const READ_ONLY_RULES = [
  "RÈGLE ABSOLUE : tu n'utilises que des commandes en LECTURE SEULE (lister, lire, mesurer, interroger).",
  "Tu ne supprimes, ne déplaces, n'installes, ne désinstalles, ne modifies et n'arrêtes RIEN, et tu ne changes aucun réglage.",
  "Si une action serait utile, tu la PROPOSES seulement, avec la commande exacte : l'humain décidera.",
].join("\n");

// The app refuses the rest; saying so keeps an adviser from insisting, or from blaming the project.
const ADVISER_RIGHTS =
  "TES DROITS : tu peux seulement LIRE (fichiers, git status / diff / log / show). Modifier un fichier, lancer un programme ou des tests est bloqué par l'application : n'insiste pas, ne cherche pas de contournement et n'en fais pas une remarque. Commandes simples seulement, sans parenthèses, accolades ni redirection.";

const EVIDENCE_RULES = [
  "PREUVES : chaque preuve est la commande EXACTE que tu as réellement lancée, copiée caractère pour caractère, avec ce qu'elle a réellement affiché.",
  "Jamais de commande abrégée, reformulée, simplifiée ou reconstituée de mémoire. Une affirmation sans commande exacte n'est pas prouvée : dis-le.",
].join("\n");

// Everything the person reads by default. Precise detail still travels, in its own fields.
const PLAIN_RULES =
  "ZÉRO JARGON : l'humain ne code pas. Écris des phrases courtes avec des mots de tous les jours, et dis ce que ça change pour lui. Pas de nom de fonction, de code, de chemin de fichier ni de mot technique non expliqué.";
const DECISION_RULES =
  "Dans `accepted` et `rejected` (`point` et `why`), une phrase courte et simple par élément.";

const STYLE_RULES = [
  "STYLE : tu tutoies l'humain, du début à la fin.",
  `${PLAIN_RULES} Exception : ce que l'humain a demandé lui-même (une commande, un fichier, du code) et les commandes exactes dans \`evidence\` et \`actions\`.`,
  "`summary` est la réponse en UNE phrase courte et directe. `answer` donne ensuite seulement les détails utiles, en 4 phrases courtes AU PLUS (sauf si l'humain demande plus de détails), sans répéter `summary`.",
  "Pas de phrase de remplissage : ne dis pas si les IA sont d'accord, ne dis pas qui a donné quel chiffre (l'app l'affiche déjà), et ne dis pas que tu n'as rien vérifié ou lancé par une commande.",
].join("\n");

const PLAN_SUMMARY_RULE =
  "`summary` du plan : 2 ou 3 phrases simples pour quelqu'un qui ne code pas (ce qui va changer pour lui, et les questions qu'il doit trancher, s'il y en a), SANS code, nom de fonction ni liste. Le détail technique va dans `steps` et `risks`. L'humain pourra te répondre avant que tu codes.";

const STAGES_RULE =
  "`stages` : SEULEMENT pour un gros chantier (plusieurs fonctions, ou beaucoup de fichiers), découpe le travail en 2 à 6 étapes, dans l'ordre. Chacune est une phrase simple qui dit ce qui marchera à la fin de l'étape, et peut être testée seule. Laisse vide pour tout le reste.";

// The code result's `summary` is the first line the person reads: it must say what changed for them.
const RESULT_SUMMARY_RULE =
  "Dans `summary` (`report.summary` si tu renvoies un rapport) : UNE phrase pour l'humain qui dit ce que fait maintenant son projet et si les tests passent, par exemple « Le panier compte bien les quantités, la remise et l'arrondi ; 5/5 tests OK. » Pas de nom de fonction ni de fichier. Ne raconte pas le travail des IA (relectures, refus, étapes). Dans `tryIt` (`report.tryIt` si tu renvoies un rapport) : 1 à 3 phrases simples qui disent ce que l'humain peut essayer lui-même et ce qu'il doit voir ; laisse vide si rien ne se voit à l'écran.";

const REMEMBER_RULE =
  "Dans `remember` : si l'humain dit LUI-MÊME dans sa demande une préférence ou un fait durable et important pour la suite (« je veux toujours… », « ne touche jamais à… », « mes clients sont… »), propose-le en une phrase courte (2 au plus). Jamais ce que tu as lu dans un fichier, déduit, ou qui ne vaut que pour cette demande. Ne répète pas ce qui est déjà dans À RETENIR. Vide le plus souvent.";
const CONTEXT_MAX_ITEMS = 40;
const CONTEXT_MAX_CHARS = 400;

// Project notes: the long memory of a project (what is done, decisions, what comes next). They
// live outside the repository, one file per project folder, so they never touch the code or Git
// and stay current whichever worktree the work happened in.
const NOTES_DIR = path.join(os.homedir(), ".t3", "nkr-notes");
const NOTES_MAX_CHARS = 6000;
const notesFileOf = (project) =>
  path.join(
    NOTES_DIR,
    `${createHash("sha1").update(path.resolve(project).toLowerCase()).digest("hex").slice(0, 16)}.md`,
  );
const readNotes = (project) =>
  Effect.sync(() => {
    try {
      return fs
        .readFileSync(notesFileOf(project), "utf8")
        .replace(/^(<!-- Projet : .*-->\s*)+/, "")
        .slice(0, NOTES_MAX_CHARS);
    } catch {
      return "";
    }
  });
const writeNotes = (project, notes) =>
  Effect.sync(() => {
    fs.mkdirSync(NOTES_DIR, { recursive: true });
    const file = notesFileOf(project);
    if (notes.trim() === "") {
      fs.rmSync(file, { force: true });
      return "";
    }
    fs.writeFileSync(file, `<!-- Projet : ${project} -->\n${notes.slice(0, NOTES_MAX_CHARS)}\n`, "utf8");
    return file;
  });

// shortcut: files travel base64 inside the run's payload (capped at 10 MB by the client); move
// to the server's attachment store if bigger files are ever needed.
const ATTACHMENTS_DIR = path.join(os.homedir(), ".t3", "nkr-attachments");
const writeAttachments = (runId, attachments) =>
  Effect.sync(() => {
    const dir = path.join(ATTACHMENTS_DIR, runId.replace(/[^\w-]/g, ""));
    fs.mkdirSync(dir, { recursive: true });
    return attachments.map((attachment, index) => {
      // The name comes from the client: keep only a safe base name inside this run's folder.
      const safe = path.basename(attachment.name).replace(/[^\p{L}\p{N}_.\- ]/gu, "_").slice(0, 120) || "fichier";
      const file = path.join(dir, `${index + 1}-${safe}`);
      fs.writeFileSync(file, Buffer.from(attachment.base64, "base64"));
      return file;
    });
  });

const NOTES_RULES = [
  "NOTES DU PROJET : c'est la mémoire longue du projet, relue au début de chaque Conseil.",
  "Réécris-les EN ENTIER (pas d'ajout à la suite), en Markdown, en moins d'une page, avec trois parties :",
  "« Ce qui est fait », « Décisions (et pourquoi) », « À faire ensuite ». Retire ce qui n'est plus vrai.",
].join("\n");

// `input` is written to git's stdin; the output is returned untrimmed (a patch needs its last newline).
const gitRaw = (cwd, args, input, env) =>
  new Promise((resolve, reject) => {
    const child = execFile(
      "git",
      args,
      {
        cwd,
        windowsHide: true,
        maxBuffer: 64 * 1024 * 1024,
        ...(env ? { env: { ...process.env, ...env } } : {}),
      },
      (error, stdout, stderr) =>
        error ? reject(new Error(`git ${args[0]}: ${stderr || error.message}`)) : resolve(stdout),
    );
    if (input !== undefined) child.stdin.end(input);
  });
const git = (cwd, args) => gitRaw(cwd, args).then((out) => out.trim());

const DIFF_SHOWN_CHARS = 30000;
const Changes = Schema.Struct({ stat: Schema.String, patch: Schema.String, truncated: Schema.Boolean });

// Everything changed in the worktree since its starting commit, new files included.
const diffOf = (cwd) =>
  Effect.tryPromise(async () => {
    await git(cwd, ["add", "-A"]);
    const stat = await git(cwd, ["diff", "--cached", "--stat", "HEAD"]);
    const patch = await gitRaw(cwd, ["diff", "--cached", "HEAD"]);
    return {
      stat,
      patch: patch.slice(0, DIFF_SHOWN_CHARS),
      truncated: patch.length > DIFF_SHOWN_CHARS,
    };
  });

// What one Direct message changed, between its two hidden snapshots.
export const changeBetween = (cwd, from, to, files) =>
  Effect.tryPromise(async () => {
    if (![from, to].every((ref) => /^refs\/t3\/[\w/=-]+$/.test(ref))) throw new Error("Unknown snapshot");
    const paths = files.map((file) => `:(top,literal)${file}`);
    const range = [`${from}^{commit}`, `${to}^{commit}`, "--", ...paths];
    const patch = await gitRaw(cwd, ["diff", ...range]);
    return {
      stat: await git(cwd, ["diff", "--stat", ...range]),
      patch: patch.slice(0, DIFF_SHOWN_CHARS),
      truncated: patch.length > DIFF_SHOWN_CHARS,
    };
  });

// The code mode works in a separate copy made by Git, which needs a repository with one commit.
export const hasGitHistory = (project) =>
  Effect.promise(() =>
    git(project, ["rev-parse", "--verify", "HEAD"]).then(
      () => true,
      () => false,
    ),
  );

// The project folder as it is now (uncommitted and new files included) as a commit on top of
// HEAD, so the Conseil starts from what the person sees. A throwaway index leaves their files
// and staging area untouched.
export const snapshotOf = async (project) => {
  const env = {
    GIT_INDEX_FILE: path.join(os.tmpdir(), `nkr-index-${Date.now()}-${Math.random().toString(36).slice(2)}`),
    GIT_AUTHOR_NAME: "NKR",
    GIT_AUTHOR_EMAIL: "nkr@localhost",
    GIT_COMMITTER_NAME: "NKR",
    GIT_COMMITTER_EMAIL: "nkr@localhost",
  };
  try {
    const run = async (args) => (await gitRaw(project, args, undefined, env)).trim();
    const head = await run(["rev-parse", "HEAD"]);
    await run(["read-tree", "HEAD"]);
    await run(["add", "-A"]);
    const tree = await run(["write-tree"]);
    if (tree === (await run(["rev-parse", "HEAD^{tree}"]))) return head;
    return await run(["commit-tree", tree, "-p", head, "-m", "NKR : état du projet au départ"]);
  } finally {
    fs.rmSync(env.GIT_INDEX_FILE, { force: true });
  }
};

// What the project folder looked like when a chain of kept code started; applying copies only
// the changes made since. Older branches without the mark fall back to the merge-base.
const baseRefOf = (branch) => `refs/nkr-base/${branch}`;
const projectBaseOf = (project, branch) =>
  git(project, ["rev-parse", "--verify", "--quiet", baseRefOf(branch)]).catch(() =>
    git(project, ["merge-base", "HEAD", branch]),
  );

// Where the worktree starts: the kept code to build on, else the project as it is now.
export const startPointOf = (project, keptBranch, branch) =>
  Effect.tryPromise(async () => {
    const start = keptBranch ?? (await snapshotOf(project));
    const base = keptBranch ? await projectBaseOf(project, keptBranch) : start;
    await git(project, ["update-ref", baseRefOf(branch), base]);
    return start;
  });

// Copies the branch's changes into the project folder as uncommitted edits, all or nothing:
// `git apply` changes no file when any part does not apply. The person reviews and commits.
export const applyToProject = (project, branch) =>
  Effect.tryPromise(async () => {
    const base = await projectBaseOf(project, branch);
    const patch = await gitRaw(project, ["diff", "--binary", base, branch]);
    if (patch.trim() === "") return [];
    await gitRaw(project, ["apply", "--whitespace=nowarn", "-"], patch);
    const files = await git(project, ["diff", "--name-only", base, branch]);
    return files.split("\n").filter(Boolean);
  });

// Takes an applied branch's changes back out, all or nothing: git refuses when the person has
// changed those same lines since.
export const undoInProject = (project, branch) =>
  Effect.tryPromise(async () => {
    const base = await projectBaseOf(project, branch);
    const patch = await gitRaw(project, ["diff", "--binary", base, branch]);
    if (patch.trim() === "") return [];
    await gitRaw(project, ["apply", "-R", "--whitespace=nowarn", "-"], patch);
    const files = await git(project, ["diff", "--name-only", base, branch]);
    return files.split("\n").filter(Boolean);
  });

// Deletes the Conseil's working copy, never the project itself. The branch keeps committed code,
// so applying, undoing and building on it still work; a discarded one goes too.
export const removeCopy = (project, branch, discarded) =>
  Effect.tryPromise(async () => {
    if (!branch.startsWith("nkr/conseil-")) return false;
    const listed = await git(project, ["worktree", "list", "--porcelain"]);
    const entry = listed
      .split(/\n\s*\n/)
      .find((block) => block.split("\n").some((line) => line.trim() === `branch refs/heads/${branch}`));
    const copy = entry?.split("\n")[0].replace(/^worktree /, "").trim();
    if (copy) {
      await git(project, ["worktree", "remove", "--force", copy]).catch(async (error) => {
        // Windows keeps a folder an agent that just stopped still sits in, already emptied by git.
        if (fs.existsSync(path.join(copy, ".git"))) throw error;
        await git(project, ["worktree", "prune"]);
        try {
          fs.rmSync(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
        } catch {
          // An empty folder left behind holds nothing.
        }
      });
    }
    if (discarded) {
      await git(project, ["branch", "-D", branch]);
      await git(project, ["update-ref", "-d", baseRefOf(branch)]);
    }
    return copy !== undefined;
  });

// A plain web page the app can open as it is; "" for a site that needs its own server.
const previewPageOf = (cwd, files) =>
  Effect.sync(() => {
    try {
      const scripts = JSON.parse(fs.readFileSync(path.join(cwd, "package.json"), "utf8")).scripts ?? {};
      if (scripts.dev || scripts.start) return "";
    } catch {
      // No readable package.json: a plain folder of pages.
    }
    const changed = files.find((file) => /\.html?$/i.test(file));
    const page = [changed, "index.html", "public/index.html"].find(
      (file) => file && fs.existsSync(path.resolve(cwd, file)),
    );
    return page ? path.resolve(cwd, page) : "";
  });

// The project's own test command, read from its files; "" when none is found.
const detectTestCommand = (project) =>
  Effect.sync(() => {
    const has = (name) => fs.existsSync(path.join(project, name));
    if (has("package.json")) {
      try {
        const test = JSON.parse(fs.readFileSync(path.join(project, "package.json"), "utf8")).scripts?.test;
        // npm's placeholder script fails on purpose: it is not a test suite.
        if (typeof test === "string" && test.trim() !== "" && !test.includes("no test specified")) {
          const runner = has("pnpm-lock.yaml") ? "pnpm" : has("yarn.lock") ? "yarn" : has("bun.lockb") || has("bun.lock") ? "bun" : "npm";
          return `${runner} test`;
        }
      } catch {
        // An unreadable package.json is treated as no test command.
      }
    }
    if (has("pytest.ini") || has("pyproject.toml") || (!has("package.json") && has("tests"))) {
      return "python -m pytest";
    }
    if (has("Cargo.toml")) return "cargo test";
    if (has("go.mod")) return "go test ./...";
    return "";
  });

// Commits everything in the worktree; returns the commit, or "" when there was nothing to commit.
const commitAll = (cwd, message) =>
  Effect.tryPromise(async () => {
    await git(cwd, ["add", "-A"]);
    if ((await git(cwd, ["status", "--porcelain"])) === "") return "";
    await git(cwd, [
      "-c", "user.name=NKR Conseil",
      "-c", "user.email=conseil@nkr.local",
      "commit", "-m", message,
    ]);
    return git(cwd, ["rev-parse", "--short", "HEAD"]);
  });

// The arbiter: runs the project's tests itself, so no agent can claim they pass.
const runTests = (command, cwd) =>
  Effect.promise(
    () =>
      new Promise((resolve) => {
        exec(
          command,
          { cwd, timeout: 15 * 60 * 1000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
          (error, stdout, stderr) =>
            resolve({ passed: error === null, output: tail(`${stdout}\n${stderr}`.trim(), 6000) }),
        );
      }),
  );

export default workflow(
  "nkr-conseil",
  {
    version: 8,
    payload: Payload,
    // A Claude limit lasts up to five hours: the run waits, then goes on where it stopped.
    resumeAfter: ["20 minutes", "1 hour", "2 hours", "3 hours"],
    asks: { plan: "Valider le plan", result: "Valider le résultat" },
  },
  Effect.fn(function* (payload, run) {
    const roles = { ...DEFAULT_ROLES, ...(payload.models ?? {}) };
    const withGemini = payload.gemini !== false;
    // "Vérifier avec le Conseil" asks for the advisers, whatever the chosen depth.
    const depth = payload.verify === true && payload.depth === "fast" ? "normal" : (payload.depth ?? "normal");
    const fast = depth === "fast";
    const deep = depth === "deep";
    const maxRounds = payload.maxRounds ?? (fast ? 1 : deep ? 4 : 3);
    const branch = `nkr/conseil-${run.id.slice(-8).toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    yield* title(`Conseil : ${payload.task.slice(0, 120)}`);
    // The project rides in a tag too: a stopped run has no result to read it from.
    yield* tags([
      "nkr-conseil",
      ...(payload.conversation ? [`conv:${payload.conversation}`] : []),
      ...(payload.noProject ? [] : [`project:${payload.project}`]),
      // Titles are cut; a run still going, or stopped, has nowhere else to keep the whole request.
      ...(payload.task.length > 120 ? [`request:${payload.task.slice(0, 2000)}`] : []),
    ]);
    // Puts a branch's code in the project, then checks it there: tests that pass in the copy can
    // still fail beside the person's own files.
    const putInProject = Effect.fn(function* (from, command, notes) {
      const applied = yield* step.try(
        "apply-to-project",
        { returns: Schema.Array(Schema.String) },
        applyToProject(payload.project, from),
      );
      if (applied.outcome !== "done") {
        return { applied: { ok: false, reason: applied.reason }, notesFile: null, notesBefore: null, projectTests: null };
      }
      const notesBefore = notes
        ? yield* step("notes-before", { returns: Schema.String }, readNotes(payload.project))
        : null;
      const notesFile = notes
        ? yield* step("notes-write", { returns: Schema.String }, writeNotes(payload.project, notes))
        : null;
      const projectTests = command
        ? yield* step("tests-project", { returns: TestRun }, runTests(command, payload.project))
        : null;
      yield* step.try("copy-remove", { returns: Schema.Boolean }, removeCopy(payload.project, from, false));
      return {
        applied: { ok: true, files: applied.value },
        notesFile,
        notesBefore,
        projectTests: projectTests === null ? null : { passed: projectTests.passed, output: tail(projectTests.output, 2000) },
      };
    });
    // "Mettre dans mon projet" on code kept earlier: nothing to debate, only the merge.
    if (payload.applyBranch) {
      const command = payload.testCommand || (yield* step("detect-tests", { returns: Schema.String }, detectTestCommand(payload.project)));
      const put = yield* putInProject(payload.applyBranch, command, payload.applyNotes);
      return {
        mode: "code",
        choice: put.applied.ok ? "apply" : "keep",
        request: payload.task,
        project: payload.project,
        testCommand: command,
        branch: payload.applyBranch,
        summary: put.applied.ok
          ? "Le code gardé est maintenant dans ton projet."
          : "Le code gardé n'a pas pu être mis dans ton projet.",
        pendingNotes: put.applied.ok ? null : (payload.applyNotes ?? null),
        ...put,
        overruled: [],
        absences: [],
      };
    }
    if (payload.undoBranch) {
      const undone = yield* step.try(
        "undo-in-project",
        { returns: Schema.Array(Schema.String) },
        undoInProject(payload.project, payload.undoBranch),
      );
      const ok = undone.outcome === "done";
      // Kept so the code can be put back with the notes that describe it.
      const pendingNotes =
        ok && payload.undoNotes !== undefined
          ? yield* step("notes-before", { returns: Schema.String }, readNotes(payload.project))
          : null;
      if (pendingNotes !== null) {
        yield* step("notes-write", { returns: Schema.String }, writeNotes(payload.project, payload.undoNotes));
      }
      return {
        mode: "code",
        choice: ok ? "undone" : "apply",
        request: payload.task,
        project: payload.project,
        testCommand: payload.testCommand ?? "",
        branch: payload.undoBranch,
        summary: ok
          ? "Ton projet est revenu comme avant ce code."
          : "Impossible d'annuler : ces fichiers ont changé depuis. Rien n'a été modifié.",
        pendingNotes,
        notesBefore: ok ? null : (payload.undoNotes ?? null),
        undo: ok ? { ok: true, files: undone.value } : { ok: false, reason: undone.reason },
        overruled: [],
        absences: [],
      };
    }
    const absences = [];
    const overruled = [];
    // The conversation so far, so every agent knows what was already asked, answered and built.
    const history = payload.history ?? [];
    const historyBlock =
      history.length === 0
        ? []
        : [
            "",
            "CONVERSATION JUSQU'ICI (du plus ancien au plus récent). La demande actuelle en est la suite : tiens-en compte.",
            ...history.map(
              (turn, index) =>
                `${index + 1}. Demande : ${turn.request}\n   Mode : ${turn.mode}\n   Résultat : ${turn.summary}${turn.details ? `\n   Détails : ${turn.details}` : ""}`,
            ),
          ];
    // Read once and journaled, so a replay sees the same notes the agents saw.
    const notes = payload.noProject
      ? ""
      : yield* step("notes-read", { returns: Schema.String }, readNotes(payload.project));
    const earlierFiles = (payload.attachedPaths ?? []).filter((file) =>
      path.resolve(file).startsWith(ATTACHMENTS_DIR + path.sep),
    );
    const newFiles =
      (payload.attachments ?? []).length === 0
        ? []
        : yield* step(
            "attachments",
            { returns: Schema.Array(Schema.String) },
            writeAttachments(run.id, payload.attachments),
          );
    const attachedFiles = [...earlierFiles, ...newFiles];
    const kept = (payload.context ?? [])
      .map((item) => item.replace(/\s+/g, " ").trim().slice(0, CONTEXT_MAX_CHARS))
      .filter(Boolean)
      .slice(0, CONTEXT_MAX_ITEMS);
    const contextBlock =
      kept.length === 0
        ? []
        : [
            "",
            "À RETENIR (l'humain y tient : respecte TOUJOURS ces points, même s'il ne les rappelle pas ; s'ils contredisent la demande actuelle, dis-le) :",
            ...kept.map((item) => `- ${item}`),
          ];
    const notesBlock = [
      ...contextBlock,
      ...(notes.trim() === ""
        ? []
        : ["", "NOTES DU PROJET (mémoire longue, tenue à jour par Claude) :", notes.trim()]),
      ...(attachedFiles.length === 0
        ? []
        : [
            "",
            "FICHIERS JOINTS PAR L'HUMAIN (ouvre-les avec tes outils, images comprises ; tu as le droit de les lire même sans projet) :",
            ...attachedFiles.map((file) => `- ${file}`),
          ]),
    ];
    const folderRule = payload.noProject
      ? "Aucun projet n'a été choisi : n'explore PAS le dossier de travail, il n'a pas de rapport avec la demande."
      : "Le dossier de travail est le projet choisi par l'humain.";

    if (sameModel(roles.chief, roles.chatgpt) || (withGemini && sameModel(roles.chief, roles.gemini))) {
      return yield* stop(
        "Les conseillers doivent être des modèles différents du chef, sinon il valide ses propres angles morts.",
      );
    }

    // Asks every available advisor the same thing at once; a missing one is noted, not fatal.
    const askAdvisors = Effect.fn(function* (name, options) {
      if (fast) return {};
      const advisors = withGemini && !options.solo ? ["chatgpt", "gemini"] : ["chatgpt"];
      const answers = yield* Effect.all(
        advisors.map((who) =>
          agent.try(`${name}-${who}`, {
            project: payload.project,
            model: roles[who],
            runtimeMode: "approval-required",
            title: `Conseil · ${options.label} (${nameOf[who]})`,
            // Alone, an adviser covers both review missions.
            brief: `${options.brief(
              nameOf[who],
              advisors.length === 1 ? `${MISSIONS.chatgpt}\n${MISSIONS.gemini}` : MISSIONS[who],
            )}\n\n${ADVISER_RIGHTS}`,
            returns: options.returns,
            timeout: options.timeout,
            ...(options.workspace ? { workspace: options.workspace } : {}),
          }),
        ),
        { concurrency: advisors.length },
      );
      const given = {};
      answers.forEach((answer, index) => {
        const who = advisors[index];
        if (answer.outcome === "done") given[nameOf[who]] = answer.value;
        else absences.push(`${nameOf[who]} n'a pas pu aider (${options.label}) : ${answer.reason}`);
      });
      return given;
    });

    // ---------------- Relecture d'un changement fait en Direct ----------------
    // Claude wrote it, so only the two others review; their remarks go back to that conversation.
    if (payload.reviewChange) {
      const change = payload.reviewChange;
      const changes = yield* step(
        "diff",
        { returns: Changes },
        changeBetween(payload.project, change.from, change.to, change.files),
      );
      const reviews = yield* askAdvisors("review-1", {
        label: "relecture",
        brief: (who, mission) =>
          [
            `Tu es ${who}. Claude vient de faire ce changement dans le projet ouvert dans ce dossier, et tu le relis.`,
            "Un autre relecteur travaille en même temps que toi : ne modifie AUCUN fichier.",
            "Lis le changement ci-dessous, puis le code qu'il touche, et signale seulement les problèmes réels causés par CE changement, avec un cas concret. S'il n'y en a pas, dis-le : une liste vide est une bonne réponse.",
            mission,
            PLAIN_RULES,
            "Cette règle vaut pour `issue` (une phrase). Mets la précision utile à Claude (ligne, fonction, cas exact) dans `technical` ; `file` reste le chemin du fichier.",
            ...notesBlock,
            "",
            `Demande de l'humain : ${change.request}`,
            "",
            `Changement${changes.truncated ? " (début seulement, lis les fichiers pour la suite)" : ""} :\n${changes.stat}\n\n${changes.patch}`,
          ].join("\n"),
        returns: Review,
        timeout: "45 minutes",
      });
      const LEVELS = { blocker: "Bloquant", major: "Important", minor: "Détail" };
      const remarks = Object.entries(reviews).flatMap(([who, review]) =>
        review.findings.map((finding) => ({ who, ...finding })),
      );
      const readers = Object.keys(reviews).join(" et ");
      return {
        mode: "review",
        request: payload.task,
        project: payload.project,
        summary:
          readers === ""
            ? "Personne n'a pu relire ce changement."
            : remarks.length === 0
              ? `${readers} n'ont rien trouvé à redire.`.replace(/^(ChatGPT|Gemini) n'ont/, "$1 n'a")
              : `${remarks.length} remarque${remarks.length > 1 ? "s" : ""} sur ce changement.`,
        answer: remarks
          .map((remark) => `- **${LEVELS[remark.severity]}** (${remark.who}) : ${remark.issue}`)
          .join("\n"),
        sourceThread: change.thread,
        forClaude: tail(
          remarks
            .map(
              (remark) =>
                `- [${LEVELS[remark.severity]}] ${remark.who}, ${remark.file} : ${remark.issue}${remark.technical ? ` (${remark.technical})` : ""}`,
            )
            .join("\n"),
          5000,
        ),
        actions: [],
        overruled: [],
        absences,
      };
    }

    // 1. Claude parle en premier : il choisit le mode et donne sa première réponse ou son plan.
    // Fast Claude reads the request first; Opus takes over below when it is code.
    const lead = yield* agent("lead", {
      project: payload.project,
      model: deep ? roles.chief : roles.quick,
      title: "Conseil · Claude (chef)",
      runtimeMode: "auto",
      brief: [
        "Tu es CLAUDE, le CHEF d'une équipe de trois IA (toi, ChatGPT et Gemini). Tu parles en premier, ils te conseillent ensuite, et c'est toi qui décides.",
        "Lis la demande et choisis le mode :",
        "- `question` : question générale, sans rapport avec cet ordinateur ni avec du code à écrire. Réponds dans `summary` et `answer`, sans lire de fichiers.",
        "- `pc` : question sur CET ordinateur (fichiers, place disque, lenteur, programmes, réseau…). Examine le PC puis réponds dans `summary` et `answer`, en citant dans `evidence` chaque commande lancée et ce qu'elle a affiché. Mets dans `actions` ce que l'humain pourrait faire (avec la commande exacte), sans le faire.",
        "- Pour `question` et `pc`, mets `needsCouncil` à true seulement si une erreur aurait des conséquences (santé, argent, droit, sécurité, perte de fichiers, choix important), si la cause est difficile à trouver ou si tu n'es pas sûr de toi ; sinon false (par exemple place disque, version de Windows, mémoire), et ta réponse sera donnée directement.",
        "- `code` : il faut écrire ou modifier du code dans le projet. Dis seulement pourquoi dans `reason` : le plan sera écrit ensuite.",
        "- `review` : l'humain veut une revue (relire du code, chercher des bugs ou des failles), pas qu'on le modifie. Lis le code concerné et donne ta revue dans `summary` et `answer`, chaque problème avec un cas concret.",
        "- `clarify` : RAREMENT. Seulement si la demande peut vouloir dire deux choses très différentes ET qu'un mauvais choix ferait perdre beaucoup de temps. Mets alors une ou deux questions courtes dans `questions`. Dans le doute, choisis un autre mode et dis dans `answer` quelle hypothèse tu as faite.",
        "",
        READ_ONLY_RULES,
        EVIDENCE_RULES,
        STYLE_RULES,
        folderRule,
        REMEMBER_RULE,
        "Réponds en français, clairement, pour quelqu'un qui n'est pas forcément technique.",
        ...notesBlock,
        ...historyBlock,
        "",
        `Demande actuelle : ${payload.task}`,
      ].join("\n"),
      returns: Lead,
      timeout: "1 hour",
    });
    const kind = lead.value.kind;
    const remember = (lead.value.remember ?? []).slice(0, 2);

    // ---------------- Question de clarification ----------------
    // The person answers in the next message of the conversation, which carries this exchange.
    if (kind === "clarify") {
      const questions = (lead.value.questions ?? []).slice(0, 2);
      return {
        mode: kind,
        request: payload.task,
        project: payload.project,
        noProject: payload.noProject === true,
        testCommand: payload.testCommand ?? "",
        summary: `Questions de Claude avant de commencer : ${questions.join(" ")}`,
        answer: "",
        questions,
        remember,
        actions: [],
        overruled: [],
        absences,
      };
    }

    // ---------------- Réponse rapide ----------------
    // A simple question gets Claude's answer straight away; the person can still ask for the
    // Conseil's check afterwards.
    const quickAnswer =
      (fast && kind !== "code") ||
      ((kind === "question" || kind === "pc") && !deep && lead.value.needsCouncil !== true && payload.verify !== true);
    if (quickAnswer) {
      return {
        mode: kind,
        quick: true,
        request: payload.task,
        project: payload.project,
        noProject: payload.noProject === true,
        testCommand: payload.testCommand ?? "",
        summary: lead.value.summary ?? "",
        answer: lead.value.answer ?? "",
        actions: lead.value.actions ?? [],
        remember,
        attachedFiles,
        overruled: [],
        absences,
      };
    }

    // ---------------- Modes question et pc ----------------
    if (kind !== "code") {
      const isPc = kind === "pc";
      const isReview = kind === "review";
      // Blind: each adviser answers on its own, without seeing Claude's answer, so it is not
      // anchored on it. Claude then compares the three answers.
      const advice = yield* askAdvisors("answer", {
        label: "sa propre réponse",
        brief: (who) =>
          [
            `Tu es ${who}, dans une équipe de trois IA. Les deux autres répondent à la même demande en même temps que toi, sans se concerter.`,
            "Réponds de façon INDÉPENDANTE, avec ton propre raisonnement. Claude comparera les trois réponses : une idée que tu es seul à avoir est précieuse.",
            isPc
              ? "Examine toi-même CET ordinateur pour répondre, en citant dans `evidence` chaque commande lancée et ce qu'elle a affiché. Mets dans `actions` ce que l'humain pourrait faire, sans le faire."
              : isReview
                ? "C'est une REVUE : lis toi-même le code concerné et donne ta propre revue, chaque problème avec un cas concret. Ne modifie AUCUN fichier."
                : "Réponds sans lire de fichiers. Si tu n'es pas sûr d'un point, dis-le.",
            READ_ONLY_RULES,
            EVIDENCE_RULES,
            STYLE_RULES,
            folderRule,
            ...notesBlock,
            ...historyBlock,
            // Some measures of the PC are refused to an adviser: it reasons on the raw ones instead.
            ...(isPc && (lead.value.evidence ?? []).length > 0
              ? [
                  "",
                  `Mesures déjà faites sur ce PC (à utiliser si une commande t'est refusée) :\n${json(lead.value.evidence)}`,
                ]
              : []),
            "",
            `Demande actuelle : ${payload.task}`,
          ].join("\n"),
        returns: BlindAnswer,
        timeout: isPc || isReview ? "45 minutes" : "20 minutes",
      });

      let final = {
        summary: lead.value.summary ?? "",
        answer: lead.value.answer ?? "",
        actions: lead.value.actions ?? [],
        accepted: [],
        rejected: [],
      };
      if (Object.keys(advice).length > 0) {
        const decided = yield* agent("final-answer", {
          thread: lead.thread,
          brief: [
            "ChatGPT et Gemini ont répondu à la même demande, chacun de leur côté, sans voir ta réponse. Tu es le chef : compare les trois réponses (la tienne comprise) et fais la synthèse.",
            "Garde ce qui est juste, d'où que ça vienne. Ne te donne pas raison par défaut : si une autre réponse est meilleure, adopte-la.",
            "Quand les réponses se contredisent sur un fait vérifiable, vérifie-le toi-même (en lecture seule pour le PC) au lieu de choisir au hasard.",
            "Dans `agreements`, les points sur lesquels les trois s'accordent. Dans `disagreements`, chaque vrai désaccord avec la position de chacun (`positions`, clés Claude, ChatGPT, Gemini) et ce que tu retiens (`resolution`).",
            "`consensus` : agree (même conclusion), partial (même conclusion, détails différents) ou disagree (conclusions opposées). `confidence` : ta certitude sur la réponse finale.",
            "`accepted` : ce que tu as repris des autres. `rejected` : ce que tu écartes, et pourquoi.",
            READ_ONLY_RULES,
            EVIDENCE_RULES,
            STYLE_RULES,
            "Donne la réponse FINALE dans `summary` (une phrase) et `answer` (détails courts), et les actions proposées dans `actions`.",
            ...(payload.checking
              ? [
                  "",
                  "C'est une VÉRIFICATION de ta réponse rapide ci-dessous (les conseillers ne l'ont pas vue). Dans `corrections`, liste en 3 phrases courtes AU PLUS ce qui était faux ou manquait vraiment, sous la forme « La réponse rapide … » (jamais « ma réponse ») ; laisse vide si elle était juste pour l'essentiel.",
                  `Réponse rapide à vérifier :\n${payload.checking}`,
                ]
              : []),
            "",
            `Réponses indépendantes :\n${json(advice)}`,
          ].join("\n"),
          returns: FinalAnswer,
          timeout: "45 minutes",
        });
        final = decided.value;
      }

      return {
        mode: kind,
        request: payload.task,
        project: payload.project,
        noProject: payload.noProject === true,
        testCommand: payload.testCommand ?? "",
        summary: final.summary,
        answer: final.answer,
        actions: final.actions,
        overruled: final.rejected,
        consensus: final.consensus ?? null,
        confidence: final.confidence ?? null,
        disagreements: final.disagreements ?? [],
        corrections: final.corrections ?? [],
        verified: payload.verify === true,
        remember,
        attachedFiles,
        absences,
      };
    }

    // ---------------- Mode code ----------------
    // Said before the plan, not after ten minutes of work.
    if (!(yield* step("git-check", { returns: Schema.Boolean }, hasGitHistory(payload.project)))) {
      return yield* stop(
        payload.noProject
          ? "Pour écrire du code, choisis d'abord un projet : ouvre une nouvelle conversation et sélectionne-le sous le message. Rien n'a été modifié."
          : "Ce projet n'a pas encore d'historique Git, et le Conseil en a besoin pour travailler sur une copie sans toucher à tes fichiers. Clique sur « Préparer mon projet » sous le champ de message, puis redemande. Rien n'a été modifié.",
      );
    }
    // Opus, the strongest Claude, writes the plan and keeps leading the code work.
    const planned = yield* agent("plan", {
      project: payload.project,
      model: roles.chief,
      title: "Conseil · plan (Claude)",
      runtimeMode: "auto",
      brief: [
        "Tu es CLAUDE, le CHEF d'une équipe de trois IA (toi, ChatGPT et Gemini). Ils te conseilleront, et c'est toi qui décides.",
        "Lis le projet et écris un plan concret pour la demande (fichiers, étapes, risques, stratégie de test). Ne modifie encore AUCUN fichier.",
        PLAN_SUMMARY_RULE,
        "Mets `small` à true seulement si le changement est petit et sans risque (quelques lignes, un ou deux fichiers, rien de sensible) : le Conseil ira alors plus vite (pas d'avis sur le plan, une seule relecture).",
        STAGES_RULE,
        STYLE_RULES.split("\n")[0],
        ...notesBlock,
        ...historyBlock,
        "",
        `Demande actuelle : ${payload.task}`,
      ].join("\n"),
      returns: Plan,
      timeout: "1 hour",
    });
    let current = planned.value;
    const chiefThread = planned.thread;
    // A small change skips the plan debate, the plan approval and the extra tests: the code
    // still runs in an isolated worktree, is reviewed, and the person decides before it lands.
    const small = current.small === true && !deep;

    const planAdvice = small ? {} : yield* askAdvisors("advice-plan", {
      label: "avis sur le plan",
      brief: (who, mission) =>
        [
          `Tu es ${who}, CONSEILLER de Claude, le chef d'une équipe de trois IA. Il a écrit ce plan.`,
          "Lis le projet si utile et donne ton avis honnête sur le plan.",
          mission,
          "L'autre conseiller couvre l'autre mission : concentre-toi sur la tienne.",
          "Ne modifie AUCUN fichier. Claude décidera quoi faire de tes remarques.",
          PLAIN_RULES,
          "Cette règle vaut pour `points` et `suggestions` (une phrase chacun). Mets la précision utile à Claude (fichiers, fonctions, code) dans `technical`.",
          ...notesBlock,
          ...historyBlock,
          "",
          `Demande actuelle : ${payload.task}`,
          "",
          `Plan :\n${json(current)}`,
        ].join("\n"),
      returns: Advice,
      timeout: "1 hour",
    });

    if (Object.keys(planAdvice).length > 0) {
      const decision = yield* agent("decide-plan", {
        thread: chiefThread,
        brief: [
          "Tes conseillers ont donné leur avis sur ton plan. Tu es le chef : pour chaque point, intègre-le s'il est juste,",
          "sinon refuse-le en expliquant pourquoi (ces refus seront montrés à l'humain). S'ils se contredisent, tranche.",
          "Renvoie le plan complet revu dans `plan`. Ce que tu as repris ou refusé va dans `accepted` et `rejected`, pas dans le résumé.",
          PLAIN_RULES,
          DECISION_RULES,
          PLAN_SUMMARY_RULE,
          "",
          `Avis :\n${json(planAdvice)}`,
        ].join("\n"),
        returns: Decision,
        timeout: "1 hour",
      });
      // A revised plan that says nothing of the stages keeps them.
      current = { ...decision.value.plan, stages: decision.value.plan.stages ?? current.stages };
      overruled.push(...decision.value.rejected);
      // The full decision can pass the journal's per-step size cap; the page shows this short copy.
      yield* step(
        "plan-revised",
        {
          returns: Schema.Struct({
            summary: Schema.String,
            accepted: Schema.Array(Schema.String),
            rejected: Schema.Array(Rejected),
          }),
        },
        Effect.succeed({
          summary: current.summary,
          accepted: decision.value.accepted ?? [],
          rejected: decision.value.rejected,
        }),
      );
    }

    // The person can answer the plan's questions (or change it) as many times as needed before code.
    for (let round = 0; !small; round++) {
      const planOk = yield* ask(round === 0 ? "plan-ok" : `plan-ok-${round}`, {
        kind: "plan",
        title:
          // The plan itself is the message just above; the card only asks.
          overruled.length === 0
            ? "Le plan de Claude est prêt (juste au-dessus). On lance le code ?"
            : `Le plan de Claude est prêt (juste au-dessus) ; il a refusé ${overruled.length} avis de ses conseillers. On lance le code ?`,
        choices: [
          { value: "go", description: "Claude code dans une copie. Ton projet ne change pas sans ton accord." },
          { value: "change", description: "Réponds à ses questions ou demande un autre plan.", requireReason: true },
          { value: "stop", description: "On s'arrête là. Ton projet ne change pas." },
        ],
        data: { plan: current, advice: planAdvice, overruled, absences },
        timeout: "7 days",
      });
      if (Option.isNone(planOk) || planOk.value.choice === "stop") {
        return yield* stop("Tu as arrêté avant le code : ton projet n'a pas changé.");
      }
      if (planOk.value.choice === "go") break;
      const revised = yield* agent(`plan-revise-${round + 1}`, {
        thread: chiefThread,
        brief: [
          "L'humain a lu ton plan et te répond ci-dessous. Revois le plan en suivant sa réponse ; ne modifie encore AUCUN fichier.",
          PLAN_SUMMARY_RULE,
          "",
          `Réponse de l'humain : ${planOk.value.reason ?? ""}`,
        ].join("\n"),
        returns: Plan,
        timeout: "1 hour",
      });
      current = { ...revised.value, stages: revised.value.stages ?? current.stages };
    }

    // The person's command wins; otherwise the project's own test command, when there is one.
    const testCommand =
      payload.testCommand ||
      (payload.noProject
        ? ""
        : yield* step("detect-tests", { returns: Schema.String }, detectTestCommand(payload.project)));
    // A project with its own tests gets new ones from Claude, in the same style and without the wait.
    const written = fast || small || testCommand !== ""
      ? { outcome: "skipped" }
      : yield* agent.try("tests-chatgpt", {
      project: payload.project,
      model: roles.chatgpt,
      runtimeMode: "approval-required",
      title: "Conseil · tests (ChatGPT)",
      brief: [
        "Tu AIDES Claude, le chef d'une équipe de trois IA. Il va coder ce plan.",
        "Écris des tests indépendants qui vérifient que la demande est bien faite, dans le style de test du projet.",
        "Ne modifie AUCUN fichier : renvoie le contenu des fichiers de test (chemins relatifs au projet). Claude les ajoutera.",
        ...notesBlock,
        ...historyBlock,
        "",
        `Demande actuelle : ${payload.task}`,
        "",
        `Plan :\n${json(current)}`,
        "",
        ADVISER_RIGHTS,
      ].join("\n"),
      returns: Tests,
      timeout: "1 hour",
    });
    const helperTests = written.outcome === "done" ? written.value : null;
    if (written.outcome === "failed") absences.push(`ChatGPT n'a pas pu écrire de tests : ${written.reason}`);

    const testHint = testCommand
      ? `Commande de test : ${testCommand} (le Conseil la lancera aussi lui-même pour vérifier).`
      : "Lance les tests pertinents du projet.";
    const keptBranch = payload.baseRef && payload.baseRef !== "HEAD" ? payload.baseRef : null;
    const startPoint = yield* step(
      "start-point",
      { returns: Schema.String },
      startPointOf(payload.project, keptBranch, branch),
    );
    const stages = small || fast ? [] : (current.stages ?? []).filter((stage) => stage.trim() !== "").slice(0, 6);
    const stageBrief = (index) =>
      `GROS CHANTIER EN ${stages.length} ÉTAPES. Fais UNIQUEMENT l'étape ${index + 1}/${stages.length} : ${stages[index]}\nTeste-la avant de rendre. Les étapes suivantes te seront demandées ensuite.`;
    let dev = yield* agent("develop", {
      project: payload.project,
      model: roles.chief,
      title: "Conseil · développement (Claude)",
      runtimeMode: "auto",
      workspace: { type: "worktree", baseRef: startPoint, branch },
      brief: [
        "Tu es CLAUDE, le CHEF. Implémente ce plan validé par l'humain.",
        "Tu travailles dans un worktree Git isolé. Ne pousse rien et ne crée pas de pull request.",
        helperTests === null
          ? "Ajoute ou adapte les tests qui vérifient la demande, dans le style de ceux du projet (sauf si le changement ne se teste pas)."
          : "ChatGPT a écrit des tests indépendants ci-dessous : ajoute-les au projet. Corrige-les seulement s'ils sont faux, et dis pourquoi.",
        testHint,
        ...(stages.length > 1 ? [stageBrief(0)] : []),
        RESULT_SUMMARY_RULE,
        "Dans ta réponse, `worktreePath` est le chemin absolu de ton dossier de travail (pwd) et `branch` la branche Git courante.",
        payload.baseRef && payload.baseRef !== "HEAD"
          ? `Tu repars du travail déjà gardé dans cette conversation (branche ${payload.baseRef}) : construis par-dessus.`
          : "",
        ...notesBlock,
        ...historyBlock,
        "",
        `Demande actuelle : ${payload.task}`,
        "",
        `Plan :\n${json(current)}`,
        ...(helperTests === null ? [] : ["", `Tests de ChatGPT :\n${json(helperTests)}`]),
      ].join("\n"),
      returns: DevReport,
      timeout: "3 hours",
    });

    // One stage at a time, in the same conversation; each is a saved step, so a stop loses one at most.
    for (let index = 1; index < stages.length; index++) {
      const checked = testCommand
        ? yield* step(`tests-stage-${index}`, { returns: TestRun }, runTests(testCommand, dev.value.worktreePath))
        : null;
      const next = yield* agent(`develop-${index + 1}`, {
        thread: dev.thread,
        brief: [
          checked === null
            ? ""
            : checked.passed
              ? "Les tests passent après l'étape précédente."
              : `Des tests ÉCHOUENT après l'étape précédente : corrige-les d'abord.\n${tail(checked.output, 3000)}`,
          stageBrief(index),
          testHint,
          RESULT_SUMMARY_RULE,
          "`summary`, `filesChanged` et `tryIt` décrivent TOUT le travail depuis le début, pas seulement cette étape.",
        ]
          .filter(Boolean)
          .join("\n"),
        returns: DevReport,
        timeout: "3 hours",
      });
      dev = { ...dev, value: next.value };
    }

    let tests = null;
    let reviews = {};
    let done = false;
    let updatedNotes = null;
    for (let round = 1; round <= maxRounds; round++) {
      tests = testCommand
        ? yield* step(`tests-${round}`, { returns: TestRun }, runTests(testCommand, dev.value.worktreePath))
        : { passed: dev.value.testsPassed, output: dev.value.testOutput };

      const shown = yield* step(`diff-${round}`, { returns: Changes }, diffOf(dev.value.worktreePath));
      reviews = yield* askAdvisors(`review-${round}`, {
        label: `relecture ${round}`,
        solo: small,
        workspace: { type: "existing_worktree", worktreePath: dev.value.worktreePath },
        brief: (who, mission) =>
          [
            `Tu es ${who}, CONSEILLER de Claude, le chef. Il a codé ce changement dans ce dossier.`,
            "Un autre conseiller relit en même temps que toi : ne modifie AUCUN fichier.",
            "Lis le changement ci-dessous (en entier : git diff HEAD), puis le code qu'il touche, et signale les problèmes réels avec un cas concret.",
            mission,
            PLAIN_RULES,
            "Cette règle vaut pour `issue` (une phrase). Mets la précision utile à Claude (ligne, fonction, cas exact) dans `technical` ; `file` reste le chemin du fichier.",
            ...contextBlock,
            "",
            `Plan :\n${json(current)}`,
            "",
            `Changement${shown.truncated ? " (début seulement)" : ""} :\n${shown.stat}\n\n${shown.patch}`,
            "",
            `Résultat des tests (lancés par le Conseil) : ${tests.passed ? "OK" : "ÉCHEC"}\n${tail(tests.output, 3000)}`,
          ].join("\n"),
        returns: Review,
        timeout: "2 hours",
      });

      const fix = yield* agent(`decide-${round}`, {
        thread: dev.thread,
        brief: [
          "Tu es le CHEF. Voici les relectures de tes conseillers et le résultat des tests lancés par le Conseil.",
          "Corrige ce qui est juste, refuse le reste en expliquant pourquoi. Les tests DOIVENT passer : c'est la seule règle que tu ne peux pas ignorer.",
          "Mets `done` à true seulement si tu juges le travail fini et que les tests passent.",
          RESULT_SUMMARY_RULE,
          DECISION_RULES,
          PLAIN_RULES,
          "",
          NOTES_RULES,
          "Mets dans `notes` les notes du projet à jour, en tenant compte de ce travail. Elles ne seront enregistrées que si l'humain garde le résultat.",
          ...notesBlock,
          "",
          `Tests : ${tests.passed ? "OK" : "ÉCHEC"}\n${tail(tests.output, 3000)}`,
          "",
          `Relectures :\n${json(reviews)}`,
        ].join("\n"),
        returns: ChiefFix,
        timeout: "3 hours",
      });
      dev = { ...dev, value: fix.value.report };
      overruled.push(...fix.value.rejected);
      if (fix.value.notes) updatedNotes = fix.value.notes;

      if (fix.value.done) {
        tests = testCommand
          ? yield* step(`tests-final-${round}`, { returns: TestRun }, runTests(testCommand, dev.value.worktreePath))
          : { passed: fix.value.report.testsPassed, output: fix.value.report.testOutput };
        if (tests.passed) {
          done = true;
          break;
        }
      }
    }

    // What changed, shown to the person before they decide.
    const changes = yield* step("diff", { returns: Changes }, diffOf(dev.value.worktreePath));
    const canApply = !payload.noProject;
    const previewPage = yield* step(
      "preview-page",
      { returns: Schema.String },
      previewPageOf(dev.value.worktreePath, dev.value.filesChanged),
    );

    const applyChoice = {
      value: "apply",
      description: done
        ? "Les changements vont dans ton dossier. Tu vérifies, puis tu publies toi-même."
        : "Attention, ce code n'est pas terminé. Il ira quand même dans ton dossier.",
    };
    const keepChoice = {
      value: "keep",
      description: canApply
        ? "Le code est mis de côté. Ton projet ne change pas, et tu pourras le mettre après."
        : "Le code est mis de côté.",
    };
    const verdict = yield* ask("result-ok", {
      kind: "result",
      title: done
        ? "Claude a terminé et les tests passent. Que faire de ces changements ?"
        : tests?.passed
          ? `Après ${maxRounds} essai(s), Claude pense qu'il reste des choses à régler. Que faire ?`
          : `Après ${maxRounds} essai(s), des tests ne passent toujours pas. Que faire ?`,
      // The first choice is the highlighted one: unfinished code is not pushed into the project.
      choices: [
        ...(canApply ? (done ? [applyChoice, keepChoice] : [keepChoice, applyChoice]) : [keepChoice]),
        { value: "discard", description: "On oublie ce code. Ton projet ne change pas.", requireReason: true },
      ],
      data: { plan: current, developer: dev.value, tests, reviews, overruled, absences, changes, previewPage },
      timeout: "7 days",
    });
    const choice = Option.isNone(verdict) ? "no-answer" : verdict.value.choice;
    const keptCode = choice === "keep" || choice === "apply";

    // Kept work is committed on its branch, so the next message of the conversation builds on it.
    const committed = keptCode
      ? yield* step(
          "commit-kept",
          { returns: Schema.String },
          commitAll(dev.value.worktreePath, `Conseil : ${payload.task.slice(0, 72)}`),
        )
      : null;

    // A failure (conflict, no repository) is reported, never fatal: the work stays on its branch.
    // The notes describe the project as it is: code kept aside only reaches them once applied.
    const put =
      choice === "apply" ? yield* putInProject(dev.value.branch, testCommand, updatedNotes) : null;
    if (choice === "discard") {
      yield* step.try("copy-remove", { returns: Schema.Boolean }, removeCopy(payload.project, dev.value.branch, true));
    }

    return {
      mode: "code",
      committed,
      notesFile: put?.notesFile ?? null,
      notesBefore: put?.notesBefore ?? null,
      projectTests: put?.projectTests ?? null,
      applied: put?.applied ?? null,
      remember,
      tryIt: dev.value.tryIt ?? [],
      request: payload.task,
      project: payload.project,
      noProject: payload.noProject === true,
      testCommand,
      choice,
      pendingNotes: choice === "keep" || put?.applied.ok === false ? updatedNotes : null,
      finished: done,
      testsPassed: tests?.passed ?? false,
      branch: dev.value.branch,
      worktreePath: dev.value.worktreePath,
      summary: dev.value.summary,
      filesChanged: dev.value.filesChanged,
      overruled,
      absences,
    };
  }),
);
