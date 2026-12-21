import type { ResolvedTheme } from "../../../contexts/ThemeContext";
import type { SSHConnectionStatus } from "../../../types";

interface SSHStatusBadgeProps {
  status: SSHConnectionStatus;
  label: string;
  resolvedTheme?: ResolvedTheme;
  onReconnect?: () => void;
}

/** Says nothing while the machine is there. */
export default function SSHStatusBadge({ status, label, onReconnect }: SSHStatusBadgeProps) {
  if (status === "connected") return null;
  if (status === "disconnected")
    return (
      <button type="button" className="head-button" title={`${label} is offline`} onClick={onReconnect}>
        <i className="dot" data-off aria-hidden />
        {onReconnect ? "Reconnect" : "Offline"}
      </button>
    );
  return (
    <span className="head-button" role="status">
      <i className="spinner" aria-hidden />
      {status === "connecting" ? "Connecting" : "Reconnecting"}
    </span>
  );
}
