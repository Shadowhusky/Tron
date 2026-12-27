/** A question of Claude Code or Codex with numbered answers, as it stands at the bottom of their screen. */
export interface Choices {
  question: string;
  /** What it is about, as far as that is clear: the command, or the reason. */
  about: string;
  /** `more` goes on with the text in the rows below it, or explains it. */
  answers: { number: string; text: string; more: string }[];
  /** Which of them has the mark now, and is taken with Return. */
  marked: number;
}

/** In a narrow terminal a question takes many rows. */
const ROWS = 40;
/** What may stand below the last answer: how to use the keys. */
const FOOTER_ROWS = 4;
const QUESTION_ROWS = 14;
const MOST_LETTERS = 240;

const ANSWER = /^(\s*(?:([❯►›>])\s*)?)(\d)\.\s+(\S.*)$/;
/** Several can be ticked, which takes more than one press. */
const BOXES = /^(?:\[[ x✓✔]\]|[☐☑☒])/i;
/** `(y)`, `(esc)` and the like name keys that nobody presses here. */
const KEY_HINT = /\s*\((?:[a-z]|esc|enter|shift\+tab)\)$/i;
const FRAME = /^\s*[│┃|]|[│┃|]\s*$/g;
const RULE = /^\s*(?:[─━═╌]{3,}|[╭╰┌└][─━])/;

const without = (text: string) => text.replace(KEY_HINT, "");

/**
 * Null when there is none, or when it is not clear. The menu that waits for keys has one mark, and a list in a text has
 * none. So many of the rows are `gone` from the screen: on Windows a question still stands up there after its answer.
 */
export function choicesIn(screen: string, gone = 0): Choices | null {
  const rows = screen.split(/\r?\n/).map((row) => row.replace(FRAME, " ").trimEnd());
  while (rows.length && !rows.at(-1)) rows.pop();
  const left = rows.splice(0, rows.length - ROWS).length;
  const numbered = rows.flatMap((row, at) => {
    const [, before, mark, number, text] = ANSWER.exec(row) ?? [];
    return text ? [{ at, indent: before.length, mark, number, text }] : [];
  });
  const menu = numbered.slice(numbered.map(({ number }) => number).lastIndexOf("1"));
  const isOne = menu.length > 1 && menu.every(({ number, text }, i) => number === String(i + 1) && !BOXES.test(text)) && menu.filter(({ mark }) => mark).length === 1;
  if (!isOne || menu.find(({ mark }) => mark)!.at < gone - left) return null;

  let others = 0;
  const answers = menu.map(({ at, indent, number, text }, i) => {
    const below = rows.slice(at + 1, menu[i + 1]?.at);
    const end = below.findIndex((row) => row.search(/\S/) <= indent);
    others += (end < 0 ? [] : below.slice(end)).filter((row) => row && !RULE.test(row)).length;
    return { number, text: without(text), more: without(below.slice(0, end < 0 ? undefined : end).map((row) => row.trim()).join(" ")) };
  });
  if (others > FOOTER_ROWS) return null;

  const above = rows.slice(Math.max(0, menu[0].at - QUESTION_ROWS), menu[0].at);
  const line = above.map((row) => RULE.test(row)).lastIndexOf(true);
  const parts = above.slice(line + 1).map((row) => row.trim()).join("\n").split(/\n{2,}/).map((part) => part.trim().replaceAll("\n", " ")).filter(Boolean);
  const question = parts.filter((part) => part.endsWith("?")).at(-1) ?? parts.at(-1);
  if (!question || question.length > MOST_LETTERS) return null;
  // Without a line above it, nobody knows where the question begins. Copies of it can stand further up, from before it was drawn again.
  const at = parts.lastIndexOf(question);
  const about = [...(line < 0 ? [] : parts.slice(0, at)), ...parts.slice(at + 1)].join(": ");
  return { question, about: about.length > MOST_LETTERS ? `${about.slice(0, MOST_LETTERS)}…` : about, answers, marked: menu.findIndex(({ mark }) => mark) };
}
