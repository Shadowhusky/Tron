import type { Message } from "../claude";
import { forget, tokensKept } from "./kept";
import { isReminder } from "./reminder";

/** The newest messages, which the next step builds on. */
const RECENT = 8;
const START = 400;
const END = 200;
/** A picture, whatever its size. */
const PICTURE = 1500;

/** A guess on the safe side: letters of Chinese, Japanese and Korean and emoji are about a token each, others a third of one. */
export function tokensIn(content: Message["content"]): number {
  if (typeof content !== "string") return content.reduce((sum, block) => sum + (typeof block.text === "string" ? tokensIn(block.text) : PICTURE), 0);
  const wide = content.match(/[\u2E80-\uFFFF]/g)?.length ?? 0;
  return Math.ceil(wide + (content.length - wide) / 3.5);
}

const lengthOf = (history: Message[]) => history.reduce((sum, message) => sum + tokensIn(message.content) + tokensKept(message), 0);

const shortened = (text: string) =>
  `${text.slice(0, START)}\n[${(text.length - START - END).toLocaleString("en-US")} characters were taken out to make room. Read or run it again if you need them.]\n${text.slice(-END)}`;

const note = (gone: number) => `[${gone} messages about the first steps were taken out to make room. What those steps did still stands.]`;
const GONE = /^\[(\d+) messages about the first steps/;

/**
 * Makes room in a long run before the model's window (in tokens) is full: old results are shortened first, then the
 * oldest steps go, and then newer results are shortened as far as it takes. It happens rarely and then at once, because
 * every change to what was sent before costs what providers and local servers remember of it, and the thoughts of the
 * model with it. The system prompt, the request and the last step stay as they are.
 * `now` does it whatever the estimate is, because a server said that it was too long.
 */
export function makeRoom(history: Message[], window: number, now = false): boolean {
  const before = lengthOf(history);
  const most = Math.min(window * 0.7, now ? before * 0.8 : Infinity);
  if (before <= most) return false;
  forget(history);
  // What they say comes again with the next step.
  history.splice(0, history.length, ...history.filter((message) => !isReminder(message)));
  let used = lengthOf(history);
  const goal = Math.min(window * 0.4, used * 0.6);

  const shorten = (recent: number, until: number) => {
    for (let i = 2; i < history.length - recent && used > until; i++) {
      const message = history[i];
      if (message.role !== "user" || typeof message.content !== "string" || message.content.length < 2 * (START + END)) continue;
      const short = shortened(message.content);
      used -= tokensIn(message.content) - tokensIn(short);
      history[i] = { ...message, content: short };
    }
  };

  shorten(RECENT, goal);
  const earlier = Number(GONE.exec(String(history[2]?.content))?.[1] ?? 0);
  const first = earlier ? 3 : 2;
  let gone = 0;
  while (used > goal && first + gone < history.length - RECENT) used -= tokensIn(history[first + gone++].content);
  if (gone) history.splice(2, first - 2 + gone, { role: "user", content: note(earlier + gone) });
  shorten(RECENT / 2, most);
  shorten(2, most);
  return used < before;
}
