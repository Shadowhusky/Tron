import { useState, type ReactNode } from "react";

interface PaneStateProps {
  busy?: boolean;
  /** Each time somebody tries what this line speaks against, it comes forward. */
  tries?: number;
  /** While it takes its time the wheel turns. */
  action?: { label: string; run: () => unknown };
  children: ReactNode;
}

/** One line that says what happened to this session and what to do about it. */
export function PaneState({ busy, tries = 0, action, children }: PaneStateProps) {
  const [acts, setActs] = useState(false);
  const act = async () => {
    setActs(true);
    await action!.run();
    setActs(false);
  };
  return (
    <div key={tries} className="offline-bar" role="status" data-tried={!!tries || undefined} data-testid="pane-state">
      <span className="state-slot" aria-hidden>
        <i className={busy || acts ? "spinner" : "dot"} data-off />
      </span>
      <p>{children}</p>
      {action && <button type="button" className="button" data-kind="ghost" disabled={acts} onClick={() => void act()}>{action.label}</button>}
    </div>
  );
}
