// NKR WorkGroup: Direct is one lasting conversation with Claude alone, working in the project
// folder itself. It is a normal T3 Code thread, so follow-ups, steering and live work come with it.
import {
  isListedThreadLineage,
  isProviderSendTurnSupportedImageMimeType,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  ProviderInstanceId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

const WorkMode = Schema.Literals(["auto", "conseil", "direct"]);
export type WorkMode = typeof WorkMode.Type;
export const useWorkMode = () =>
  useLocalStorage<WorkMode, WorkMode>("nkr:work-mode", "auto", WorkMode);

// What costs the most when it goes wrong, in the words a person uses.
const RISKS = [
  [/paiement|payer|stripe|paypal|factur|carte bancaire/, "ça touche à l'argent"],
  [
    /mots? de passe|connexion|authentif|s[ée]curit|cl[ée]s? api|\blogin\b|permission|chiffr/,
    "ça touche à la sécurité",
  ],
  [
    /base de donn[ée]es|migration|\bsql\b|donn[ée]es (des )?(clients|utilisateurs)/,
    "ça touche aux données",
  ],
  [
    /supprim\w* (tou|les|la base|le dossier)|\btout effacer|mise en production|d[ée]ploie/,
    "c'est difficile à défaire",
  ],
  [
    /refonte|refactor|architecture|r[ée][ée]cri[st]|de z[ée]ro|tout le (projet|site|code)|application compl[èe]te|site complet/,
    "c'est un gros chantier",
  ],
  [
    /\bavis\b|qu'en penses|compare|lequel|laquelle|meilleure? (solution|fa[çc]on|choix)/,
    "tu demandes un avis",
  ],
] as const;
const LONG_REQUEST = 500;

/** Who should do this: Claude alone for a small change, everyone when it matters; and why. */
export function routeOf(
  task: string,
  hasProject: boolean,
): { readonly mode: "conseil" | "direct"; readonly why: string } {
  if (!hasProject) return { mode: "conseil", why: "aucun projet choisi" };
  const text = task.toLowerCase().replaceAll("’", "'");
  const risk = RISKS.find(([words]) => words.test(text));
  if (risk !== undefined) return { mode: "conseil", why: risk[1] };
  return text.length > LONG_REQUEST
    ? { mode: "conseil", why: "la demande est longue" }
    : { mode: "direct", why: "petite demande" };
}

export const DIRECT_MODEL: ModelSelection = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-6",
};

/** The threads a person talks to: not a Conseil's own agents, nor a thread's helpers. */
export const isDirectThread = (thread: {
  readonly archivedAt: string | null;
  readonly lineage: OrchestrationV2ThreadShell["lineage"];
  readonly workflowRun?: unknown;
}) => thread.archivedAt === null && !thread.workflowRun && isListedThreadLineage(thread.lineage);

/** Why these files cannot open a Direct conversation, or null. Its own box takes any file. */
export function directFilesError(
  files: ReadonlyArray<{ readonly type: string; readonly size: number }>,
): string | null {
  if (!files.every((file) => isProviderSendTurnSupportedImageMimeType(file.type))) {
    return "En Direct, seules les images vont avec le premier message. Tu pourras joindre les autres fichiers juste après.";
  }
  return files.some((file) => file.size > PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)
    ? "10 Mo au maximum par image."
    : null;
}
