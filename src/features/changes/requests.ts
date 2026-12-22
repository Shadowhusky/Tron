import { useEffect, useSyncExternalStore } from "react";
import type changes from "../../../shared/changes.cjs";
import type { CliAgentEvent } from "../../services/ai/cliAgent/normalize";
import { ask, ChangesError } from "./ask";
import { sayNote } from "./madeText";

/** What a request did to the files, and a sentence about what it left alone. */
export interface Row extends changes.Made { note: string }

/** By the id of the request. Null when it changed nothing, or is too long ago. */
const rows = new Map<string, Row | null>();
const atWork = new Set<string>();
const listeners = new Set<() => void>();

const show = (id: string, made: changes.Made | null, turned?: "undo" | "redo") => {
  rows.set(id, made && { ...made, note: sayNote(made, turned) });
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Tells everything that shows numbers of this folder to look again. */
export const lookAgain = (sessionId: string) => window.dispatchEvent(new CustomEvent("tron:changes", { detail: { sessionId } }));

/** A step of an agent is over, and files may be different now. */
const tellStep = () => window.dispatchEvent(new Event("tron:agentStep"));

const AGAIN = [1000, 5000, 20_000, 60_000];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Asks for the line of a request, and once more when the connection was gone. */
async function load(sessionId: string, id: string, call: "end" | "request") {
  for (const wait of [...AGAIN, 0]) {
    try {
      show(id, await ask(sessionId, call, { id }));
      return;
    } catch (error) {
      if (error instanceof ChangesError || !wait) return;
      await pause(wait);
    }
  }
}

/** The line of a request that is over. */
export function useRow(sessionId: string, id: string | undefined): Row | null {
  const row = useSyncExternalStore(subscribe, () => (id && rows.get(id)) || null);
  useEffect(() => {
    if (id && !rows.has(id) && !atWork.has(id)) void load(sessionId, id, "request");
  }, [sessionId, id]);
  return row;
}

export async function turn(sessionId: string, id: string, way: "undo" | "redo") {
  show(id, await ask(sessionId, way, { id }), way);
  lookAgain(sessionId);
}

// Not every browser has randomUUID: a page that came over plain http does without.
export const newId = () =>
  crypto.randomUUID?.() ??
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16));

const pathsOf = (input: Record<string, unknown>) =>
  [input.file_path, input.notebook_path, ...(Array.isArray(input.paths) ? input.paths : [])].filter((path): path is string => typeof path === "string");

/** A stopped agent may need a moment to let go of what it was doing. */
const LETS_GO = 6000;
/** How long an agent that cannot be held waits for the first look. It needs longer than that before it acts. */
const GRACE = 250;
/** What it did this soon after the first look may already have been in it. */
const MARGIN = 100;

/**
 * Follows what one request does to the files of its folder, so that it can be taken back. Without a session
 * there is nothing to follow, like for an answer that uses no tools.
 */
export function followRequest(sessionId: string | null, signal: AbortSignal) {
  const id = sessionId ? newId() : undefined;
  if (!sessionId || !id) return { id, before: async () => {}, ready: async () => {}, after: () => {}, heard: () => {}, end: () => {} };

  atWork.add(id);
  let known = 0;
  let lost = false;
  const begun = ask(sessionId, "begin", { id }).then(
    (ok) => {
      if (ok) known = Date.now();
      return ok;
    },
    () => false,
  );
  const tell = async (call: "start" | "step", data: object = {}) => {
    if (await begun) await ask(sessionId, call, { id, ...data }).catch(() => {});
  };
  const paths = new Map<string, string[]>();
  let acted = false;
  let ended = false;
  const end = async () => {
    if (ended) return;
    ended = true;
    if (!(await begun)) show(id, null);
    else if (!lost) await load(sessionId, id, "end");
    else {
      await ask(sessionId, "forget", { id }).catch(() => {});
      show(id, null);
    }
    atWork.delete(id);
    lookAgain(sessionId);
  };
  signal.addEventListener("abort", () => setTimeout(end, LETS_GO), { once: true });

  const before = () => {
    acted = true;
    return tell("start");
  };
  return {
    id,
    /** Has to be over before anything can change. */
    before,
    /** For agents that cannot be held. When one acts before the folder is known, its request cannot be taken back. */
    ready: () => Promise.race([before(), pause(GRACE)]),
    /** A step is over, and may say which file it wrote. */
    after: (path?: unknown) => {
      if (!acted) return;
      acted = false;
      tellStep();
      void tell("step", { files: typeof path === "string" ? [path] : [] });
    },
    /** For agents that only tell what they did, and go on right away. */
    heard: (event: CliAgentEvent) => {
      if (event.type === "tool_start") {
        lost ||= !known || Date.now() - known < MARGIN;
        paths.set(event.id, pathsOf(event.input));
      }
      if (event.type === "tool_end") {
        tellStep();
        void tell("step", { files: paths.get(event.id), goesOn: true });
      }
    },
    end: () => void end(),
  };
}
