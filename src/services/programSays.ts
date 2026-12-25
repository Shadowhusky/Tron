import { useSyncExternalStore } from "react";
import type { Awaited } from "../../shared/comebacks.cjs";
import { createStatusRecords, parseStatus, summarize, type ProgramStatus, type StatusReport } from "../features/terminal/programStatus";
import { agentNameFromTitle, isAgentTitle, titleActivity } from "../utils/agentStatusDisplay";
import { goOnWith, runningCommand, subscribeBlocks } from "./blocks";

/**
 * What the programs in front of the terminals say about themselves, with reports (OSC 7501) and with their titles. It
 * holds until they say something else or the prompt is back. They say everything once, so a page that comes later gets
 * it from the computer that runs them, at the end of the history (shared/programSays.cjs).
 */
interface Said {
  records: ReturnType<typeof createStatusRecords>;
  status: ProgramStatus | null;
  title: string | null;
  /** When this page heard it. */
  titleAt: number;
  /** Its titles have shown whether it works. */
  signs: boolean;
}
const said = new Map<string, Said>();
const of = (sessionId: string) => {
  const known = said.get(sessionId) ?? { records: createStatusRecords(), status: null, title: null, titleAt: 0, signs: false };
  said.set(sessionId, known);
  return known;
};

/** Programs that are to come back after a restart, see shared/comebacks.cjs, and since when the one that did is there. */
type Coming = Awaited & { block?: string };
const awaited = new Map<string, Coming>();

let named = 0;
const watchers = new Set<() => void>();
const nameOf = (sessionId: string) => agentNameFromTitle(said.get(sessionId)?.title ?? "") ?? awaited.get(sessionId)?.name;
/** Tells when a session gets another name by what is done. Titles change more often than that, since a spinner turns in them. */
function naming(sessionId: string, does: () => void) {
  const before = nameOf(sessionId);
  does();
  if (nameOf(sessionId) !== before) tellAll();
}
function tellAll() {
  named++;
  watchers.forEach((tell) => tell());
}
const watch = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};
/** Renders again when an agent has given its session another name. */
export const useAgentNames = () => useSyncExternalStore(watch, () => named);

export function hearReport(sessionId: string, report: StatusReport) {
  const it = of(sessionId);
  it.records.report(report);
  it.status = summarize(it.records.list());
}

/** Shells set titles as well. Only those of an agent count, and what the same program says after them. */
export function hearTitle(sessionId: string, title: string, inAlternateBuffer: boolean) {
  const it = of(sessionId);
  const goesOn = () => it.signs && (runningCommand(sessionId) !== null || agentNameFromTitle(title) === agentNameFromTitle(it.title ?? ""));
  const isOfAgent = !!title.trim() && (isAgentTitle(title, inAlternateBuffer) || !!it.status || goesOn());
  naming(sessionId, () => {
    if (isOfAgent) Object.assign(it, { title, titleAt: Date.now(), signs: it.signs || titleActivity(title) !== null });
    else Object.assign(it, { title: null, signs: false });
  });
}

/** The program has ended. */
export const forgetSaid = (sessionId: string) => naming(sessionId, () => said.delete(sessionId));

const NOTE = /\x1b\]1337;TronSays;([^\x07]*)\x07$/; // eslint-disable-line no-control-regex

/** Takes what still holds from the end of a history. */
export function takeSaid(history: string): { history: string; note: string | null } {
  const note = NOTE.exec(history);
  return note ? { history: history.slice(0, note.index), note: note[1] } : { history, note: null };
}

const texts = (value: unknown) => (Array.isArray(value) ? value.filter((one): one is string => typeof one === "string") : []);

/** Puts what still holds in the place of what this page has heard. */
export function recallSaid(sessionId: string, note: string | null) {
  forgetSaid(sessionId);
  if (!note) return;
  try {
    const { command, titles, reports } = JSON.parse(decodeURIComponent(note));
    if (typeof command?.mark === "string") goOnWith(sessionId, command.mark, Number(command.ms) || 0);
    for (const report of texts(reports).map(parseStatus)) if (report && report !== "query") hearReport(sessionId, report);
    const [title = null, ...later] = texts(titles).reverse();
    naming(sessionId, () => Object.assign(of(sessionId), { title, signs: [title ?? "", ...later].some((one) => titleActivity(one)) }));
  } catch {
    // Written by another version, or by nobody.
  }
}

export function awaitProgram(sessionId: string, program: Coming | null | undefined) {
  if (program) awaited.set(sessionId, program);
  else if (!awaited.delete(sessionId)) return;
  tellAll();
}
/** Its line is on offer until something runs there. Its name stays until that ends. */
subscribeBlocks((sessionId, blocks) => {
  const it = awaited.get(sessionId);
  const last = blocks.at(-1);
  if (!it || !last) return;
  if (last.open && it.block !== last.id) awaitProgram(sessionId, { name: it.name, block: last.id });
  else if (!last.open && it.block) awaitProgram(sessionId, null);
});
/** It is to come back there, or has. */
export const isAwaited = (sessionId: string) => awaited.has(sessionId);
/** The line of a program that only comes back when somebody wants it to. */
export const readAwaitedLine = (sessionId: string) => awaited.get(sessionId)?.line ?? null;

export const readProgramStatus = (sessionId: string) => said.get(sessionId)?.status ?? null;
/** The title that an agent has given its terminal. */
export const readAgentTitle = (sessionId: string) => said.get(sessionId)?.title ?? null;
/** The name that an agent has given its session, also while it is still to come back there. */
export const readAgentName = (sessionId: string) => nameOf(sessionId) ?? null;

/** Whether it works, as far as its title tells. One that told before and now shows no sign has nothing to do. */
export function readTitleActivity(sessionId: string): { does: "working" | "idle" | null; at: number } {
  const it = said.get(sessionId);
  return { does: it?.title ? (titleActivity(it.title) ?? (it.signs ? "idle" : null)) : null, at: it?.titleAt ?? 0 };
}
