import type { MouseEvent } from "react";
import { useStatuses } from "../../contexts/MachineContext";
import { useRunningPage } from "../../services/blocks";

/** The page of the server that runs in a terminal, with the ways to open it. An agent only writes about pages. */
export function PageChip({ sessionId }: { sessionId: string }) {
  const url = useRunningPage(sessionId);
  const isAgents = useStatuses().has(sessionId);
  if (!url || isAgents) return null;
  const offer = ({ currentTarget }: MouseEvent) => {
    const { left, bottom } = currentTarget.getBoundingClientRect();
    window.dispatchEvent(new CustomEvent("tron:linkClicked", { detail: { url, sessionId, x: left, y: bottom + 4 } }));
  };
  return (
    <button type="button" className="pane-count" data-testid="running-page" aria-haspopup="menu" title={`Open ${url}`} onClick={offer}>
      {new URL(url).host}
    </button>
  );
}
