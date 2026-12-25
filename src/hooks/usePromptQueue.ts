import { useEffect, useMemo, useRef, useState } from "react";
import type { BoxQueue } from "../features/box/Box";
import type { QueueItem } from "../features/box/Queue";
import { aiService } from "../services/ai";
import { actInApp, type Acts } from "../services/conversations";
import type { Conversation } from "../utils/conversation";
import { useHandler } from "./useHandler";
import { newId } from "../utils/id";

const AGAIN = 800;
const WATCH = 2000;

interface Options {
  sessionId: string;
  working: boolean;
  online: boolean;
  onRun: (command: string) => void;
  /** False when it could not start. */
  onAsk: (item: QueueItem) => Promise<boolean>;
  onSteer: (text: string) => void;
}

const withId = (item: Omit<QueueItem, "id">): QueueItem => ({ ...item, id: newId() });
const without = (items: QueueItem[], id: string) => items.filter((item) => item.id !== id);
const withContent = (items: QueueItem[], id: string, content: string) => items.map((item) => (item.id === id ? { ...item, content } : item));
const onlyText = (item: QueueItem) => !item.images?.length && !item.attachment && (!item.mode || item.mode === "agent");

/** What was sent while the agent was busy. An item leaves the queue only once it has really started. */
export function usePromptQueue({ sessionId, working, online, onRun, onAsk, onSteer }: Options): BoxQueue {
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
    setItems((was) => without(was, item.id));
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
    if (!online) return setPaused(true);
    start(next);
  }, [held, next, online, paused, start, turn, working]);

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
    if (last) setItems((was) => without(was, last.id));
    return last?.content;
  });
  const tellNow = useHandler((id: string) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    setItems((was) => without(was, id));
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
        change: (id, content) => setItems((was) => withContent(was, id, content)),
        remove: (id) => setItems((was) => without(was, id)),
        tellNow,
        resume: () => setPaused(false),
        clear: () => setItems([]),
      },
    }),
    [items, paused, add, takeBack, tellNow],
  );
}

/** The queue of a session that the app has. What somebody does shows at once, and then as it is there. */
export function useQueueInApp(sessionId: string, mirror: Conversation | undefined, onLost: (item: Omit<QueueItem, "id">) => void): BoxQueue {
  const there = mirror?.queue;
  const [items, setItems] = useState(there ?? []);
  const [shown, setShown] = useState(there);
  if (there !== shown) {
    setShown(there);
    setItems(there ?? []);
  }
  const paused = !!mirror?.paused;

  return useMemo(() => {
    const asThere = () => setItems(there ?? []);
    const does = (about: Parameters<Acts["queue"]>[0]) => void actInApp(sessionId, "queue", about).catch(asThere);
    const remove = (id: string) => {
      setItems((was) => without(was, id));
      does({ does: "remove", id });
    };
    return {
      items,
      paused,
      add: (item) => {
        setItems((was) => [...was, withId(item)]);
        actInApp(sessionId, "add", item).catch(() => {
          asThere();
          onLost(item);
        });
      },
      takeBack: () => {
        const last = items.filter(onlyText).at(-1);
        if (last) remove(last.id);
        return last?.content;
      },
      actions: {
        reorder: (next) => {
          setItems(next);
          does({ does: "order", ids: next.map(({ id }) => id) });
        },
        hold: (id) => does({ does: "hold", id }),
        change: (id, content) => {
          setItems((was) => withContent(was, id, content));
          does({ does: "change", id, content });
        },
        remove,
        tellNow: (id) => {
          setItems((was) => without(was, id));
          does({ does: "tellNow", id });
        },
        resume: () => does({ does: "resume" }),
        clear: () => {
          setItems([]);
          does({ does: "clear" });
        },
      },
    };
  }, [sessionId, items, there, paused, onLost]);
}
