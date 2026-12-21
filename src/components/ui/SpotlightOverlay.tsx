import { useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { motion, useReducedMotion } from "framer-motion";
import * as Popover from "@radix-ui/react-popover";
import { spring } from "../../utils/motion";
import { isTouchDevice } from "../../utils/platform";

interface SpotlightOverlayProps {
  /** Stays lit and usable while everything around it is dimmed. */
  target: HTMLElement;
  side: "top" | "bottom" | "right";
  label: string;
  onDismiss: () => void;
  children: ReactNode;
}

interface Hole {
  x: number;
  y: number;
  width: number;
  height: number;
  borderRadius: number;
}

const ROOM = 4;

/** The target with a little room around it, inside the window. */
function around(target: HTMLElement): Hole {
  const { left, top, right, bottom } = target.getBoundingClientRect();
  const x = Math.max(0, left - ROOM);
  const y = Math.max(0, top - ROOM);
  return {
    x,
    y,
    width: Math.min(innerWidth, right + ROOM) - x,
    height: Math.min(innerHeight, bottom + ROOM) - y,
    borderRadius: (parseFloat(getComputedStyle(target).borderTopLeftRadius) || 8) + ROOM,
  };
}

const same = (a: Hole, b: Hole) => a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

function useHole(target: HTMLElement) {
  const [hole, setHole] = useState(() => around(target));
  useLayoutEffect(() => {
    const measure = () =>
      setHole((before) => {
        const now = around(target);
        return same(before, now) ? before : now;
      });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(target);
    watch.observe(document.body);
    window.addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [target]);
  return hole;
}

/** Dims the window around one thing and says something about it in a small panel beside it. */
export function SpotlightOverlay({ target, side, label, onDismiss, children }: SpotlightOverlayProps) {
  const still = useReducedMotion();
  const hole = useHole(target);
  const { x, y, width, height } = hole;
  const anchor = useMemo(
    () => ({ current: { getBoundingClientRect: () => new DOMRect(x, y, width, height) } }),
    [x, y, width, height],
  );
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!isTouchDevice()) panel?.querySelector<HTMLElement>("[data-kind='primary']")?.focus({ preventScroll: true });
  }, [panel, target]);

  return (
    <div className="spotlight">
      <motion.div className="spotlight-hole" initial={false} animate={{ ...hole }} transition={still ? { duration: 0 } : spring} />
      <i style={{ inset: `0 0 auto`, height: y }} />
      <i style={{ inset: `${y + height}px 0 0` }} />
      <i style={{ top: y, left: 0, width: x, height }} />
      <i style={{ top: y, left: x + width, right: 0, height }} />
      <Popover.Root open>
        <Popover.Anchor virtualRef={anchor} />
        <Popover.Portal>
          <Popover.Content
            key={side}
            ref={setPanel}
            side={side}
            align={side === "right" ? "start" : "center"}
            alignOffset={side === "right" ? 56 : 0}
            sideOffset={10}
            collisionPadding={12}
            aria-label={label}
            className="spotlight-panel tron-pop"
            onOpenAutoFocus={(e) => e.preventDefault()}
            onCloseAutoFocus={(e) => e.preventDefault()}
            onEscapeKeyDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onDismiss();
            }}
          >
            {children}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
