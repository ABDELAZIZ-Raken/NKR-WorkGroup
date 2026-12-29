// NKR WorkGroup: the sidebar lists Conseil conversations by default; "classic" brings back
// T3 Code's single-agent threads. The choice is remembered on this device.
import * as Schema from "effect/Schema";

import { useLocalStorage } from "../../hooks/useLocalStorage";

const SIDEBAR_MODE_KEY = "nkr:sidebar:mode";
const SidebarMode = Schema.Literals(["conseil", "classic"]);
export type SidebarMode = typeof SidebarMode.Type;

export function useSidebarMode() {
  return useLocalStorage<SidebarMode, SidebarMode>(SIDEBAR_MODE_KEY, "conseil", SidebarMode);
}
