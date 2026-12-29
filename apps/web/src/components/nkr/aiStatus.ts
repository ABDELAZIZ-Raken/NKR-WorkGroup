// NKR WorkGroup: whether each AI of the Conseil can work, in one plain word.
import type { ServerProvider } from "@t3tools/contracts";

const NEARLY_OUT = 85;

/** A warning when an AI has almost used up its subscription for now; null otherwise. */
export function limitWarningOf(
  name: string,
  model: string,
  limits: ServerProvider["usageLimits"],
  /** A UTC time, as in `2026-12-25T18:30`: a window already reset says nothing. */
  now: string,
): string | null {
  const worst = (limits?.windows ?? [])
    .filter(
      (window) =>
        window.usedPercent >= NEARLY_OUT &&
        (window.modelIds === undefined || window.modelIds.includes(model)) &&
        (window.resetsAt === undefined || window.resetsAt > now),
    )
    .toSorted((left, right) => right.usedPercent - left.usedPercent)[0];
  if (worst === undefined) return null;
  const back =
    worst.resetsAt === undefined
      ? ""
      : `, retour ${new Date(worst.resetsAt).toLocaleString("fr-FR", { weekday: "long", hour: "2-digit", minute: "2-digit" })}`;
  return worst.usedPercent >= 100
    ? `${name} a atteint sa limite${back}`
    : `${name} a utilisé ${Math.round(worst.usedPercent)} % de sa limite${back}`;
}

export type AiStatus = { readonly label: string; readonly ok: boolean };

export function aiStatusOf(
  provider: Pick<ServerProvider, "enabled" | "installed" | "status" | "auth"> | undefined,
): AiStatus {
  if (provider === undefined || !provider.installed) return { label: "Pas installée", ok: false };
  if (!provider.enabled || provider.status === "disabled") {
    return { label: "Désactivée", ok: false };
  }
  if (provider.auth.status === "unauthenticated") return { label: "À connecter", ok: false };
  if (provider.status === "error") return { label: "Ne répond pas", ok: false };
  return { label: provider.auth.status === "authenticated" ? "Connectée" : "Prête", ok: true };
}
