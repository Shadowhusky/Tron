import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
import { noteOfNoShell, placeOf } from "../../services/appSessions";
import { useNews } from "../../services/news";
import { untilIs, whenIs } from "../../features/limits/words";
import { useWaiting } from "../../services/waiting";
import { formatElapsed } from "../../utils/agentStatusDisplay";

/** Left of the name: an agent works there, or something has ended that nobody has seen yet. */
export function SessionSign({ sessionId, works }: { sessionId: string; works?: boolean }) {
  const status = useStatuses().get(sessionId);
  const isNew = useNews().has(sessionId);
  const isBusy = works ?? (status?.active && !status.permission);
  return (
    <span className="session-state">
      {isBusy ? <i className="spinner" aria-hidden /> : isNew && <i className="dot" role="img" aria-label="New" />}
    </span>
  );
}

export function SessionNote({ sessionId }: { sessionId: string }) {
  const { sessions } = useLayout();
  const status = useStatuses().get(sessionId);
  const waits = useWaiting()[sessionId];
  const { disconnected: lost, noShell, from } = sessions.get(sessionId) ?? {};
  if (status?.permission) return <span className="needs-you">Needs you</span>;
  if (lost) return <span data-soon={(lost.connecting && !lost.error) || undefined}>{lost.connecting ? "Connecting" : "Offline"}</span>;
  if (noShell) return <span>{noteOfNoShell(noShell)}</span>;
  if (status?.active && status.elapsedSeconds) return <span>{formatElapsed(status.elapsedSeconds)}</span>;
  if (waits) return <span title={`Goes on ${whenIs(waits)}`}>{untilIs(waits)}</span>;
  // Somebody has begun it there.
  if (from) return <span>{placeOf(from)}</span>;
  return null;
}
