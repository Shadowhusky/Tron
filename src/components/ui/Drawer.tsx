import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useMotionValue, useTransform } from "framer-motion";
import { spring } from "../../utils/motion";
import { isTouchDevice } from "../../utils/platform";

interface DrawerProps {
  open: boolean;
  onClose: () => void;
  label: string;
  children: ReactNode;
}

const drawerWidth = () => Math.min(window.innerWidth * 0.88, 344);

/** Slides in from the left. Follows the finger, and a flick or a tap outside closes it. */
export function Drawer({ open, onClose, label, children }: DrawerProps) {
  const [width, setWidth] = useState(drawerWidth);
  const [shown, setShown] = useState(open);
  const x = useMotionValue(open ? 0 : -width);
  const scrim = useTransform(x, [-width, 0], [0, 1]);
  const panel = useRef<HTMLDivElement>(null);
  if (open && !shown) setShown(true);

  useEffect(() => {
    if (!open) {
      const closing = animate(x, -width, { ...spring, onComplete: () => setShown(false) });
      return () => closing.stop();
    }
    const opening = animate(x, 0, spring);
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      onClose();
    };
    const onResize = () => setWidth(drawerWidth());
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("resize", onResize);
    return () => {
      opening.stop();
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onResize);
      if (!isTouchDevice() && before?.isConnected) before.focus({ preventScroll: true });
    };
  }, [open, width, x, onClose]);

  if (!shown) return null;
  return (
    <>
      <motion.div className="drawer-scrim" style={{ opacity: scrim }} onClick={onClose} />
      <motion.div
        ref={panel}
        role="dialog"
        inert={!open}
        aria-modal
        aria-label={label}
        tabIndex={-1}
        className="drawer"
        style={{ x, width }}
        drag="x"
        dragDirectionLock
        dragConstraints={{ left: -width, right: 0 }}
        dragElastic={{ left: 0, right: 0.03 }}
        dragMomentum={false}
        onDragEnd={(_, { offset, velocity }) => {
          if (offset.x + velocity.x * 0.18 < -width * 0.35) onClose();
          else animate(x, 0, { ...spring, velocity: velocity.x });
        }}
      >
        {children}
      </motion.div>
    </>
  );
}
