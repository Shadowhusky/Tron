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
  const [, command, about] = /COMMAND:\s*([\s\S]*?)(?:\s*TEXT:\s*([\s\S]*))?$/i.exec(text) ?? [];
  if (command?.trim()) return { command: command.trim(), about: about?.trim() ?? "" };
  const said = /TEXT:\s*([\s\S]*)$/i.exec(text)?.[1]?.trim();
  if (said) return { command: "", about: said };
  if (!text || MUSING.test(text) || text.split("\n").length > 3) return null;
  return { command: text, about: "" };
}
