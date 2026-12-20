import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import type { LineColour } from "../../types";
import { arcPath, comboKeyReleased, polarPoint, wheelSectorIndex } from "../../utils/tabWheel";
import { spring } from "../../utils/motion";

export interface WheelStop {
  tabId: string;
  name: string;
  machine: string;
  colour: LineColour;
}

interface TabWheelProps {
  stops: WheelStop[];
  currentTabId: string;
  /** The held combination that opened the wheel. Letting go of any key picks. */
  combo: string;
  /** Called once, with the picked tab, or null when cancelled. */
  onCommit: (tabId: string | null) => void;
}

/** How far the mouse must leave the centre before its direction picks a stop. */
const DEADZONE = 24;

/** Sessions on a circle line. Hold the keys, point at a stop, let go. */
export function TabWheel({ stops, currentTabId, combo, onCommit }: TabWheelProps) {
  const count = stops.length;
  const step = 360 / count;
  const [at, setAt] = useState(() => Math.max(0, stops.findIndex((s) => s.tabId === currentTabId)));
  const picked = useRef(at);
  const done = useRef(false);
  const radius = Math.min(168, Math.floor(window.innerHeight * 0.24));

  useEffect(() => {
    picked.current = at;
  }, [at]);

  const commit = (tabId: string | null) => {
    if (done.current) return;
    done.current = true;
    onCommit(tabId);
  };
  const commitRef = useRef(commit);
  useEffect(() => {
    commitRef.current = commit;
  });

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const i = wheelSectorIndex(e.clientX - window.innerWidth / 2, e.clientY - window.innerHeight / 2, count, DEADZONE);
      if (i !== null) setAt(i);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (!comboKeyReleased(e, combo)) return;
      e.preventDefault();
      commitRef.current(stops[picked.current]?.tabId ?? null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      commitRef.current(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [combo, count, stops]);

  const current = stops[at];

  return createPortal(
    <div className="wheel" onMouseDown={(e) => e.target === e.currentTarget && commit(null)}>
      <motion.div initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={spring}>
        <svg viewBox="-400 -260 800 520" width={800} height={520}>
          {stops.map((s, i) => (
            <path key={s.tabId} d={arcPath(0, 0, radius, (i - 0.5) * step, (i + 0.5) * step)} data-line={s.colour} />
          ))}
          {stops.map((s, i) => {
            const angle = i * step;
            const stop = polarPoint(0, 0, radius, angle);
            const label = polarPoint(0, 0, radius + 30, angle);
            const side = Math.abs(label.x) < 40 ? "middle" : label.x > 0 ? "start" : "end";
            return (
              <g key={s.tabId} data-line={s.colour} data-at={i === at || undefined} onMouseDown={() => commit(s.tabId)}>
                <circle className="wheel-halo" cx={stop.x} cy={stop.y} r={i === at ? 17 : 8} />
                <circle className="wheel-stop" cx={stop.x} cy={stop.y} r={i === at ? 10 : 8} />
                <text x={label.x} y={label.y + (side === "middle" ? Math.sign(label.y) * 8 : 0)} textAnchor={side} dominantBaseline="middle">
                  {s.name.length > 24 ? `${s.name.slice(0, 23)}…` : s.name}
                </text>
              </g>
            );
          })}
        </svg>
        <p data-line={current?.colour}>
          <b>{current?.name}</b>
          <span>{current?.machine}</span>
        </p>
      </motion.div>
    </div>,
    document.body,
  );
}
