import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { animate, useMotionValue } from "framer-motion";
import { spring } from "../utils/motion";
import { useHandler } from "./useHandler";

interface Point { x: number; y: number }

const SLOP = 8;
/** How far a flick carries, in seconds of its own speed. */
const CARRY = 0.18;
const between = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const pointOf = ({ clientX: x, clientY: y }: { clientX: number; clientY: number }): Point => ({ x, y });
const within = (value: number, far: number) => Math.min(far, Math.max(-far, value));

/**
 * Two fingers make what stands in the middle of the window larger, or a pinch on a trackpad, and one moves it then.
 * `most` is how large it can get, and `width` and `height` are its own size.
 */
export function useZoom(frame: RefObject<HTMLElement | null>, { width, height, most }: { width: number; height: number; most: number }) {
  const scale = useMotionValue(1);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const [isLarge, setIsLarge] = useState(false);
  const fingers = useRef(new Map<number, Point>());
  /** Where it was when the last finger came or went. */
  const held = useRef({ at: { x: 0, y: 0 }, apart: 0, scale: 1, x: 0, y: 0 });
  /** Nothing has moved since the first finger came down. */
  const isTap = useRef(true);

  const now = () => ({ scale: scale.get(), x: x.get(), y: y.get() });
  const farAt = (size: number) => [Math.max(0, (width * size - innerWidth) / 2), Math.max(0, (height * size - innerHeight) / 2)];
  /** The point that was under `from` is under `to` now. */
  const sized = (next: number, from: Point, to: Point, was: ReturnType<typeof now>) => {
    const middle = { x: innerWidth / 2, y: innerHeight / 2 };
    const more = next / was.scale;
    return { scale: next, x: to.x - middle.x - (from.x - middle.x - was.x) * more, y: to.y - middle.y - (from.y - middle.y - was.y) * more };
  };
  const place = (at: ReturnType<typeof now>) => {
    scale.set(at.scale);
    x.set(at.x);
    y.set(at.y);
  };
  const grab = () => {
    const [a, b = a] = fingers.current.values();
    if (isLarge || a !== b) for (const value of [scale, x, y]) value.stop();
    held.current = { at: between(a, b), apart: apart(a, b), ...now() };
  };
  const goTo = (at: ReturnType<typeof now>) => {
    animate(scale, at.scale, spring);
    animate(x, at.x, spring);
    animate(y, at.y, spring);
    setIsLarge(at.scale > 1);
  };
  const settle = () => {
    const size = scale.get() < 1.05 ? 1 : Math.min(most, scale.get());
    const [farX, farY] = farAt(size);
    const more = size / scale.get();
    goTo({ scale: size, x: within(x.get() * more + x.getVelocity() * CARRY, farX), y: within(y.get() * more + y.getVelocity() * CARRY, farY) });
  };

  const onWheel = useHandler((e: WheelEvent) => {
    e.preventDefault();
    const was = now();
    const next = e.ctrlKey ? Math.min(most, Math.max(1, was.scale * Math.exp(-e.deltaY / 120))) : was.scale;
    const at = e.ctrlKey ? sized(next, pointOf(e), pointOf(e), was) : { ...was, x: was.x - e.deltaX, y: was.y - e.deltaY };
    const [farX, farY] = farAt(next);
    place({ scale: next, x: within(at.x, farX), y: within(at.y, farY) });
    setIsLarge(next > 1);
  });
  useEffect(() => {
    const el = frame.current!;
    // Otherwise the browser would make the whole page larger.
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [frame, onWheel]);

  return {
    style: { scale, x, y },
    isLarge,
    /** Whether the press that has just ended was one. */
    isTap: () => isTap.current,
    reset: () => goTo({ scale: 1, x: 0, y: 0 }),
    onPointerDown: (e: PointerEvent) => {
      const { current: all } = fingers;
      if (!all.size) isTap.current = true;
      all.set(e.pointerId, pointOf(e));
      if (all.size > 1) {
        isTap.current = false;
        setIsLarge(true);
      }
      grab();
    },
    onPointerMove: (e: PointerEvent) => {
      const { current: all } = fingers;
      if (!all.has(e.pointerId)) return;
      all.set(e.pointerId, pointOf(e));
      const [a, b] = all.values();
      const { at, apart: before, ...was } = held.current;
      const to = b ? between(a, b) : a;
      if (apart(at, to) > SLOP) isTap.current = false;
      if (!isLarge) return;
      const wanted = b ? (was.scale * apart(a, b)) / before : was.scale;
      // Past its ends it follows less and less.
      place(sized(wanted < 1 ? wanted ** 0.4 : wanted > most ? most * (wanted / most) ** 0.3 : wanted, at, to, was));
    },
    onPointerUp: (e: PointerEvent) => {
      const { current: all } = fingers;
      if (!all.delete(e.pointerId)) return;
      if (all.size) grab();
      else if (isLarge && !isTap.current) settle();
    },
  };
}
