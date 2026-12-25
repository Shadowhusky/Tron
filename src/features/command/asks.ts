import { useSyncExternalStore } from "react";
import type { CommandAsk, CommandGone } from "../../../shared/tronCommand.cjs";
import { IPC } from "../../constants/ipc";
import { runningCommand } from "../../services/blocks";
import type { Approval } from "../box/approval";
import type { Answer } from "../box/Decision";
import { programIn } from "../terminal/waiting";
import { describeAsk } from "./describe";

/**
 * What an agent in a terminal wants from Tron with the `tron` command, see shared/tronCommand.cjs. Each question stands in
 * the box of its session, one after the other, on every device that shows it, and the first answer counts.
 */
interface Question {
  n: number;
  approval: Approval;
}

const waiting = new Map<string, Question[]>();
const watchers = new Set<() => void>();
const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};
function put(sessionId: string, questions: Question[]) {
  if (questions.length) waiting.set(sessionId, questions);
  else if (!waiting.delete(sessionId)) return;
  watchers.forEach((tell) => tell());
}
const say = (id: string, n: number, answer: Answer) => window.electron?.ipcRenderer?.send(IPC.COMMAND_ANSWER, { id, n, answer });

/** Whoever has typed the command is not named: that is the reader. */
function whoAsks({ id, byAgent }: CommandAsk) {
  const running = runningCommand(id) ?? "";
  return byAgent ? "the agent" : programIn(running) ?? (/^\s*tron\b/.test(running) ? "" : "a program");
}

/** Nobody is asked again where they have said "Always allow here", unless it can do harm. */
function questionFrom(ask: CommandAsk): Question[] {
  const approval = describeAsk(ask, whoAsks(ask));
  if (!ask.isTrusted || !approval.lasting) return [{ n: ask.n, approval }];
  say(ask.id, ask.n, "allow");
  return [];
}

export function hearAsk(ask: CommandAsk) {
  const known = waiting.get(ask.id) ?? [];
  if (!known.some(({ n }) => n === ask.n)) put(ask.id, [...known, ...questionFrom(ask)]);
}

/** Those that are open now. What was asked before and is not among them has its answer. */
export function setAsks(sessionId: string, asks: CommandAsk[] = []) {
  const known = waiting.get(sessionId) ?? [];
  put(sessionId, asks.flatMap((ask) => known.find(({ n }) => n === ask.n) ?? questionFrom(ask)));
}

/** It has its answer, or nobody waits for one any more. */
export function dropAsk({ id, n }: CommandGone) {
  const known = waiting.get(id) ?? [];
  if (known.some((question) => question.n === n)) put(id, known.filter((question) => question.n !== n));
}

export function answerAsk(sessionId: string, answer: Answer) {
  const [first] = waiting.get(sessionId) ?? [];
  if (!first) return;
  dropAsk({ id: sessionId, n: first.n });
  say(sessionId, first.n, answer);
}

export const isAsked = (sessionId: string) => waiting.has(sessionId);
export const askIn = (sessionId: string) => waiting.get(sessionId)?.[0].approval;
export const useAsk = (sessionId: string) => useSyncExternalStore(watch, () => waiting.get(sessionId)?.[0] ?? null);
