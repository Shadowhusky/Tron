import type { ReactNode } from "react";
import { Ban, Check } from "lucide-react";
import type { State } from "../../../shared/checks.cjs";

/** Only what goes on turns. What waits, for a machine or for a yes, stands still. */
const SIGNS: Record<State, ReactNode> = {
  failed: <i className="dot" data-failed />,
  runs: <i className="spinner" />,
  waits: <i className="dot" data-off />,
  asks: <i className="dot" data-off />,
  cancelled: <Ban />,
  passed: <Check />,
  skipped: <Check />,
};

/** How the checks go, in the place that says it for everything. */
export function ChecksSign({ state }: { state: State }) {
  return <span className="state-slot" aria-hidden>{SIGNS[state]}</span>;
}
