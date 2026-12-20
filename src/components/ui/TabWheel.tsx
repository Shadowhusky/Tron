import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "framer-motion";
import type { LineColour } from "../../types";
import { arcPath, comboKeyReleased, polarPoint, wheelSectorIndex } from "../../utils/tabWheel";
import { spring } from "../../utils/motion";

export interface WheelItem {
  tabId: string;
  name: string;
  machine: string;
  colour: LineColour;
}

interface TabWheelProps {
  items: WheelItem[];
  currentTabId: string;
  /** The held combination that opened the wheel. Letting go of any key picks. */
  combo: string;
  /** Called once, with the picked tab, or null when cancelled. */
  onCommit: (tabId: string | null) => void;
}

/** How far the mouse must leave the centre before its direction picks a session. */
const DEADZONE = 24;

/** Every session around the middle of the screen. Hold the keys, point at one, let go. */
export function TabWheel({ items, currentTabId, combo, onCommit }: TabWheelProps) {
  const count = items.length;
  const step = 360 / count;
  const [at, setAt] = useState(() => Math.max(0, items.findIndex((s) => s.tabId === currentTabId)));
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
      commitRef.current(items[picked.current]?.tabId ?? null);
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
  }, [combo, count, items]);

  const current = items[at];

  return createPortal(
    <div className="wheel" onMouseDown={(e) => e.target === e.currentTarget && commit(null)}>
      <motion.div initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }} transition={spring}>
        <svg viewBox="-400 -260 800 520" width={800} height={520}>
          {items.map((s, i) => {
            const angle = i * step;
            const centre = polarPoint(0, 0, radius, angle);
            const label = polarPoint(0, 0, radius + 38, angle);
            const side = Math.abs(label.x) < 40 ? "middle" : label.x > 0 ? "start" : "end";
            return (
              <g key={s.tabId} data-line={s.colour} data-at={i === at || undefined} onMouseDown={() => commit(s.tabId)}>
                <path d={arcPath(0, 0, radius, angle - step / 2 + 0.6, angle + step / 2 - 0.6)} />
                <circle cx={centre.x} cy={centre.y} r={5} />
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
