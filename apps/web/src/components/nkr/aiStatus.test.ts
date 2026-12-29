import { describe, expect, it } from "vite-plus/test";

import { aiStatusOf, limitWarningOf } from "./aiStatus";

const ready = {
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
} as const;

describe("limitWarningOf", () => {
  const limits = (usedPercent: number, extra: object = {}) => ({
    checkedAt: "2026-12-25T10:00:00Z",
    windows: [{ id: "5h", kind: "session" as const, label: "5 h", usedPercent, ...extra }],
  });
  const warning = (value: ReturnType<typeof limits> | undefined) =>
    limitWarningOf("Claude", "claude-opus-5-5", value, "2026-12-25T12:00");

  it("warns only near a limit that still counts for this model", () => {
    expect(warning(undefined)).toBeNull();
    expect(warning(limits(60))).toBeNull();
    expect(warning(limits(92))).toBe("Claude a utilisé 92 % de sa limite");
    expect(warning(limits(100))).toBe("Claude a atteint sa limite");
    expect(warning(limits(92, { resetsAt: "2026-12-25T11:00:00Z" }))).toBeNull();
    expect(warning(limits(92, { resetsAt: "2026-12-25T15:00:00Z" }))).toContain("retour");
    expect(warning(limits(92, { modelIds: ["claude-haiku"] }))).toBeNull();
  });
});

describe("aiStatusOf", () => {
  it("says what is wrong, the first thing to fix first", () => {
    expect(aiStatusOf(ready)).toEqual({ label: "Connectée", ok: true });
    expect(aiStatusOf({ ...ready, auth: { status: "unknown" } }).ok).toBe(true);
    expect(aiStatusOf(undefined).label).toBe("Pas installée");
    expect(aiStatusOf({ ...ready, installed: false }).label).toBe("Pas installée");
    expect(aiStatusOf({ ...ready, enabled: false }).label).toBe("Désactivée");
    expect(aiStatusOf({ ...ready, status: "error" }).label).toBe("Ne répond pas");
    expect(
      aiStatusOf({ ...ready, status: "error", auth: { status: "unauthenticated" } }).label,
    ).toBe("À connecter");
  });
});
