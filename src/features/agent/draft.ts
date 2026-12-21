import type { Deed } from "./stepText";

/** Reads a string out of a tool call that is still being written. */
export function draftField(raw: string, key: string): { text: string; closed: boolean } | null {
  const start = new RegExp(`"${key}"\\s*:\\s*"`).exec(raw);
  if (!start) return null;
  const from = start.index + start[0].length;
  const body = /^[^"\\]*(?:\\[\s\S][^"\\]*)*/.exec(raw.slice(from))![0];
  const closed = raw[from + body.length] === '"';
  const whole = body.replace(/\\u[0-9a-f]{0,3}$/i, "").replace(/\r/g, "\\r").replace(/\n/g, "\\n").replace(/\t/g, "\\t");
  try {
    return { text: JSON.parse(`"${whole}"`), closed };
  } catch {
    return { text: whole.replace(/\\n/g, "\n").replace(/\\(["\\/])/g, "$1"), closed };
  }
}

export interface Draft {
  tool: string;
  deed: Deed | null;
  /** What is being written, to read along. */
  text: string;
  code: boolean;
}

const SUBJECTS: Record<string, [Deed["kind"], string]> = {
  execute_command: ["run", "command"],
  run_in_terminal: ["run", "command"],
  read_file: ["read", "path"],
  write_file: ["write", "path"],
  edit_file: ["edit", "path"],
  list_dir: ["list", "path"],
  search_dir: ["find", "query"],
  web_search: ["web", "query"],
  web_fetch: ["page", "url"],
};
const WRITING: Record<string, string> = {
  final_answer: "content",
  ask_question: "question",
  write_file: "content",
  edit_file: "replace",
  execute_command: "command",
  run_in_terminal: "command",
};
const SAYINGS: Record<string, string> = {
  final_answer: "Writing the answer",
  ask_question: "Writing a question",
  todo_write: "Planning",
  send_text: "Typing in the terminal",
};

/** What the agent is about to do, from the part of its tool call that has arrived. */
export function readDraft(raw: string): Draft | null {
  const tool = /"tool"\s*:\s*"([^"]+)"/.exec(raw)?.[1];
  if (!tool) return null;
  const text = WRITING[tool] ? (draftField(raw, WRITING[tool])?.text ?? "") : "";
  const draft = { tool, text, code: !SAYINGS[tool] };
  if (SAYINGS[tool]) return { ...draft, deed: { kind: "say", subject: SAYINGS[tool] } };
  if (tool === "read_terminal") return { ...draft, deed: { kind: "look", subject: "the terminal" } };
  if (!SUBJECTS[tool]) return { ...draft, deed: null };
  const [kind, key] = SUBJECTS[tool];
  const subject = draftField(raw, key);
  return { ...draft, deed: subject?.closed && subject.text ? { kind, subject: subject.text } : null };
}

/** The tool call as a payload, once enough of it has arrived to show a change. */
export function draftPayload(raw: string): Record<string, string> {
  const payload: Record<string, string> = {};
  for (const key of ["tool", "path", "command", "content", "search", "replace"]) {
    const field = draftField(raw, key);
    if (field?.closed) payload[key] = field.text;
  }
  return payload;
}
