import type { ReactNode } from "react";

interface TroubleProps {
  title?: string;
  children: ReactNode;
  /** The first one is what usually helps. */
  actions: { label: string; run: () => void }[];
}

/** Takes the place of something that could not be drawn. */
export const Trouble = ({ title, children, actions }: TroubleProps) => (
  <div className="trouble" role="alert">
    {title && <h1>{title}</h1>}
    <p>{children}</p>
    <div>
      {actions.map(({ label, run }, i) => (
        <button key={label} type="button" className="button" data-kind={i ? "ghost" : undefined} onClick={run}>{label}</button>
      ))}
    </div>
  </div>
);
