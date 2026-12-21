import { useEffect, useLayoutEffect, useRef } from "react";
import { animate, useReducedMotion, type MotionValue } from "framer-motion";
import { spring } from "../../utils/motion";

/** Lets the box follow the height of what is in it: at once while typing, with a spring for everything else. */
export function useBoxHeight(height: MotionValue<number>, typed: string) {
  const inner = useRef<HTMLDivElement>(null);
  const target = useRef(0);
  const still = useReducedMotion();

  const follow = (now: boolean) => {
    const next = inner.current?.offsetHeight ?? 0;
    if (!next || next === target.current) return;
    const first = target.current === 0;
    target.current = next;
    if (now || first) height.jump(next);
    else animate(height, next, spring);
  };
  const latest = useRef(follow);
  useLayoutEffect(() => {
    latest.current = follow;
  });
  useLayoutEffect(() => latest.current(true), [typed]);

  useEffect(() => {
    const watch = new ResizeObserver(() => latest.current(!!still));
    watch.observe(inner.current!);
    return () => watch.disconnect();
  }, [still]);

  return inner;
}
