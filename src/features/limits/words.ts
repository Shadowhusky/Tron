import type { ReachedLimit } from "../../../shared/goesOn.cjs";

const DAY_MS = 24 * 60 * 60 * 1000;
const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/** Which day that is for somebody who reads it now. Empty for today. */
function dayOf(at: number, now: number) {
  const days = Math.round((midnight(at) - midnight(now)) / DAY_MS);
  if (days <= 0) return "";
  if (days === 1) return "tomorrow";
  return new Date(at).toLocaleDateString("en-GB", days < 7 ? { weekday: "long" } : { day: "numeric", month: "long" });
}
/** "at 15:00", "tomorrow at 09:00", "Sunday at 09:00" */
export const whenIs = (at: number, now = Date.now()) => `${dayOf(at, now)} at ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`.trim();

const nameOf = (kind: string) => (/^five_hour/.test(kind) ? "5-hour limit" : /^seven_day/.test(kind) ? "Weekly limit" : "Limit of the plan");

export interface Words {
  name: string;
  text: string;
  /** What a press does, and whether they go on then. */
  label: string;
  wants: boolean;
}
/** What is said about agents that have stopped at the same limit. `who` is one of them by its name, or how many. */
export function sayLimit({ kind, until, goesOn, failed }: ReachedLimit, who: string | number, now = Date.now()): Words {
  const name = nameOf(kind);
  const isOver = now >= until;
  const [agents, have] = typeof who === "number" ? [`${who} agents`, "have"] : [who, "has"];
  if (failed) return { name: `${name} over`, text: `${agents} did not go on.`, label: "Try again", wants: true };
  if (goesOn) return { name, text: isOver ? `${agents} will go on in a moment.` : `${agents} will go on ${whenIs(until, now)}.`, label: "Don’t", wants: false };
  if (isOver) return { name: `${name} over`, text: `${agents} can go on.`, label: "Go on", wants: true };
  return { name: `${name} reached`, text: `${agents} ${have} stopped until ${whenIs(until, now).replace(/^at /, "")}.`, label: "Go on then", wants: true };
}
