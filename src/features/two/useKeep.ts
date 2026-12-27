import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import { newId } from "../../utils/id";
import { ask } from "../changes/ask";
import { sayCopyError, sayInTheWay, tellBrought } from "../changes/copies";
import { lookAgain } from "../changes/requests";
import type { Done } from "./tries";
import { forgetAlong } from "./useLetTwoTry";

export const sayBothStay = () => toast("Both copies stay for a week, in the menu of the branch.");
const toast = (message: string) => window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));

/** Brings what one of two did into this folder, and ends both. */
export function useKeep(sessionId: string) {
  const { closePane } = useLayout();
  /** Gives back what was in the way. Then nothing has changed. */
  return useHandler(async ({ id: tried, sides }: Done, at: number): Promise<string | null> => {
    const { name, sessionId: from } = sides[at];
    const id = newId();
    try {
      const { state, names } = await ask(from, "bringBack", { id });
      if (state === "blocked") return `Nothing was brought here. ${sayInTheWay(names)}`;
      for (const side of sides) await closePane(side.sessionId, true);
      // A wrong press costs nothing: both copies stay for a while, and are found in the menu of the branch.
      for (const { attempt } of sides) await ask(sessionId, "letGo", { path: attempt.copy }).catch(() => {});
      forgetAlong(tried);
      lookAgain(sessionId);
      if (state === "done") tellBrought({ id, sessionId, name, files: names.length });
      if (state === "done") sayBothStay();
      else toast(`${name} has changed nothing, so nothing is new here.`);
      return null;
    } catch (error) {
      return sayCopyError(error, "The changes could not be brought here.");
    }
  });
}
