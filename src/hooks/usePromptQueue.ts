import { useEffect, useMemo, useRef, useState } from "react";
import type { BoxQueue } from "../features/box/Box";
import type { QueueItem } from "../features/box/Queue";
import { aiService } from "../services/ai";
import { useHandler } from "./useHandler";

const AGAIN = 800;
const WATCH = 2000;

interface Options {
  sessionId: string;
  working: boolean;
  online: boolean;
  /** Claude Code and Codex cannot only answer or plan, so such items wait for another model. */
  managed: boolean;
  onRun: (command: string) => void;
  /** False when it could not start. */
  onAsk: (item: QueueItem) => Promise<boolean>;
  onSteer: (text: string) => void;
}

const withId = (item: Omit<QueueItem, "id">): QueueItem => ({ ...item, id: crypto.randomUUID() });
const onlyText = (item: QueueItem) => !item.images?.length && !item.attachment && (!item.mode || item.mode === "agent");

/** What was sent while the agent was busy. An item leaves the queue only once it has really started. */
export function usePromptQueue({ sessionId, working, online, managed, onRun, onAsk, onSteer }: Options): BoxQueue {
  const [items, setItems] = useState<QueueItem[]>([]);
  const [paused, setPaused] = useState(false);
  const [held, setHeld] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const again = () => setTurn((n) => n + 1);

  // A message for the agent that came too late goes first in the next run.
  const worked = useRef(false);
  useEffect(() => {
    if (worked.current && !working) {
      const late = aiService.takeSteeringMessages(sessionId);
      if (late.length) setItems((was) => [...late.map((content) => withId({ type: "agent", content })), ...was]);
    }
    worked.current = working;
  }, [working, sessionId]);

  const start = useHandler((item: QueueItem) => {
    setItems((was) => was.filter((i) => i.id !== item.id));
    if (item.type === "command") return onRun(item.content);
    void onAsk(item).then((started) => {
      if (started) return;
      setItems((was) => [item, ...was]);
      setTimeout(again, AGAIN);
    });
  });
  const next = items[0];
  useEffect(() => {
    if (working) return setPaused(false);
    if (!next || paused || held === next.id) return;
    if (!online || (managed && !!next.mode && next.mode !== "agent")) return setPaused(true);
    start(next);
  }, [held, managed, next, online, paused, start, turn, working]);

  const waiting = !working && !paused && items.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(again, WATCH);
    return () => clearInterval(timer);
  }, [waiting]);

  const pause = useHandler((e: Event) => {
    const id = (e as CustomEvent<{ sessionId?: string }>).detail?.sessionId;
    if ((!id || id === sessionId) && items.length) setPaused(true);
  });
  useEffect(() => {
    window.addEventListener("tron:agentManuallyStopped", pause);
    return () => window.removeEventListener("tron:agentManuallyStopped", pause);
  }, [pause]);

  const add = useHandler((item: Omit<QueueItem, "id">) => setItems((was) => [...was, withId(item)]));
  const takeBack = useHandler(() => {
    const last = items.filter(onlyText).at(-1);
    if (last) setItems((was) => was.filter((i) => i.id !== last.id));
    return last?.content;
  });
  const tellNow = useHandler((id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    setItems((was) => was.filter((i) => i.id !== id));
    onSteer(item.content);
  });

  return useMemo(
    () => ({
      items,
      paused,
      add,
      takeBack,
      actions: {
        reorder: setItems,
        hold: setHeld,
        change: (id, content) => setItems((was) => was.map((i) => (i.id === id ? { ...i, content } : i))),
        remove: (id) => setItems((was) => was.filter((i) => i.id !== id)),
        tellNow,
        resume: () => setPaused(false),
        clear: () => setItems([]),
      },
    }),
    [items, paused, add, takeBack, tellNow],
  );
}
