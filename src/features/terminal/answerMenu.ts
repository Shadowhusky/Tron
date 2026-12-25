import { pressKeys } from "../../services/keys";
import { readScreenBuffer } from "../../services/terminalBuffer";
import { choicesIn, type Choices } from "./choices";

const ROWS = 40;
const LOOK_MS = 30;
/** So long the mark may take to move, over a slow connection too. */
const MOVES_MS = 1_200;
const TRIES = 4;
const [UP, DOWN] = ["\x1b[A", "\x1b[B"];

export const readChoices = (sessionId: string) => choicesIn(readScreenBuffer(sessionId, ROWS) ?? "");

/** The same question with the same answers, wherever its mark is. */
export const isSame = (a: Choices | null, b: Choices | null) => JSON.stringify({ ...a, marked: 0 }) === JSON.stringify({ ...b, marked: 0 });

/**
 * Takes an answer as a careful person does: moves the mark, sees that it is there, and only then presses Return. The keys
 * of the numbers are shorter, but what they do depends on the version of the agent, up to taking the marked answer
 * instead. False when the mark does not get there, or the question has gone.
 */
export async function answerMenu(sessionId: string, asked: Choices, wanted: number): Promise<boolean> {
  for (let tries = 0; tries < TRIES; tries++) {
    let now = readChoices(sessionId);
    if (!now || !isSame(now, asked)) return false;
    const away = wanted - now.marked;
    if (!away) {
      pressKeys(sessionId, "\r");
      return true;
    }
    for (let n = Math.abs(away); n > 0; n--) pressKeys(sessionId, away > 0 ? DOWN : UP);
    for (const until = Date.now() + MOVES_MS; now?.marked !== wanted && Date.now() < until; now = readChoices(sessionId)) await new Promise((resolve) => setTimeout(resolve, LOOK_MS));
  }
  return false;
}
