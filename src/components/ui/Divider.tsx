import { useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import { snapDividerPosition } from "../../utils/paneNav";

const SNAP_PX = 7;
const STEP_PX = 24;

interface DividerProps {
  /** The direction it moves in. */
  axis: "x" | "y";
  label: string;
  style?: CSSProperties;
  onStart?: () => void;
  /** Pixels from where it was picked up. */
  onMove: (delta: number) => void;
  onEnd: () => void;
  onReset: () => void;
}

/** Terminals wait for the end event, then resize once. */
const announce = (dragging: boolean) => {
  document.querySelector(".app")?.toggleAttribute("data-dragging", dragging);
  window.dispatchEvent(new Event(dragging ? "tron:splitDragStart" : "tron:splitDragEnd"));
};

/** The gap between two sheets: drag it, move it with the arrow keys, double-click to even them out. */
export function Divider({ axis, label, style, onStart, onMove, onEnd, onReset }: DividerProps) {
  const drag = useRef<{ from: number; centre: number; others: number[] } | null>(null);
  const at = (e: PointerEvent) => (axis === "x" ? e.clientX : e.clientY);
  const centreOf = (el: Element) => {
    const r = el.getBoundingClientRect();
    return axis === "x" ? (r.left + r.right) / 2 : (r.top + r.bottom) / 2;
  };

  const pickUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const others = [...document.querySelectorAll(`[data-divider="${axis}"]`)].filter((el) => el !== e.currentTarget && el.checkVisibility({ visibilityProperty: true }));
    drag.current = { from: at(e), centre: centreOf(e.currentTarget), others: others.map(centreOf) };
    announce(true);
    onStart?.();
  };
  const follow = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (d) onMove(snapDividerPosition(d.centre + at(e) - d.from, d.others, SNAP_PX) - d.centre);
  };
  const letGo = () => {
    if (!drag.current) return;
    drag.current = null;
    onEnd();
    announce(false);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const step = { x: { ArrowLeft: -1, ArrowRight: 1 }, y: { ArrowUp: -1, ArrowDown: 1 } }[axis] as Record<string, number>;
    if (!step[e.key]) return;
    e.preventDefault();
    onStart?.();
    onMove(step[e.key] * STEP_PX);
    onEnd();
  };

  return (
    <div
      role="separator"
      aria-label={label}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      tabIndex={0}
      className="divider"
      data-divider={axis}
      style={style}
      onPointerDown={pickUp}
      onPointerMove={follow}
      onPointerUp={letGo}
      onLostPointerCapture={letGo}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    />
  );
}
