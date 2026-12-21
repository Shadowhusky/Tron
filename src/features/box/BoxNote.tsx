import type { ReactNode } from "react";
import { keepFocus } from "./Key";

interface BoxNoteProps {
  busy?: boolean;
  action?: { label: string; run: () => void };
  children: ReactNode;
}

/** One line above the text: something is in the way, or being looked for. */
export const BoxNote = ({ busy, action, children }: BoxNoteProps) => (
  <p className="box-note" role="status" data-testid="box-note">
    {busy && <i className="spinner" />}
    <span>{children}</span>
    {action && <button type="button" className="text-button" onPointerDown={keepFocus} onClick={action.run}>{action.label}</button>}
  </p>
);
