import { asksForYes, detectAgentBrand, spinnerIn } from "../../utils/externalAgentStatus";
import { choicesIn } from "./choices";
import { agentIn } from "./waiting";

/** What can be seen of a terminal whose program says nothing about itself. */
export interface Sight {
  /** What its shell runs. Null at the prompt, undefined when it does not tell. */
  command: string | null | undefined;
  /** What its title tells, and when that was heard. See `readTitleActivity`. */
  title: { does: "working" | "idle" | null; at: number };
  /** The last rows with text, and how many of them have left the screen. */
  rows: string;
  above?: number;
  now: number;
}

export interface Guess {
  /** An agent runs there. */
  agent: boolean;
  works: boolean;
  /** Somebody has to say yes to something, or to choose. */
  asks: boolean;
  /** For so long it works, if it says so. */
  seconds?: number;
  /** What moves while it works, and when it did last. */
  line?: string;
  movedAt: number;
}

export const NOTHING: Guess = { agent: false, works: false, asks: false, movedAt: 0 };

/** An agent that works counts the seconds on the screen and in its title. One that stands still has ended, or its connection has. */
export const SIGN_OF_LIFE_MS = 10_000;

/** `was` is the last guess about the same command. Without one nobody knows yet whether what is on the screen moves. */
export function guessAgent({ command, title, rows, above = 0, now }: Sight, was?: Guess): Guess {
  // A shell at its prompt runs nothing, whatever still stands on the screen.
  if (command === null) return NOTHING;
  const known = command !== undefined && (was?.agent || !!agentIn(command));
  const agent = known || title.does !== null || !!detectAgentBrand(rows);
  const { line, seconds } = (agent && spinnerIn(rows)) || {};
  const movedAt = was && line && line !== was.line ? now : (was?.movedAt ?? 0);
  const lives = now - Math.max(movedAt, title.at) < SIGN_OF_LIFE_MS;
  const menu = agent && !!choicesIn(rows, above);
  // Its title goes on when something else still runs. Below a question that has its answer there is a line that moves.
  const works = lives && !(menu && !line) && (title.does ? title.does === "working" : !!line);
  return { agent, works, asks: !works && (menu || asksForYes(rows.split("\n").slice(above).join("\n"), agent)), line, movedAt, ...(works && { seconds }) };
}
