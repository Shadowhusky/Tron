import { isDefinitelyNaturalLanguage } from "../../utils/commandClassifier";

const THINKING = /<(think|thinking|thought)>[\s\S]*?(?:<\/\1>|$)/gi;
/** Models that think out loud start like this instead of answering. */
const MUSING = /^(thinking|##|\*\*|\*\s|step\s+\d|let me|okay|here|i |the user|we |so |first|now|to |determine|goal:|>\s)/i;

export interface FoundCommand {
  command: string;
  /** One sentence about it. The only part when no command fits. */
  about: string;
}

/** Reads "COMMAND: … TEXT: …" out of an answer, whatever the model put around it. */
export function readFoundCommand(answer: string): FoundCommand | null {
  const text = answer.replace(THINKING, "").trim();
  const [, raw, about] = /COMMAND:\s*([\s\S]*?)(?:\s*TEXT:\s*([\s\S]*))?$/i.exec(text) ?? [];
  const command = raw?.replace(/^`+(?:(?:ba|z)?sh\n)?|`+$/g, "").trim();
  if (command) return { command, about: about?.trim() ?? "" };
  const said = /TEXT:\s*([\s\S]*)$/i.exec(text)?.[1]?.trim();
  if (said) return { command: "", about: said };
  if (!text || MUSING.test(text) || text.split("\n").length > 3) return null;
  return isDefinitelyNaturalLanguage(text) ? { command: "", about: text } : { command: text, about: "" };
}

const AS_ADMIN = /(?:^|[\s;&|(])(?:sudo|doas|su|pkexec|runas)\s/;

/** What a model made of a command that failed. It never gets more rights than the person gave it, and the same again is no help. */
export function readFixedCommand(answer: string, failed: string): FoundCommand | null {
  const found = readFoundCommand(answer);
  if (!found?.command) return found;
  const useless = found.command === failed.trim() || (AS_ADMIN.test(found.command) && !AS_ADMIN.test(failed));
  return useless ? { command: "", about: found.about } : found;
}
