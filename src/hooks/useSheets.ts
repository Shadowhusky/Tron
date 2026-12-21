import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useMotionValue, useReducedMotion, useTransform, type MotionValue } from "framer-motion";
import { STORAGE_KEYS } from "../constants/storage";

const GAP = 8;
const OPENING = 280;

/** How much of a sheet the box and the keyboard cover right now. */
export function useCovered(
  pane: RefObject<HTMLElement | null>,
  sheet: RefObject<HTMLElement | null>,
  box: MotionValue<number>,
  shown: boolean,
) {
  const reach = useMotionValue(0);
  const there = useMotionValue(shown ? 1 : 0);
  useLayoutEffect(() => there.set(shown ? 1 : 0), [shown, there]);

  useLayoutEffect(() => {
    const root = pane.current!;
    const el = sheet.current!;
    const bar = root.querySelector(".box")!;
    const measure = () => {
      const floor = root.clientHeight - (parseFloat(getComputedStyle(bar).bottom) || 0);
      reach.set(el.offsetTop + el.offsetHeight + GAP - floor);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    // A sheet can move without changing size, when the one next to it does.
    for (const each of root.querySelectorAll(".sheet")) watch.observe(each);
    return () => watch.disconnect();
  }, [pane, reach, sheet]);

  return useTransform<number, number>([box, reach, there], ([height, over, on]) => (on ? Math.max(0, Math.round(over + height)) : 0));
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
  const [width, setWidth] = useState<number | null>(() => Number(localStorage.getItem(STORAGE_KEYS.THREAD_WIDTH)) || null);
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
    end: () => localStorage.setItem(STORAGE_KEYS.THREAD_WIDTH, String(latest.current ?? "")),
    reset: () => {
      setWidth(null);
      localStorage.removeItem(STORAGE_KEYS.THREAD_WIDTH);
    },
  };
}
