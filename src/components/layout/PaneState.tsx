import type { ReactNode } from "react";

interface PaneStateProps {
  busy?: boolean;
  action: { label: string; run: () => void };
  children: ReactNode;
}

/** A bar above the last output that says what happened to this session and what to do about it. */
export const PaneState = ({ busy, action, children }: PaneStateProps) => (
  <div className="offline-bar" role="status" data-testid="pane-state">
    <span className="state-slot" aria-hidden>
      <i className={busy ? "spinner" : "dot"} data-off />
    </span>
    <p>{children}</p>
    <button type="button" className="button" data-kind="ghost" onClick={action.run}>{action.label}</button>
  </div>
);
