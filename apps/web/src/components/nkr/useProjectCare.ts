// NKR WorkGroup: what a project folder needs (a first version, a save) and how to look at it.
import type { EnvironmentId } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";

import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";

const REASONS: Record<string, string> = {
  "too-wide": "Ce dossier est trop large : choisis le dossier d'un seul projet.",
  "too-big": "Ce projet contient trop de fichiers lourds pour être enregistré.",
  nothing: "Rien de nouveau à enregistrer.",
};

export function useProjectCare(
  environmentId: EnvironmentId | null,
  /** Null asks nothing: no project, or a folder that is not the person's. */
  cwd: string | null,
  revision = "",
) {
  const [saves, setSaves] = useState(0);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{
    readonly key: string;
    readonly ok: boolean;
    readonly text: string;
  } | null>(null);
  const key = `${cwd}:${revision}`;
  const care = useEnvironmentQuery(
    environmentId === null || cwd === null
      ? null
      : orchestrationEnvironment.projectCare({
          environmentId,
          input: { cwd, revision: `${revision}:${saves}` },
        }),
  );
  const saveVersion = useAtomCommand(orchestrationEnvironment.saveVersion, {
    reportFailure: false,
  });

  const save = async (message: string) => {
    if (environmentId === null || cwd === null || busy) return;
    setBusy(true);
    setNote(null);
    const result = await saveVersion({
      environmentId,
      input: { cwd, message: message.slice(0, 200) },
    });
    setBusy(false);
    setSaves((count) => count + 1);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      const reason =
        typeof failure === "object" && failure !== null && "reason" in failure
          ? String(failure.reason)
          : "";
      setNote({ key, ok: false, text: REASONS[reason] ?? "Impossible d'enregistrer ce projet." });
      return;
    }
    const { leftOut } = result.value;
    setNote({
      key,
      ok: true,
      text:
        leftOut.length === 0
          ? "✅ Version enregistrée sur ton PC."
          : `✅ Version enregistrée, sans ${leftOut.join(", ")} (mots de passe ou clés).`,
    });
  };
  return { state: care.data, busy, note: note?.key === key ? note : null, save };
}
