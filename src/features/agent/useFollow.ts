import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { animate, useMotionValue, useReducedMotion, type AnimationPlaybackControls } from "framer-motion";
import { spring } from "../../utils/motion";

const SAVE_AFTER = 300;
/** Close enough to the end to hold on to it again. */
const NEAR = 12;

/** An answer that arrives in one piece and fills more than this much of the sheet is read from its start. */
const WHOLE = 0.75;
const TOUCHES = ["touchstart", "touchend", "touchcancel"] as const;

const headOf = (part: Element) => part.closest("article")?.querySelector(".thread-head")?.clientHeight ?? 0;
const wholeAnswer = (part: Element | null) => [...(part?.querySelectorAll(".answer:not([data-growing])") ?? [])].at(-1);
const endOf = (el: HTMLElement) => el.scrollHeight - el.clientHeight;

interface FollowOptions {
  /** Where the person was reading. Missing means at the end. */
  saved: number | undefined;
  onSave: (top: number | undefined) => void;
  onSettled: () => void;
  /** The first request that is drawn. When it gets lower, older ones were added above. */
  from: number;
  /** So many times something came in above what had been read, also to the first request itself. */
  pieces: number;
  /** Nothing is on its way. Somebody reads in the middle, and what comes in below is not followed. */
  stays?: boolean;
}

/** Where a request ends, seen from the beginning of the first one. */
const endIn = (content: Element, part: Element | null) => (part ? part.getBoundingClientRect().bottom - content.getBoundingClientRect().top : 0);

/** Keeps the end in view for as long as the person is at the end. */
export function useFollow({ saved, onSave, onSettled, from, pieces, stays = false }: FollowOptions) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  const still = useReducedMotion();
  const position = useMotionValue(0);
  const following = useRef(!stays);
  const moving = useRef<AnimationPlaybackControls | null>(null);
  const settle = useRef(onSettled);
  const save = useRef(onSave);
  const restored = useRef(false);
  const last = useRef(0);
  const end = useRef(0);
  useEffect(() => {
    settle.current = onSettled;
    save.current = onSave;
  });

  const setFollowing = useCallback((on: boolean) => {
    if (on && stays) return;
    following.current = on;
    setAway(!on);
    if (!on) {
      moving.current?.stop();
      moving.current = null;
    }
  }, [stays]);

  const toEnd = useCallback((smooth: boolean) => {
    const el = scroller.current;
    if (!el) return;
    last.current = el.scrollTop;
    if (!smooth || still || endOf(el) - el.scrollTop < 1) {
      moving.current?.stop();
      moving.current = null;
      el.scrollTop = endOf(el);
      settle.current();
      return;
    }
    // The value keeps its speed when the end moves again halfway.
    if (!moving.current) position.jump(el.scrollTop);
    moving.current = animate(position, endOf(el), {
      ...spring,
      onUpdate: (top) => {
        el.scrollTop = top;
      },
      onComplete: () => {
        moving.current = null;
        el.scrollTop = endOf(el);
        settle.current();
      },
    });
  }, [position, still]);

  const follow = useCallback(() => {
    setFollowing(true);
    toEnd(true);
  }, [setFollowing, toEnd]);

  /** Someone opened a row to read it, so it must stay where it is. */
  const hold = useCallback(() => {
    const el = scroller.current;
    if (el && endOf(el) > 1) setFollowing(false);
  }, [setFollowing]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || restored.current || stays) return;
    restored.current = true;
    if (typeof saved === "number" && saved < endOf(el) - NEAR) {
      el.scrollTop = saved;
      following.current = false;
    } else {
      el.scrollTop = endOf(el);
    }
  }, [saved, stays]);

  // What is added above may not move what is being read. Not every browser takes care of that itself.
  const above = useRef({ from, pieces });
  /** Where the first request ended when it was drawn last. */
  const firstEnd = useRef(0);
  /** Scrolling only goes by whole pixels, and what is left over would add up. */
  const rest = useRef(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    const inside = content.current;
    const was = above.current;
    above.current = { from, pieces };
    const wasFirst = inside?.children[was.from - from];
    if (!el || !wasFirst || (from === was.from && pieces === was.pieces)) return;
    el.style.overflowAnchor = "none";
    moving.current?.stop();
    moving.current = null;
    const taller = endIn(inside, wasFirst) - firstEnd.current;
    firstEnd.current = endIn(inside, inside.firstElementChild);
    const wanted = following.current ? endOf(el) : el.scrollTop + taller + rest.current;
    el.scrollTop = wanted;
    rest.current = wanted - el.scrollTop;
    end.current = endOf(el);
    last.current = el.scrollTop;
    const frame = requestAnimationFrame(() => (el.style.overflowAnchor = ""));
    return () => cancelAnimationFrame(frame);
  }, [from, pieces]);

  useEffect(() => {
    const el = scroller.current;
    const inside = content.current;
    if (!el || !inside) return;
    end.current = endOf(el);
    firstEnd.current = endIn(inside, inside.firstElementChild);
    let height = el.clientHeight;
    let touching = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onScroll = () => {
      const top = el.scrollTop;
      const gap = endOf(el) - top;
      // Content that got shorter moves the view up as well. Only a person can do it otherwise.
      const pulled = top < last.current - 1 && endOf(el) >= end.current;
      if (following.current && pulled && gap > 1) setFollowing(false);
      else if (!following.current && gap < (top > last.current ? NEAR : 1)) {
        setFollowing(true);
        settle.current();
      }
      last.current = top;
      clearTimeout(timer);
      timer = setTimeout(() => save.current(following.current ? undefined : el.scrollTop), SAVE_AFTER);
    };
    const letGo = () => {
      if (following.current && el.scrollTop > 0) setFollowing(false);
    };
    const onWheel = (e: WheelEvent) => {
      const inner = (e.target as Element).closest("pre");
      if (e.deltaY < 0 && !inner?.scrollTop) letGo();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "PageUp" || e.key === "Home") letGo();
    };
    const onTouch = (e: TouchEvent) => {
      touching = e.type === "touchstart";
      if (!touching) return;
      moving.current?.stop();
      moving.current = null;
    };
    const watch = new ResizeObserver(() => {
      const resized = height !== el.clientHeight;
      const grew = endOf(el) - end.current;
      const answer = grew > el.clientHeight * WHOLE && wholeAnswer(inside.lastElementChild);
      height = el.clientHeight;
      end.current = endOf(el);
      firstEnd.current = endIn(inside, inside.firstElementChild);
      if (following.current && !touching) {
        if (answer) {
          setFollowing(false);
          el.scrollTop += answer.getBoundingClientRect().top - el.getBoundingClientRect().top - headOf(answer);
        } else {
          toEnd(!resized);
        }
      } else if (!following.current) {
        setFollowing(end.current - el.scrollTop <= 1);
      }
      last.current = el.scrollTop;
    });
    watch.observe(el);
    watch.observe(inside, { box: "border-box" });
    const quiet = { passive: true };
    el.addEventListener("scroll", onScroll, quiet);
    el.addEventListener("wheel", onWheel, quiet);
    el.addEventListener("keydown", onKey);
    for (const type of TOUCHES) el.addEventListener(type, onTouch, quiet);
    return () => {
      clearTimeout(timer);
      moving.current?.stop();
      watch.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("keydown", onKey);
      for (const type of TOUCHES) el.removeEventListener(type, onTouch);
    };
  }, [setFollowing, toEnd]);

  return { scroller, content, away, follow, hold };
}
