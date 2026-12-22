import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import { returnFocus } from "../../services/keys";
import { fadeScale, overlay } from "../../utils/motion";

export interface ModalButton {
  label: string;
  type?: "primary" | "default" | "ghost" | "danger";
  onClick: () => void;
  disabled?: boolean;
  testId?: string;
}

interface ModalProps {
  show: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  buttons: ModalButton[];
  children?: ReactNode;
  /** A word at the left of the buttons. */
  note?: ReactNode;
  maxWidth?: string;
  testId?: string;
  zIndex?: string;
  /** Use "top" when the body changes height, so the panel stays put. */
  align?: "center" | "top";
}

const FOCUSABLE = "button:not(:disabled), input:not(:disabled), select, textarea, a[href]";

function Dialog({ onClose, title, description, buttons, children, note, maxWidth = "max-w-sm", testId }: Omit<ModalProps, "show" | "zIndex" | "align">) {
  const panel = useRef<HTMLDivElement>(null);
  const heading = useId();

  // While it fades out, the keys belong to what was there before.
  const present = useIsPresent();
  useEffect(() => {
    if (!present) return;
    const before = document.activeElement;
    const root = panel.current!;
    if (!root.contains(document.activeElement)) {
      (root.querySelector<HTMLElement>("[data-primary]") ?? root).focus({ preventScroll: true });
    }
    return () => returnFocus(before);
  }, [present]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      onClose();
    }
    if (e.key !== "Tab") return;
    const stops = [...panel.current!.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent);
    const edge = e.shiftKey ? stops[0] : stops.at(-1);
    if (document.activeElement !== edge && document.activeElement !== panel.current) return;
    e.preventDefault();
    (e.shiftKey ? stops.at(-1) : stops[0])?.focus();
  };

  return (
    <motion.div
      ref={panel}
      role="dialog"
      inert={!present}
      aria-modal
      aria-labelledby={heading}
      tabIndex={-1}
      data-testid={testId}
      variants={fadeScale}
      className={`dialog ${maxWidth}`}
      onKeyDown={onKeyDown}
    >
      <header className="dialog-head">
        <h3 id={heading}>{title}</h3>
        {description && <p>{description}</p>}
      </header>
      {children}
      {buttons.length > 0 && (
        <footer className="dialog-foot">
          {note}
          {buttons.map((b) => (
            <button
              key={b.label}
              type="button"
              className="button"
              data-kind={b.type ?? "default"}
              data-primary={b.type === "primary" || b.type === "danger" || undefined}
              data-testid={b.testId}
              disabled={b.disabled}
              onClick={b.onClick}
            >
              {b.label}
            </button>
          ))}
        </footer>
      )}
    </motion.div>
  );
}

const Modal = ({ show, zIndex = "z-50", align = "center", ...dialog }: ModalProps) =>
  createPortal(
    <AnimatePresence>
      {show && (
        <motion.div
          variants={overlay}
          initial="hidden"
          animate="visible"
          exit="exit"
          className={`dialog-scrim ${zIndex}`}
          data-align={align}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) dialog.onClose();
          }}
        >
          <Dialog {...dialog} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );

export default Modal;
