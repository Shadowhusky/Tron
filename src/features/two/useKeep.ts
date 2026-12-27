import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import { newId } from "../../utils/id";
import { ask } from "../changes/ask";
import { sayCopyError, sayInTheWay, tellBrought } from "../changes/copies";
import { lookAgain } from "../changes/requests";
import type { Done } from "./tries";
import { forgetAlong } from "./useLetTwoTry";

export const sayTheyStay = (copies: number) => toast(`${copies > 1 ? "Both copies stay" : "The copy stays"} for a week, in the menu of the branch.`);
const toast = (message: string) => window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));

export const NEITHER = -1;

/** Brings what one of two did into this folder, and ends both. A wrong press costs nothing, see `useTriesGoOn`: their copies stay for a while, and are found in the menu of the branch. */
export function useKeep(sessionId: string) {
  const { closePane } = useLayout();
  /** Gives back what was in the way. Then nothing has changed. */
  return useHandler(async ({ id: tried, sides }: Done, at: number): Promise<string | null> => {
    const end = async () => {
      for (const side of sides) await closePane(side.sessionId, true);
      forgetAlong(tried);
    };
    if (at === NEITHER) {
      await end();
      sayTheyStay(sides.length);
      return null;
    }
    const { name, sessionId: from } = sides[at];
    const id = newId();
    try {
      const { state, names } = await ask(from, "bringBack", { id });
      if (state === "blocked") return `Nothing was brought here. ${sayInTheWay(names)}`;
      await end();
      lookAgain(sessionId);
      if (state === "done") tellBrought({ id, sessionId, name, files: names.length });
      if (state === "done") sayTheyStay(sides.length);
      else toast(`${name} has changed nothing, so nothing is new here.`);
      return null;
    } catch (error) {
      return sayCopyError(error, "The changes could not be brought here.");
    }
  });
}
