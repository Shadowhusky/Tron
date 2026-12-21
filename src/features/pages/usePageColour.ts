import { useMachines } from "../../contexts/MachineContext";
import { leaves } from "../../utils/machines";

/** A page has the colour of the machine it is filed under in the sidebar. */
export function usePageColour(sessionId: string) {
  const { groups } = useMachines();
  return groups.find((g) => g.tabs.some((t) => leaves(t.root).some((p) => p.sessionId === sessionId)))?.colour ?? "slate";
}
