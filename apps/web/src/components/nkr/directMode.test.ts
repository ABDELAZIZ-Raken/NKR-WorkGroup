import type { OrchestrationV2ThreadShell } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { directFilesError, isDirectThread, routeOf } from "./directMode";

const lineage = (extra: object = {}) =>
  ({
    parentThreadId: null,
    relationshipToParent: null,
    ...extra,
  }) as unknown as OrchestrationV2ThreadShell["lineage"];

describe("isDirectThread", () => {
  it("lists the person's own conversations only", () => {
    const thread = { archivedAt: null, lineage: lineage(), workflowRun: null };
    expect(isDirectThread(thread)).toBe(true);
    expect(isDirectThread({ ...thread, archivedAt: "2026-12-25" })).toBe(false);
    expect(isDirectThread({ ...thread, workflowRun: { runId: "run" } })).toBe(false);
    expect(
      isDirectThread({ ...thread, lineage: lineage({ relationshipToParent: "subagent" }) }),
    ).toBe(false);
    expect(isDirectThread({ ...thread, lineage: lineage({ workflowStep: true }) })).toBe(false);
  });
});

describe("routeOf", () => {
  it("sends small changes to Claude alone and risky ones to everyone", () => {
    for (const small of ["Change la couleur du titre", "Supprime le bouton rouge", ""]) {
      expect(routeOf(small, true).mode).toBe("direct");
    }
    for (const risky of [
      "Ajoute le paiement par carte",
      "Corrige la page de Connexion",
      "Fais une refonte du site",
      "Qu’en penses-tu ?",
      "a".repeat(501),
    ]) {
      expect(routeOf(risky, true).mode).toBe("conseil");
    }
    expect(routeOf("Change la couleur", false).mode).toBe("conseil");
  });
});

describe("directFilesError", () => {
  it("takes images and says what to do with the rest", () => {
    expect(directFilesError([])).toBeNull();
    expect(directFilesError([{ type: "image/png", size: 10 }])).toBeNull();
    expect(directFilesError([{ type: "application/pdf", size: 10 }])).toContain("images");
    expect(directFilesError([{ type: "image/png", size: 11 * 1024 * 1024 }])).toContain("10 Mo");
  });
});
