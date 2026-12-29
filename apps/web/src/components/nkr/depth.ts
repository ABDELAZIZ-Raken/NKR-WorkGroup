// NKR WorkGroup: how thorough a Conseil is, chosen under the message box or in the settings.
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

const DEPTH_KEY = "nkr:conseil:depth";
const DepthSchema = Schema.Literals(["fast", "normal", "deep"]);
export type Depth = typeof DepthSchema.Type;
export const DEPTHS: ReadonlyArray<{
  readonly value: Depth;
  readonly label: string;
  readonly hint: string;
}> = [
  { value: "fast", label: "Rapide", hint: "Claude seul : quelques secondes, le moins cher." },
  {
    value: "normal",
    label: "Normal",
    hint: "Claude répond seul aux questions simples, le Conseil s'occupe du reste.",
  },
  {
    value: "deep",
    label: "Approfondi",
    hint: "Toujours les 3 IA, Claude Opus partout, plus de tours de relecture : le plus fiable, le plus lent.",
  },
];

export const useDepth = () => useLocalStorage<Depth, Depth>(DEPTH_KEY, "normal", DepthSchema);
