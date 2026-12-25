import {
  isCommand,
  isDefinitelyNaturalLanguage,
  isKnownExecutable,
  isLikelyImperative,
  isScannedCommand,
  programExists,
} from "../../utils/commandClassifier";

const SIGN = /^\s*[$%❯]\s(?=\S)/;
const COMMENTS = /^(?:[ \t]*#(?:[ \t][^\n]*)?\n+)+(?=\S)/;

/**
 * The command in a text that was copied from instructions: without the sign of a prompt in front of each line, and
 * without the comments above it. Not every shell knows comments, and there a quote in one would never end.
 */
export function runnable(text: string): string {
  const plain = text.replace(/^\n+|\s+$/g, "").replace(COMMENTS, "");
  const lines = plain.split("\n");
  const goesOn = (i: number) => !!lines[i - 1]?.endsWith("\\");
  const isCopied = lines.every((line, i) => !line.trim() || goesOn(i) || SIGN.test(line));
  return isCopied ? lines.map((line, i) => (goesOn(i) ? line : line.replace(SIGN, ""))).join("\n") : plain;
}

/** `ls` also in `ls; date`. */
export const firstWord = (text: string) => /^[^\s;|&]+/.exec(text.trim())?.[0] ?? text.trim().split(/\s+/, 1)[0];

/** Whether a text is a command or a request. Null until somebody looks for the program. */
export function readAs(text: string): "run" | "agent" | null {
  const value = runnable(text).trim();
  if (isDefinitelyNaturalLanguage(value)) return "agent";
  if (isCommand(value)) return "run";
  const program = firstWord(value);
  if (isKnownExecutable(program)) return "agent";
  // Programs are lower case. A capital followed by more words starts a sentence.
  if (/^[A-Z]\S*\s/.test(value)) return "agent";
  const exists = isScannedCommand(program) || programExists(program);
  if (exists) return isLikelyImperative(value) ? "agent" : "run";
  return exists === undefined ? null : "agent";
}

/** While a program waits for an answer, only a question is meant for the agent. */
export const asksAboutIt = (text: string) =>
  /^\S+\s.*[?？]$|^(?:why|what|how|who|when|where|which|explain)\s\S|^(?:为什么|为何|怎么|如何|什么|是什么|解释)/i.test(text.trim());
