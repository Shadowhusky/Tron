import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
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
  const lost = sessions.get(sessionId)?.disconnected;
  if (status?.permission) return <span className="needs-you">Needs you</span>;
  if (lost) return <span data-soon={(lost.connecting && !lost.error) || undefined}>{lost.connecting ? "Connecting" : "Offline"}</span>;
  if (status?.active && status.elapsedSeconds) return <span>{formatElapsed(status.elapsedSeconds)}</span>;
  return null;
}
