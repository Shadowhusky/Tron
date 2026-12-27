import { useSyncExternalStore } from "react";
import type changes from "../../../shared/changes.cjs";
import { useLayout } from "../../contexts/LayoutContext";
import { useSessionNames } from "../../contexts/MachineContext";
import { useDisplayCwd } from "../../hooks/useDisplayCwd";
import { runningProgram } from "../../services/running";
import { leaves, machineKey } from "../../utils/machines";
import { ask, ChangesError } from "./ask";
import { useSummary } from "./look";
import { sayFiles, sayLeft, sayNames } from "./madeText";
import { lookAgain } from "./requests";
import { newId } from "../../utils/id";

type Why = changes.LeftAlone["why"];

/** What a copy is doing, and what bringing changes back did. Until it is dismissed, what was brought can be taken back from here. */
export interface CopyNotice {
  id: string;
  sessionId: string;
  name: string;
  text: string;
  kind: "working" | "brought" | "blocked";
  /** Sessions whose numbers change with it. */
  around: string[];
}

let notices: CopyNotice[] = [];
const listeners = new Set<() => void>();
const show = (next: CopyNotice[]) => {
  notices = next;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useCopyNotices = () => useSyncExternalStore(subscribe, () => notices);
export const dropCopyNotice = (id: string) => show(notices.filter((notice) => notice.id !== id));
/** In the place of the notice with its id, so that what comes after a wait does not move. */
const put = (notice: CopyNotice) => show(notices.some((one) => one.id === notice.id) ? notices.map((one) => (one.id === notice.id ? notice : one)) : [...notices, notice]);

const toast = (message: string) => window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));

const SAID: Partial<Record<changes.Why, string>> = {
  missing: "Git is not installed where this session runs.",
  empty: "This repository has no commits yet, so there is nothing to copy.",
  partial: "This repository shows only some of its files, so it cannot be copied.",
};
export const sayCopyError = (error: unknown, otherwise: string) => (error instanceof ChangesError && SAID[error.why]) || otherwise;
const fail = (error: unknown, otherwise: string) => toast(sayCopyError(error, otherwise));

const IN_THE_WAY: Record<Why, [one: string, more: string]> = {
  changed: ["was changed in both places", "were changed in both places"],
  large: ["is too large to bring back", "are too large to bring back"],
  edited: ["changed while it was brought back", "changed while they were brought back"],
  shared: ["changed while it was brought back", "changed while they were brought back"],
  repository: ["is a repository of its own", "are repositories of their own"],
  unknown: ["could not be read", "could not be read"],
  failed: ["could not be written", "could not be written"],
};

/** One sentence for every reason why nothing could be brought back. */
export function sayInTheWay(names: { name: string; why?: Why }[]): string {
  const by = new Map<Why, string[]>();
  for (const { name, why = "failed" } of names) by.set(why, [...(by.get(why) ?? []), name]);
  return [...by].map(([why, list]) => `${sayNames(list)} ${IN_THE_WAY[why][list.length > 1 ? 1 : 0]}.`).join(" ");
}

/** What was brought into the folder of a session can be taken back from there. `name`: where it was made. */
export const tellBrought = ({ id, sessionId, name, files }: { id: string; sessionId: string; name: string; files: number }) =>
  put({ id, sessionId, name, text: `${sayFiles(files)} brought back`, kind: "brought", around: [sessionId] });

export async function undoBringing(id: string) {
  const notice = notices.find((one) => one.id === id);
  if (!notice) return;
  dropCopyNotice(id);
  try {
    const made = await ask(notice.sessionId, "undo", { id });
    toast([made.back && `${sayFiles(made.back)} taken back.`, sayLeft(made.left, "since")].filter(Boolean).join(" ") || "Nothing was taken back.");
  } catch {
    show([...notices, notice]);
    toast("The changes could not be taken back.");
  }
  notice.around.forEach(lookAgain);
}

/** A copy of a large repository takes a while to make, to bring back or to throw away. Gives what stops the notice from coming. */
function working(id: string, sessionId: string, name: string, text: string) {
  const timer = setTimeout(() => put({ id, sessionId, name, text, kind: "working", around: [] }), 1000);
  return () => clearTimeout(timer);
}

const inside = (cwd: string | undefined, folder: string) => !!cwd && (cwd === folder || cwd.startsWith(`${folder}/`) || cwd.startsWith(`${folder}\\`));

/** Copies made in this window, by their folder, known before that folder has been read. */
const made = new Map<string, string>();

/** "Copy of ~/projects/checkout" while a session is in a copy, with the folder it is in there. */
export function useCopyPlace(sessionId: string): string | null {
  const { sessions } = useLayout();
  const session = sessions.get(sessionId);
  const summary = useSummary(sessionId);
  const top = summary ? summary.top : [...made.keys()].find((folder) => inside(session?.cwd, folder));
  const origin = summary ? summary.copy?.origin : top && made.get(top);
  const below = origin && top && inside(session?.cwd, top) ? session!.cwd!.slice(top.length) : "";
  const shown = useDisplayCwd(origin && session ? { ...session, cwd: origin + below } : undefined);
  return origin ? `Copy of ${shown}` : null;
}

