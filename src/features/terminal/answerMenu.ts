import { pressKeys } from "../../services/keys";
import { readLastLines } from "../../services/terminalBuffer";
import { choicesIn, type Choices } from "./choices";

const ROWS = 40;
const LOOK_MS = 30;
/** So long the mark may take to move, over a slow connection too. */
const MOVES_MS = 1_200;
const TRIES = 4;
const [UP, DOWN] = ["\x1b[A", "\x1b[B"];

export function readChoices(sessionId: string) {
  const rows = readLastLines(sessionId, ROWS);
  return rows && choicesIn(rows.text, rows.above);
}

/** The same question with the same answers, wherever its mark is. */
export const isSame = (a: Choices | null, b: Choices | null) => JSON.stringify({ ...a, marked: 0 }) === JSON.stringify({ ...b, marked: 0 });

/**
 * Takes an answer as a careful person does: moves the mark, sees that it is there, and only then presses Return. The keys
 * of the numbers are shorter, but what they do depends on the version of the agent, up to taking the marked answer
 * instead. False when the mark does not get there, or the question has gone.
 */
export async function answerMenu(sessionId: string, asked: Choices, wanted: number): Promise<boolean> {
  /** The question with its mark. At every key an agent draws it again, row by row, so for a moment only a part of it is there. */
  const seen = async (isRight: (marked: number) => boolean) => {
    for (const until = Date.now() + MOVES_MS; ; await new Promise((resolve) => setTimeout(resolve, LOOK_MS))) {
      const now = readChoices(sessionId);
      if (now && isSame(now, asked) && isRight(now.marked)) return now.marked;
      if (Date.now() > until) return null;
    }
  };
  for (let tries = 0; tries < TRIES; tries++) {
    const marked = await seen(() => true);
    if (marked === null) return false;
    if (marked === wanted) {
      pressKeys(sessionId, "\r");
      return true;
    }
    for (let n = Math.abs(wanted - marked); n > 0; n--) pressKeys(sessionId, wanted > marked ? DOWN : UP);
    await seen((now) => now === wanted);
  }
  return false;
}
