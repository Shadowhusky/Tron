import type { QueueItem } from "../features/box/Queue";
import type { Row } from "../features/changes/requests";
import type { AgentStep, AIConfig, ApprovalKind } from "../types";
import type { Abilities } from "../services/ai";

/** The conversation of a session as the app has it. Other devices that show the session mirror it. */
export interface Conversation {
  thread: AgentStep[];
  running: boolean;
  thinking: boolean;
  /** What the agent wants a yes for. */
  pending: { command: string; kind?: ApprovalKind; place?: string } | null;
  /** The agent has asked something, and the next message is the answer. */
  replying: boolean;
  /** Commands run without a question. */
  always: boolean;
  /** Somebody wants the model to think. */
  thinks: boolean;
  queue: QueueItem[];
  paused: boolean;
  model: Pick<AIConfig, "provider" | "model">;
  /** Null until somebody has said so. */
  abilities: Abilities | null;
  /** What its requests did to files, by their ids. */
  made: Record<string, Row>;
  /** It is on the screen of the computer, and not only the terminal. */
  open: boolean;
}

/** What is new in it, numbered. `at`: the steps before that one stay. `more`: the last of them has grown by this. */
export interface Change {
  v: number;
  at?: number;
  steps?: AgentStep[];
  more?: string;
  rest?: Partial<Omit<Conversation, "thread">>;
}

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Steps are never changed in place, so those that are still the same object need not be looked at. */
function stepsSince(was: AgentStep[], now: AgentStep[]): Pick<Change, "at" | "steps" | "more"> {
  if (was === now) return {};
  let at = 0;
  while (at < was.length && at < now.length && was[at] === now[at]) at++;
  if (at === was.length && at === now.length) return {};
  const [before, after] = [was[at], now[at]];
  const hasGrown = at === was.length - 1 && at === now.length - 1 && after.step === before.step && after.output.startsWith(before.output) && same(before.payload, after.payload);
  return hasGrown ? { more: after.output.slice(before.output.length) } : { at, steps: now.slice(at) };
}

/** Null when nothing has changed. */
export function changeSince(was: Conversation, now: Conversation, v: number): Change | null {
  const { thread, ...rest } = now;
  const steps = stepsSince(was.thread, thread);
  const changed = Object.entries(rest).filter(([key, value]) => !same(was[key as keyof Conversation], value));
  if (!Object.keys(steps).length && !changed.length) return null;
  return { v, ...steps, ...(changed.length && { rest: Object.fromEntries(changed) }) };
}

export function withChange({ thread, ...was }: Conversation, { at, steps, more, rest }: Change): Conversation {
  const last = thread.at(-1);
  const grown = more !== undefined && last ? [...thread.slice(0, -1), { ...last, output: last.output + more }] : thread;
  return { ...was, ...rest, thread: steps ? [...thread.slice(0, at), ...steps] : grown };
}
