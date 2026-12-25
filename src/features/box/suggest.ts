import { fuzzyFilter } from "../../utils/fuzzy";

export interface Suggestion {
  /** The whole line the box would hold. */
  line: string;
  from?: "program" | "shell";
  /** Said at the end of the row. */
  note?: string;
  /** One that an agent in the terminal knows by its name, see agentWords.ts. The row shows that, and what can follow it. */
  kind?: "command" | "file";
  shown?: string;
  hint?: string;
  /** Where somebody goes on in the line. */
  caret?: number;
}

const MOST_OF_EACH = 5;
const MOST = 15;
const MOST_FOUND = 50;

const COMMANDS: Suggestion[] = [
  { line: "/clear", note: "Clear the terminal and start a new conversation" },
  { line: "/log", note: "Save this session to a file" },
];

const startsLike = (line: string, text: string) => line.length > text.length && line.toLowerCase().startsWith(text.toLowerCase());

/** Puts what the shell completed back into the line it belongs to. */
export function completeLine(text: string, completion: string): string {
  if (completion.includes(" ") && startsLike(completion, text.trim())) return completion;
  const at = text.search(/\S*$/);
  const word = text.slice(at);
  const folder = /[\\/]/.test(completion) ? "" : word.slice(0, Math.max(word.lastIndexOf("/"), word.lastIndexOf("\\")) + 1);
  return text.slice(0, at) + folder + completion;
}

function unique(items: Suggestion[]): Suggestion[] {
  const seen = new Set<string>();
  return items.filter(({ line }) => {
    const key = line.toLowerCase();
    return !seen.has(key) && seen.add(key);
  });
}

const asSuggestions = (lines: string[], from?: Suggestion["from"]) => lines.map((line) => ({ line, from }));

/** What has been typed before that starts like this, newest first. */
export function fromHistory(text: string, history: string[], shell: string[]): Suggestion[] {
  if (!text.trim()) return [];
  if (text.startsWith("/") && COMMANDS.some((c) => c.line.startsWith(text))) return COMMANDS.filter((c) => c.line.startsWith(text));
  const find = (lines: Iterable<string>) => {
    const found: string[] = [];
    for (const line of lines) {
      if (startsLike(line, text) && !line.includes("\n") && !found.includes(line)) found.push(line);
      if (found.length === MOST_OF_EACH) break;
    }
    return found;
  };
  return unique(asSuggestions([...find([...history].reverse()), ...find(shell)]));
}

export const withCompletions = (text: string, earlier: Suggestion[], completions: string[], from: Suggestion["from"]) =>
  unique([...earlier, ...asSuggestions(completions.map((c) => completeLine(text, c)), from)])
    .filter((s) => startsLike(s.line, text))
    .slice(0, MOST);

/** The ones that still fit while the next answer is on its way. Every line begins with nothing, so an empty box has none. */
export const stillFitting = (text: string, items: Suggestion[]) => (text.trim() ? items.filter((s) => startsLike(s.line, text)) : []);

export function searchHistory(query: string, history: string[], shell: string[]): Suggestion[] {
  const all = unique(asSuggestions([...[...history].reverse(), ...shell]));
  return fuzzyFilter(query, all, (s) => s.line).slice(0, MOST_FOUND);
}
