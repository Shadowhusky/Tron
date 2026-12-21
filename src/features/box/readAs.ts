import {
  isCommand,
  isDefinitelyNaturalLanguage,
  isKnownExecutable,
  isLikelyImperative,
  isScannedCommand,
} from "../../utils/commandClassifier";

const programs = new Map<string, boolean>();

/** Keeps the answer to whether a program exists. */
export const rememberProgram = (name: string, exists: boolean) => void programs.set(name, exists);

/** Something may have been installed. */
export const forgetPrograms = () => programs.clear();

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
  if (isScannedCommand(program) || programs.get(program)) return isLikelyImperative(value) ? "agent" : "run";
  return programs.has(program) ? "agent" : null;
}
