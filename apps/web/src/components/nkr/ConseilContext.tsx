// NKR WorkGroup: « À retenir », what every AI of the Conseil must keep in mind. It lives in the
// server's settings, so it follows the person to every device, and goes with each request.
import type { ConseilContextItem } from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { PinIcon, PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { usePrimarySettings, useUpdatePrimarySettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { addContext, contextFor } from "./conversations";

export function useConseilContext() {
  const items = usePrimarySettings((settings) => settings.conseilContext);
  const update = useUpdatePrimarySettings();
  return {
    items,
    add: (item: ConseilContextItem) => update({ conseilContext: addContext(items, item) }),
    remove: (item: ConseilContextItem) =>
      update({
        conseilContext: items.filter(
          (other) => other.text !== item.text || other.project !== item.project,
        ),
      }),
  };
}

export function ConseilContextButton(props: {
  /** The project folder in use; null without one. */
  readonly project: string | null;
  readonly projectTitle: string | null;
}) {
  const gt = useGT();
  const { items, add, remove } = useConseilContext();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [everywhere, setEverywhere] = useState(false);
  const active = contextFor(items, props.project);
  const scoped = props.project !== null && !everywhere;
  const save = () => {
    if (text.trim() === "") return;
    add({ text, project: scoped ? props.project : null });
    setText("");
  };
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <PinIcon className="size-3.5" aria-hidden />
        <T>À retenir</T>
        {active.length > 0 ? <span className="text-muted-foreground">{active.length}</span> : null}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              <T>À retenir</T>
            </DialogTitle>
            <DialogDescription>
              <T>Les trois IA respectent ces points à chaque demande, sans que tu les répètes.</T>
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            {active.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                <T>Rien pour l'instant. Exemple : « Mes clients sont des artisans ».</T>
              </p>
            ) : (
              <ul className="flex flex-col gap-2">
                {active.map((item) => (
                  <li
                    key={`${item.project ?? ""}|${item.text}`}
                    className="flex items-start gap-2 rounded-lg border p-2 text-sm"
                  >
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {item.text}
                      <span className="block text-xs text-muted-foreground">
                        {item.project === null ? gt("Partout") : gt("Ce projet seulement")}
                      </span>
                    </span>
                    <button
                      type="button"
                      aria-label={gt("Oublier : {text}", { text: item.text })}
                      className="rounded p-1 text-muted-foreground hover:text-foreground"
                      onClick={() => remove(item)}
                    >
                      <XIcon className="size-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-4 flex gap-2">
              <Input
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") save();
                }}
                maxLength={400}
                placeholder={gt("Ce que les IA doivent toujours savoir…")}
              />
              <Button onClick={save} disabled={text.trim() === ""}>
                <PlusIcon aria-hidden />
                <T>Ajouter</T>
              </Button>
            </div>
            {props.project === null ? null : (
              <label className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={everywhere}
                  onChange={(event) => setEverywhere(event.target.checked)}
                />
                {gt("Valable partout, pas seulement dans {project}", {
                  project: props.projectTitle ?? "",
                })}
              </label>
            )}
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

/** What Claude proposes to keep in mind; nothing is kept until the person says so. */
export function RememberProposal(props: {
  readonly text: string;
  readonly project: string | null;
}) {
  const { items, add } = useConseilContext();
  const kept = items.some(
    (item) =>
      item.text === props.text.trim() && (item.project === null || item.project === props.project),
  );
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border p-3 text-xs">
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        📌 <T>À retenir pour la suite ?</T> « {props.text} »
      </span>
      {kept ? (
        <span className="text-muted-foreground">
          <T>Retenu</T>
        </span>
      ) : (
        <Button
          size="xs"
          variant="outline"
          onClick={() => add({ text: props.text, project: props.project })}
        >
          <T>Retenir</T>
        </Button>
      )}
    </div>
  );
}
