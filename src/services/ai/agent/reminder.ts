import type { AgentTodo } from "../../../types";
import type { Message } from "../claude";

// What the agent must not lose sight of: its plan, what has failed, and what it wanted to remember. It is said again
// further down, and what was said before stays. A conversation that only grows keeps the thoughts of the model alive and
// is read from the cache, at every provider and on servers at home.

const REMINDER = "[STATE_REMINDER]";
export const isReminder = ({ content }: Message) => typeof content === "string" && content.startsWith(REMINDER);

/** After so many steps the same is said again, because what stands far above has less weight. */
const AGAIN = 5;
/** A plan that nobody has touched for so many steps may be out of date. */
const STALE = 6;
const RECENT = 30;
const MOST_FAILURES = 5;

const MARKS = { completed: "✓", in_progress: "→", pending: "○" };
const FAILED = /<tool_use_error>([^:]+?)\s*(?:failed)?:\s*([^<]*)<\/tool_use_error>/i;
const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

/** What a call was about, from the model's message right before its result. */
function aboutCall(messages: Message[]): string {
  const call = messages.slice(-3).filter(({ role }) => role === "assistant").at(-1);
  try {
    const { command, path, url, query } = JSON.parse(String(call?.content));
    return oneLine(String(command ?? path ?? url ?? query ?? "")).slice(0, 80);
  } catch {
    return "";
  }
}

/** The last different ones, the newest at the end. */
function failuresIn(history: Message[]): string[] {
  const found = new Map<string, string>();
  for (let i = history.length - 1; i >= Math.max(0, history.length - RECENT) && found.size < MOST_FAILURES; i--) {
    const { role, content } = history[i];
    const [, tool, error] = (role === "user" && typeof content === "string" && FAILED.exec(content)) || [];
    if (!tool) continue;
    const call = `${oneLine(tool).slice(0, 30)} ${aboutCall(history.slice(0, i))}`.trim();
    if (!found.has(call)) found.set(call, `- ${call} → ${oneLine(error).slice(0, 160)}`);
  }
  return [...found.values()].reverse();
}

interface State {
  todos: AgentTodo[];
  memory: string[];
  /** Steps since the plan was written. */
  sincePlan: number;
}

/** What to say now, or null while the model has read all of it a moment ago. */
export function reminder(history: Message[], { todos, memory, sincePlan }: State): Message | null {
  const part = (title: string, lines: string[]) => (lines.length ? [title, ...lines, ""] : []);
  const state = [
    ...part("[PLAN]", todos.map(({ content, status }, i) => `${MARKS[status]} ${i + 1}. ${oneLine(content)}`)),
    ...part("[FAILED ATTEMPTS — do not retry these verbatim]", failuresIn(history)),
    ...part("[MEMORY]", memory.map((entry) => `- ${oneLine(entry)}`)),
  ];
  if (!state.length) return null;

  const last = history.map(isReminder).lastIndexOf(true);
  const known = new Set(String(history[last]?.content ?? "").split("\n"));
  const steps = history.slice(last + 1).filter(({ role }) => role === "assistant").length;
  if (last >= 0 && steps < AGAIN && state.every((line) => known.has(line))) return null;

  const open = todos.find(({ status }) => status === "in_progress") ?? todos.find(({ status }) => status === "pending");
  const advice =
    open && sincePlan >= STALE
      ? `(The plan still shows "${oneLine(open.content).slice(0, 80)}" as unfinished, ${sincePlan} steps ago. If you've finished it, mark it completed with todo_write when convenient — but don't spend a turn on a status update if you can do real work instead. This is just a reminder; ignore it if it doesn't apply.)`
      : "(Stay on the in-progress / pending plan item. If the same kind of action keeps failing, web_search the docs OR ask_question. Use remember() to add new constraints.)";
  return { role: "user", content: [REMINDER, ...state, advice].join("\n") };
}
