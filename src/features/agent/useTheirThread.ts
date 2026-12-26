import { useEffect, useRef, useState } from "react";
import type { Have, Holds } from "../../../shared/transcript.cjs";
import { IPC } from "../../constants/ipc";
import { useHandler } from "../../hooks/useHandler";
import { agentToRead } from "../../services/agentActivity";
import { askSaid } from "../../services/said";
import type { AgentStep, AttachedImage } from "../../types";
import { TAKES_MS, TheirThread } from "./theirThread";
import { countSections } from "./threadModel";

/** The conversation of an agent in the terminal, which it keeps itself. */
export interface Theirs {
  /** Who it is with. */
  agent: string;
  /** Which one: an agent can begin another. */
  key: string;
  steps: AgentStep[];
  /** Where it works, if that is known. */
  cwd?: string;
  /** When somebody has asked it something last, or began the conversation. */
  askedAt: number;
  /** So many requests have come in above the first ones, in so many pieces. */
  added: number;
  pieces: number;
  /** How full its context is, and how much of its plan is used, as far as it says so. */
  holds?: Holds;
  /** Something was said just now. */
  isFresh: boolean;
  /** Something is on its way there. */
  isSending: boolean;
  /** Brings what was said before. Missing at the beginning. */
  onEarlier?: () => Promise<void>;
  /** Somebody has sent this to it from here. */
  onTold: (text: string, images?: AttachedImage[]) => void;
}

/** What they print is in their file a moment later. One that works prints all the time. */
const SOON_MS = 350;
const EVERY_MS = 1_000;
/** Also when nothing was printed, for something may have been missed. */
const LOOK_MS = 4_000;
/** For a session that was just opened, and says only in a moment what runs there. */
const HURRY_MS = 120;
/** By then the terminal shows as well that it works. */
const FRESH_MS = 3_000;

const requests = (steps: AgentStep[]) => steps.filter(({ step }) => step === "separator");

/**
 * What an agent in the terminal and somebody have said, followed while the sheet is open. Undefined for the moment until
 * it is read for the first time, and null where there is nothing to read. Once the agent has ended its words stay until
 * the sheet is closed. `isHurried` before that, when nobody knows yet whether there is something to read.
 */
export function useTheirThread(sessionId: string, isOpen: boolean, isHurried: boolean): Theirs | null | undefined {
  const [shown, setShown] = useState<(Omit<Theirs, "onEarlier" | "onTold" | "isFresh"> & { isAll: boolean }) | null | undefined>(null);
  const [isFresh, setIsFresh] = useState(false);
  const [was, setWas] = useState(false);
  if (was !== isOpen) {
    setWas(isOpen);
    if (isOpen) setShown(agentToRead(sessionId) ? (shown ?? undefined) : null);
  }
  const read = useRef<{ agent: string; cwd?: string; have: Have; thread: TheirThread; added: number; pieces: number } | null>(null);
  const asking = useRef<Promise<void>>(Promise.resolve());
  const waits = useRef(false);
  const ages = useRef<ReturnType<typeof setTimeout>>(undefined);
  const late = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(late.current), []);
  const show = () => {
    const { agent, cwd, have, thread, added, pieces } = read.current!;
    const { steps, holds, isSending } = thread;
    setShown((was) => ({ agent, key: have.key, cwd, steps, added, pieces, holds, isSending, askedAt: requests(steps).at(-1)?.payload?.startedAt ?? (was?.key === have.key ? was.askedAt : Date.now()), isAll: !have.from }));
    clearTimeout(late.current);
    if (isSending) late.current = setTimeout(() => (thread.look(), read.current?.thread === thread && show()), TAKES_MS);
  };

  const ask = async (agent: string, earlier: boolean): Promise<void> => {
    const now = read.current;
    const answer = await askSaid(sessionId, now?.have, earlier).catch(() => null);
    if (!answer) return now ? undefined : setShown(null);
    const { said, isNew, cwd, ...have } = answer;
    if (!now || isNew) read.current = { agent, cwd, have, thread: new TheirThread(said, have.key), added: 0, pieces: 0 };
    else if (earlier) {
      const { thread } = now;
      const count = countSections(thread.steps, false);
      read.current = { ...now, have, added: now.added + countSections(thread.addEarlier(said), false) - count, pieces: now.pieces + 1 };
    } else {
      const isMore = have.to > now.have.to;
      Object.assign(now, { have, cwd });
      if (!said.length) return isMore ? ask(agent, false) : undefined;
      now.thread.add(said);
    }
    show();
    if (!now || isNew || earlier) return;
    setIsFresh(true);
    clearTimeout(ages.current);
    ages.current = setTimeout(setIsFresh, FRESH_MS, false);
    return ask(agent, false);
  };
  /** One question after the other, for each goes on where the last one ended. Where one waits already, it finds everything. */
  const next = useHandler((agent: string, earlier?: boolean) => {
    if (!earlier && waits.current) return asking.current;
    waits.current ||= !earlier;
    asking.current = asking.current.then(() => {
      if (!earlier) waits.current = false;
      return ask(agent, !!earlier);
    });
    return asking.current;
  });

  const onTold = useHandler((text: string, images?: AttachedImage[]) => void (read.current?.thread.sends(text, images) && show()));

  useEffect(() => {
    if (isOpen) read.current?.thread.forgetLate();
  }, [isOpen]);
  useEffect(() => {
    if (!isOpen) return;
    let soon: ReturnType<typeof setTimeout> | undefined;
    let lookedAt = 0;
    let isAsked = !isHurried;
    const look = () => {
      soon = undefined;
      lookedAt = Date.now();
      const agent = agentToRead(sessionId);
      if (!agent) return false;
      if (!isAsked) setShown((was) => was ?? undefined);
      isAsked = true;
      void next(agent);
      return true;
    };
    if (!look()) read.current = null;
    const stop = window.electron?.ipcRenderer?.on?.(IPC.TERMINAL_INCOMING_DATA, ({ id }: { id: string }) => {
      if (id === sessionId) soon ??= setTimeout(look, Math.max(SOON_MS, lookedAt + EVERY_MS - Date.now()));
    });
    const timer = setInterval(look, isHurried ? HURRY_MS : LOOK_MS);
    return () => {
      stop?.();
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [sessionId, isOpen, isHurried, next]);

  if (!shown) return shown;
  const { isAll, ...theirs } = shown;
  return { ...theirs, isFresh, onTold, ...(!isAll && { onEarlier: () => next(theirs.agent, true) }) };
}
