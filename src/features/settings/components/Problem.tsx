import type { ReactNode } from "react";

interface ProblemProps {
  children: ReactNode;
  /** What may help. Left out where the button beside it does the same. */
  onAgain?: () => void;
}

/** Something in the settings could not be read or done. */
export const Problem = ({ children, onAgain }: ProblemProps) => (
  <p className="settings-problem" role="alert">
    <i className="problem" aria-hidden />
    <span>{children}</span>
    {onAgain && <button type="button" className="button" data-kind="ghost" onClick={onAgain}>Try again</button>}
  </p>
);
