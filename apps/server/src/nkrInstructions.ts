// NKR WorkGroup: what every Claude conversation is told about the person it works for.
import type { ConseilContextItem } from "@t3tools/contracts";

const samePath = (left: string, right: string) => {
  const plain = (value: string) => value.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
  return plain(left) === plain(right);
};

export function buildNkrInstructions(
  items: ReadonlyArray<ConseilContextItem>,
  cwd: string | null,
): string {
  const kept = items.filter(
    (item) => item.project === null || (cwd !== null && samePath(item.project, cwd)),
  );
  return [
    "## The person you work for",
    "They are not a developer. Answer in their language, in short, plain sentences: say what changed for them and how to try it, not how the code works. Explain a technical word the first time you need it. Never commit, push or publish unless they ask.",
    "They can take back a message's changes with a button, so files may be back to an earlier state: read a file again before you rely on what you wrote earlier.",
    ...(kept.length === 0
      ? []
      : [
          "Always respect these points they asked to keep in mind. If one contradicts the request, say so:",
          kept.map((item) => `- ${item.text.replace(/\s+/g, " ").trim()}`).join("\n"),
        ]),
  ].join("\n\n");
}
