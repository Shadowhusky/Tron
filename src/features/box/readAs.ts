import {
  isCommand,
  isDefinitelyNaturalLanguage,
  isKnownExecutable,
  isLikelyImperative,
  isScannedCommand,
  programExists,
} from "../../utils/commandClassifier";

export const firstWord = (text: string) => text.trim().split(/\s+/, 1)[0];

/** Whether a text is a command or a request. Null until somebody looks for the program. */
export function readAs(text: string): "run" | "agent" | null {
  const value = text.trim();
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
