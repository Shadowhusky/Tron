import { useEffect, useLayoutEffect, useRef } from "react";
import { animate, useMotionValue, useMotionValueEvent, useReducedMotion } from "framer-motion";
import { spring } from "../../utils/motion";

const ROOM = 16;

/**
 * `--covered` is how many pixels of a row are still hidden while it grows, or still to be given back while
 * it shrinks. The row's edge, its contents and everything below follow that one number, so they stay together.
 */
export function useGrow(open: boolean, changed: string) {
  const row = useRef<HTMLLIElement>(null);
  const height = useRef(0);
  const covered = useMotionValue(0);
  const still = useReducedMotion();

  useMotionValueEvent(covered, "change", (hidden) => {
    const li = row.current!;
    li.style.setProperty("--covered", String(hidden));
    if (!open) return;
    const scroller = li.closest<HTMLElement>(".connect-scroll")!;
    let top = -ROOM;
    for (let el: Element | null = li; el instanceof HTMLElement && el !== scroller; el = el.offsetParent) top += el.offsetTop;
    const end = top + li.offsetHeight - hidden + 2 * ROOM - scroller.clientHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (end > scroller.scrollTop) scroller.scrollTop = Math.min(top, end);
  });

  useLayoutEffect(() => {
    const before = height.current;
    height.current = row.current!.offsetHeight;
    // What changes nothing about the height leaves a row that is on its way alone.
    if (!before || before === height.current) return;
    const velocity = covered.getVelocity();
    covered.jump(covered.get() + height.current - before);
    animate(covered, 0, still ? { duration: 0 } : { ...spring, velocity });
  }, [changed, still, covered]);
  useEffect(() => () => covered.stop(), [covered]);

  useEffect(() => {
    if (!open) return;
    const li = row.current!;
    const watch = new ResizeObserver(() => (height.current = li.offsetHeight));
    watch.observe(li);
    return () => watch.disconnect();
  }, [open]);

  return row;
}
