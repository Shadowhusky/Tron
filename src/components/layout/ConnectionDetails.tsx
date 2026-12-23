import { useSyncExternalStore } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Wifi, WifiOff } from "lucide-react";
import { getHostName } from "../../services/mode";
import {
  isServerConnected,
  linkDetails,
  networkLatency,
  onConnectionChange,
  reconnectNow,
  watchLatency,
} from "../../services/ws-bridge";
import { fadesOut } from "../../utils/glide";

/** How the browser and the computer running Tron are getting along. */
export default function ConnectionDetails({ compact }: { compact: boolean }) {
  const online = useSyncExternalStore(onConnectionChange, isServerConnected);
  const latency = useSyncExternalStore(watchLatency, networkLatency);
  const { attempts, connectedSince } = linkDetails();
  const host = getHostName() || "Tron";
  const speed = latency === null ? "Measuring" : `${latency} ms`;
  return (
    <Popover.Root>
      <Popover.Trigger className="head-button" aria-label="Web connection details" title="Web connection details">
        {online ? <Wifi aria-hidden /> : <WifiOff aria-hidden />}
        {!compact && <span className="link-speed">{!online ? "Offline" : latency === null ? "" : speed}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content ref={fadesOut} className="menu link-info tron-pop" side="top" align="end" sideOffset={8} collisionPadding={8} aria-label="Web connection">
          <b>{online ? `Connected to ${host}` : `Reconnecting to ${host}`}</b>
          <dl>
            <dt>Address</dt>
            <dd className="font-mono">{location.host}</dd>
            <dt>Encrypted</dt>
            <dd>{location.protocol === "https:" ? "Yes, https" : "No, http"}</dd>
            <dt>Round trip</dt>
            <dd>{online ? speed : "None"}</dd>
            <dt>{online ? "Connected since" : "Attempts"}</dt>
            <dd>{online ? new Date(connectedSince).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : attempts}</dd>
          </dl>
          <button type="button" className="button" onClick={reconnectNow}>{online ? "Measure again" : "Try now"}</button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
