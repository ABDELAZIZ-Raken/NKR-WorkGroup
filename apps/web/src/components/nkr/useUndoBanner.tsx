// NKR WorkGroup: above the message box, what to do with the last message's changes in the project:
// take them back, look at them, have them reviewed, or save them as a version.
import type { EnvironmentId, OrchestrationTurnUndo, ThreadId } from "@t3tools/contracts";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T } from "gt-react";
import { useNavigate } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { SaveIcon, Undo2Icon } from "lucide-react";
import { useState } from "react";

import { newMessageId } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useWorkflowEnvironmentIds } from "../workflows/useWorkflowEnvironmentIds";
import { ProjectPreview } from "./ProjectPreview";
import { useProjectCare } from "./useProjectCare";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import type { ComposerBannerStackItem } from "../chat/ComposerBannerStack";
import { Button } from "../ui/button";

const REASONS: Record<string, string> = {
  busy: "Claude travaille encore : attends qu'il ait fini, ou arrête-le.",
  conflict: "Impossible : ces lignes ont changé depuis. Rien n'a été modifié.",
  stale: "La situation a changé entre-temps. Vérifie et réessaie.",
};

const filesLabel = (files: ReadonlyArray<string>) =>
  files.length === 1 ? files[0]! : `${files.length} fichiers`;

export function useUndoBanner(input: {
  readonly environmentId: EnvironmentId;
  /** Null hides the banner: nothing sent yet, a separate copy, or Claude still at work. */
  readonly threadId: ThreadId | null;
  readonly revision: string;
  /** The person's own project folder; null for a scratch chat. */
  readonly cwd: string | null;
  /** What the person last asked, for the reviewers and the version's name. */
  readonly request: string;
}): ComposerBannerStackItem | null {
  const { environmentId, threadId } = input;
  const [clicks, setClicks] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ readonly key: string; readonly text: string } | null>(null);
  const key = `${threadId}:${input.revision}`;
  const state = useEnvironmentQuery(
    threadId === null
      ? null
      : orchestrationEnvironment.turnUndo({
          environmentId,
          input: { threadId, revision: `${input.revision}:${clicks}` },
        }),
  );
  const undoTurn = useAtomCommand(orchestrationEnvironment.undoTurn, { reportFailure: false });
  const care = useProjectCare(
    environmentId,
    threadId === null ? null : input.cwd,
    `${input.revision}:${clicks}`,
  );
  const navigate = useNavigate();
  const canReview = useWorkflowEnvironmentIds().includes(environmentId);
  const startReview = useAtomCommand(serverEnvironment.startWorkflowRun, {
    label: "conseil review",
  });
  const undo = state.data?.undo ?? null;
  const redo = state.data?.redo ?? null;
  if (threadId === null) return null;
  if (undo === null && redo === null) {
    if (care.note !== null && care.note.ok) {
      return {
        id: "nkr-undo",
        variant: "default",
        icon: <SaveIcon aria-hidden />,
        title: care.note.text,
      };
    }
    if (care.state === null || care.state.ready || care.state.tooWide) return null;
    return {
      id: "nkr-undo",
      variant: "warning",
      icon: <SaveIcon aria-hidden />,
      title: care.note?.text ?? "Ce projet n'a pas de sauvegarde : tu ne pourras pas annuler",
      actions: (
        <Button
          size="xs"
          variant="outline"
          disabled={care.busy}
          title="Enregistre une première version sur ton PC. Rien n'est publié."
          onClick={() => void care.save("Première version")}
        >
          <T>Préparer mon projet</T>
        </Button>
      ),
    };
  }

  const review = async (turn: NonNullable<OrchestrationTurnUndo["undo"]>) => {
    setBusy(true);
    const conversation = newMessageId();
    const result = await startReview({
      environmentId,
      input: {
        workflow: "nkr-conseil",
        input: {
          conversation,
          project: input.cwd ?? turn.cwd,
          task: `Avis sur : ${input.request || filesLabel(turn.files)}`.slice(0, 200),
          depth: "normal",
          reviewChange: {
            from: turn.from,
            to: turn.to,
            files: turn.files,
            thread: threadId,
            request: input.request.slice(0, 4000),
          },
        },
        idempotencyKey: conversation,
      },
    });
    setBusy(false);
    if (!AsyncResult.isSuccess(result)) return;
    await navigate({ to: "/conseil", search: { run: conversation } });
  };

  const run = async (action: "undo" | "redo", turnCount: number) => {
    setBusy(true);
    setError(null);
    const result = await undoTurn({ environmentId, input: { threadId, turnCount, action } });
    setBusy(false);
    setClicks((count) => count + 1);
    if (result._tag === "Failure") {
      const failure = squashAtomCommandFailure(result);
      const reason =
        typeof failure === "object" && failure !== null && "reason" in failure
          ? String(failure.reason)
          : "";
      setError({ key, text: REASONS[reason] ?? "Ça n'a pas marché. Rien n'a été modifié." });
    }
  };

  const shownError = error?.key === key ? error.text : null;
  return {
    id: "nkr-undo",
    variant: shownError === null ? "default" : "warning",
    icon: <Undo2Icon aria-hidden />,
    title:
      shownError ??
      care.note?.text ??
      (redo === null
        ? `Claude a modifié ${filesLabel(undo!.files)}`
        : `Annulé : ${filesLabel(redo.files)}`),
    ...(shownError === null && care.note === null && redo !== null && undo !== null
      ? { description: `Message d'avant : ${filesLabel(undo.files)}` }
      : {}),
    actions: (
      <>
        {redo === null && care.state !== null && input.cwd !== null ? (
          <ProjectPreview
            environmentId={environmentId}
            threadId={threadId}
            cwd={input.cwd}
            preview={care.state.preview}
            size="xs"
          />
        ) : null}
        {redo === null && undo !== null && canReview ? (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            title="ChatGPT et Gemini relisent ce changement (quelques minutes)."
            onClick={() => void review(undo)}
          >
            <T>Avis des autres</T>
          </Button>
        ) : null}
        {care.state?.ready === true && care.state.changed > 0 ? (
          <Button
            size="xs"
            variant="outline"
            disabled={care.busy || busy}
            title="Garde l'état actuel du projet sur ton PC. Rien n'est publié."
            onClick={() => void care.save(input.request.split("\n")[0] ?? "")}
          >
            <T>Enregistrer une version</T>
          </Button>
        ) : null}
        {redo === null ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            onClick={() => void run("redo", redo.turnCount)}
          >
            <T>Remettre</T>
          </Button>
        )}
        {undo === null ? null : (
          <Button
            size="xs"
            variant="outline"
            disabled={busy}
            title={undo.files.join("\n")}
            onClick={() => void run("undo", undo.turnCount)}
          >
            {redo === null ? <T>Annuler</T> : <T>Annuler aussi celui d'avant</T>}
          </Button>
        )}
      </>
    ),
  };
}
