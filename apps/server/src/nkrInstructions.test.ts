import { describe, expect, it } from "vite-plus/test";

import { buildNkrInstructions } from "./nkrInstructions.ts";

describe("buildNkrInstructions", () => {
  it("keeps the general points and this project's only", () => {
    const text = buildNkrInstructions(
      [
        { text: "Toujours en français", project: null },
        { text: "Prix en euros", project: "C:\\Projets\\Site" },
        { text: "Ne pas toucher au panier", project: "C:\\Projets\\Autre" },
      ],
      "c:/projets/site/",
    );
    expect(text).toContain("- Toujours en français\n- Prix en euros");
    expect(text).not.toContain("panier");
    expect(buildNkrInstructions([], null)).not.toContain("keep in mind");
  });
});
