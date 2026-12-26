import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { animate, useMotionValue, useReducedMotion, useTransform, type MotionValue } from "framer-motion";
import { STORAGE_KEYS } from "../constants/storage";
import { memory } from "../services/memory";
import { spring } from "../utils/motion";

const GAP = 8;
const OPENING = 280;

/** Moves all sheets of a pane up by the height of their head, which so leaves the window and its room to them. */
export function useLift(pane: RefObject<HTMLElement | null>, up: boolean) {
  const lifted = useMotionValue(0);
  const still = useReducedMotion();
  useLayoutEffect(() => {
    const to = up ? pane.current!.querySelector<HTMLElement>(".pane-head")!.offsetHeight : 0;
    if (still) return lifted.set(to);
    const move = animate(lifted, to, spring);
    return () => move.stop();
  }, [lifted, pane, still, up]);
  return { lifted, y: useTransform(lifted, (px) => -px) };
}

/** 1 while something is there, 0 once it has gone, and on its way whatever lies between. With `atOnce` nobody sees it go or come. */
export function useThere(is: boolean, atOnce: () => boolean) {
  const there = useMotionValue(is ? 1 : 0);
  const still = useReducedMotion();
  const isUnseen = useEffectEvent(atOnce);
  useLayoutEffect(() => {
    if (still || isUnseen()) return there.set(is ? 1 : 0);
    const move = animate(there, is ? 1 : 0, spring);
    return () => move.stop();
  }, [is, still, there]);
  return there;
}

/**
 * How much of a sheet the box and the keyboard cover right now. `there` is how much of the box is there, `lifted` how far
 * all sheets are moved up. With `whole` the sheets reach the bottom.
 */
export function useCovered(
  pane: RefObject<HTMLElement | null>,
  sheet: RefObject<HTMLElement | null>,
  box: MotionValue<number>,
  there: MotionValue<number>,
  lifted: MotionValue<number>,
  whole: boolean,
) {
  const covered = useMotionValue(0);
  useLayoutEffect(() => {
    const root = pane.current!;
    const el = sheet.current!;
    const bar = root.querySelector(".box")!;
    let reach = 0;
    // At once and not with the next frame, or everything would stand in the wrong place for one.
    const update = () => covered.set(Math.max(0, Math.round((reach + box.get() - lifted.get()) * there.get())));
    const measure = () => {
      const floor = root.clientHeight - (parseFloat(getComputedStyle(bar).bottom) || 0);
      reach = el.offsetTop + el.offsetHeight + GAP - floor;
      update();
    };
    measure();
    const stops = [box, there, lifted].map((value) => value.on("change", update));
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    // A sheet can move without changing size, when the one next to it does.
    for (const each of root.querySelectorAll(".sheet")) watch.observe(each);
    return () => {
      watch.disconnect();
      stops.forEach((stop) => stop());
    };
  }, [box, covered, lifted, pane, sheet, there, whole]);
  return covered;
}

/**
 * Whether the sheets reach the bottom because the box is away. They do at once when it goes, and it comes back over them
 * before they make room again. So a program learns a new size once each way.
 */
export function useWholeHeight(away: boolean, there: MotionValue<number>) {
  const [whole, setWhole] = useState(away);
  if (away && !whole) setWhole(true);
  useEffect(() => {
    if (away || !whole) return;
    const back = (now: number) => now === 1 && setWhole(false);
    const timer = setTimeout(() => back(there.get()));
    const stop = there.on("change", back);
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [away, there, whole]);
  return whole;
}

/** Terminals take a new height in the frame in which it changes. Runs after everything else has measured itself. */
export function useFitNow(height: unknown) {
  const first = useRef(true);
  useLayoutEffect(() => {
    if (!first.current) window.dispatchEvent(new Event("tron:splitDragEnd"));
    first.current = false;
  }, [height]);
}

/** Terminals change size once, when the sheets have come to rest. */
export function useOneResize(change: unknown) {
  const still = useReducedMotion();
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.dispatchEvent(new Event("tron:splitDragStart"));
    const timer = setTimeout(() => window.dispatchEvent(new Event("tron:splitDragEnd")), still ? 0 : OPENING);
    return () => {
      clearTimeout(timer);
      window.dispatchEvent(new Event("tron:splitDragEnd"));
    };
  }, [change, still]);
}

const NARROWEST = 340;
/** What the terminal keeps next to it. */
const TERMINAL = 420;

/** The width of the conversation, the same in every pane and kept for the next time. */
export function useThreadWidth(pane: RefObject<HTMLElement | null>) {
  const [width, setWidth] = useState<number | null>(() => Number(memory.get(STORAGE_KEYS.THREAD_WIDTH)) || null);
  const from = useRef(0);
  const latest = useRef(width);
  useEffect(() => {
    latest.current = width;
  }, [width]);

  return {
    width,
    start: () => {
      from.current = pane.current?.querySelector<HTMLElement>("[data-sheet=thread]")?.offsetWidth ?? NARROWEST;
    },
    move: (delta: number) => {
      const most = Math.max(NARROWEST, (pane.current?.clientWidth ?? 0) - TERMINAL);
      latest.current = Math.round(Math.min(most, Math.max(NARROWEST, from.current - delta)));
      setWidth(latest.current);
    },
    end: () => memory.set(STORAGE_KEYS.THREAD_WIDTH, String(latest.current ?? "")),
    reset: () => {
      setWidth(null);
      memory.drop(STORAGE_KEYS.THREAD_WIDTH);
    },
  };
}
