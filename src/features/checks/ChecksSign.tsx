import { Check } from "lucide-react";
import type { State } from "../../../shared/checks.cjs";

/** How the checks go, in the place that says it for everything. */
export function ChecksSign({ state }: { state: State }) {
  return <span className="state-slot" aria-hidden>{state === "failed" ? <i className="dot" data-failed /> : state === "runs" || state === "waits" ? <i className="spinner" /> : <Check />}</span>;
}
