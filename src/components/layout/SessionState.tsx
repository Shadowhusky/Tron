import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
import { placeOf } from "../../services/appSessions";
import { untilIs, whenIs } from "../../features/limits/words";
import { useWaiting } from "../../services/waiting";
import { formatElapsed } from "../../utils/agentStatusDisplay";

export function SessionSpinner({ sessionId }: { sessionId: string }) {
  const status = useStatuses().get(sessionId);
  return (
    <span className="session-state" aria-hidden>
      {status?.active && !status.permission && <i className="spinner" />}
    </span>
  );
}

export function SessionNote({ sessionId }: { sessionId: string }) {
  const { sessions } = useLayout();
  const status = useStatuses().get(sessionId);
  const waits = useWaiting()[sessionId];
  const { disconnected: lost, from } = sessions.get(sessionId) ?? {};
  if (status?.permission) return <span className="needs-you">Needs you</span>;
  if (lost) return <span data-soon={(lost.connecting && !lost.error) || undefined}>{lost.connecting ? "Connecting" : "Offline"}</span>;
  if (status?.active && status.elapsedSeconds) return <span>{formatElapsed(status.elapsedSeconds)}</span>;
  if (waits) return <span title={`Goes on ${whenIs(waits)}`}>{untilIs(waits)}</span>;
  // Somebody has begun it there.
  if (from) return <span>{placeOf(from)}</span>;
  return null;
}