const making = new Set<string>();

/** Making a copy, going to one or to its original, bringing its changes back and throwing it away. */
export function useCopies(sessionId: string) {
  const { tabs, sessions, openFolder, revealSession, closePane } = useLayout();
  const name = useSessionNames().get(sessionId) ?? "Session";
  const machine = machineKey(sessions.get(sessionId));
  const summary = useSummary(sessionId);

  /** Sessions on screen in this folder, on the machine of this one. */
  const sessionsIn = (folder: string) => {
    const shown = new Set(tabs.flatMap((tab) => leaves(tab.root).map((leaf) => leaf.sessionId)));
    return [...sessions.values()].filter((other) => shown.has(other.id) && machineKey(other) === machine && inside(other.cwd, folder)).map((other) => other.id);
  };

  const goTo = async (folder: string, title?: string) => {
    const there = sessionsIn(folder)[0];
    if (there) return revealSession(there);
    await openFolder(sessionId, folder, title).catch(() => toast("Tron could not open a session there."));
  };

  const make = async () => {
    if (making.has(sessionId)) return;
    making.add(sessionId);
    const id = newId();
    const stop = working(id, sessionId, name, "Making a copy…");
    try {
      const copy = await ask(sessionId, "makeCopy", { name: `${name} copy` }).finally(stop);
      if (summary) made.set(copy.path, summary.top);
      await goTo(copy.path, copy.name);
      const left = [
        !!summary?.files && "Changes not yet committed stayed in the original.",
        copy.missing.length > 0 && `${sayNames(copy.missing)} ${copy.missing.length > 1 ? "were" : "was"} too large to take along.`,
      ].filter(Boolean);
      if (left.length) toast(left.join(" "));
    } catch (error) {
      fail(error, "The copy could not be made.");
    } finally {
      dropCopyNotice(id);
      making.delete(sessionId);
    }
  };

  const bringBack = async (origin: string) => {
    const id = newId();
    const around = [sessionId, ...sessionsIn(origin)];
    const stop = working(id, sessionId, name, "Bringing the changes back…");
    try {
      const { state, names } = await ask(sessionId, "bringBack", { id }).finally(stop);
      if (state === "nothing") {
        dropCopyNotice(id);
        return toast("There is nothing new to bring back.");
      }
      const said = state === "done" ? { kind: "brought" as const, text: `${sayFiles(names.length)} brought back` } : { kind: "blocked" as const, text: `Nothing was brought back. ${sayInTheWay(names)}` };
      show(notices.filter((one) => one.id === id || one.sessionId !== sessionId || one.kind !== "blocked"));
      put({ id, sessionId, name, around, ...said });
    } catch (error) {
      dropCopyNotice(id);
      fail(error, "The changes could not be brought back.");
    } finally {
      around.forEach(lookAgain);
    }
  };

  /** In words, what would be lost with the copy. Nothing when nothing would. */
  const loss = async (top: string) => {
    const [{ files, commits }, running] = await Promise.all([ask(sessionId, "onlyThere"), Promise.all(sessionsIn(top).map(runningProgram))]);
    const programs = running.filter((program) => program !== null);
    return [
      files.length > 0 && `${sayNames(files)} ${files.length > 1 ? "are" : "is"} only in this copy.`,
      commits > 0 && `${commits === 1 ? "One commit is" : `${commits} commits are`} only on its branch.`,
      programs.length > 0 && `${programs.length > 1 ? `${programs[0]} and ${programs.length - 1} more are` : `${programs[0]} is`} still running there.`,
    ].filter(Boolean).join(" ");
  };

  /** The sessions in the copy end first, since on Windows a folder cannot go while a shell stands in it. */
  const throwAway = async ({ top, origin }: { top: string; origin: string }) => {
    try {
      let route = sessionsIn(origin)[0];
      if (route) revealSession(route);
      else route = await openFolder(sessionId, origin);
      for (const id of new Set([sessionId, ...sessionsIn(top)])) await closePane(id, true);
      const id = newId();
      const stop = working(id, route, name, "Throwing the copy away…");
      await ask(route, "throwAway", { path: top }).finally(() => {
        stop();
        dropCopyNotice(id);
      });
      made.delete(top);
      // What was brought from it can still be taken back, through a session that is still there.
      show(notices.flatMap((one) => (one.sessionId !== sessionId ? [one] : one.kind === "brought" ? [{ ...one, sessionId: route }] : [])));
      toast(`${name} was thrown away.`);
    } catch (error) {
      fail(error, "The copy could not be thrown away.");
    }
  };

  return { goTo, make, bringBack, loss, throwAway };
}
