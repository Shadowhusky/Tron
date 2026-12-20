import * as Popover from "@radix-ui/react-popover";
import { useSyncExternalStore } from "react";
import { Activity, RefreshCw, WifiOff } from "lucide-react";
import {
  isServerConnected,
  onConnectionChange,
  networkLatency,
  watchLatency,
  reconnectNow,
  linkDetails,
} from "../../services/ws-bridge";

export default function ConnectionDetails({ compact }: { compact: boolean }) {
  const online = useSyncExternalStore(onConnectionChange, isServerConnected);
  const latency = useSyncExternalStore(watchLatency, networkLatency);
  const { attempts, connectedSince } = linkDetails();
  return (
    <Popover.Root>
      <Popover.Trigger
        className="connection-meter"
        aria-label="Web connection details"
        title="Web connection details"
        data-compact={compact}
      >
        {online ? <Activity size={15} /> : <WifiOff size={15} />}
        {!compact && (
          <span>{online && latency !== null ? latency + " ms" : "—"}</span>
        )}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="connection-details"
          side="top"
          align="end"
          sideOffset={9}
          collisionPadding={10}
          aria-label="Web connection"
        >
          <strong>{online ? "Connected to Tron" : "Reconnecting"}</strong>
          <p>{location.host}</p>
          <dl>
            <div>
              <dt>Transport</dt>
              <dd>
                {location.protocol === "https:"
                  ? "WSS · TLS"
                  : "WS · Unencrypted"}
              </dd>
            </div>
            <div>
              <dt>Round trip</dt>
              <dd>{latency === null ? "Waiting" : latency + " ms"}</dd>
            </div>
            <div>
              <dt>{online ? "Connected at" : "Retry attempts"}</dt>
              <dd>
                {online
                  ? new Date(connectedSince).toLocaleTimeString()
                  : attempts}
              </dd>
            </div>
          </dl>
          <button onClick={reconnectNow}>
            <RefreshCw size={14} />
            {online ? "Check latency" : "Retry now"}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
