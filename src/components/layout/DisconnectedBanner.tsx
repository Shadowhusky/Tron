import { useSyncExternalStore } from "react";
import type { TerminalSession } from "../../types";

interface DisconnectedBannerProps {
  state: NonNullable<TerminalSession["disconnected"]>;
  label: string;
  /** Lost panes in all sessions. */
  disconnectedCount: number;
  onReconnect: () => void;
  onReconnectAll: () => void;
}

const often = (redraw: () => void) => {
  const timer = setInterval(redraw, 250);
  return () => clearInterval(timer);
};
const never = () => () => {};

/** Whole seconds until then, or 0 once it is due. */
const useSecondsTo = (time = 0) =>
  useSyncExternalStore(time ? often : never, () => Math.max(0, Math.ceil((time - Date.now()) / 1000)));

/** For a pane that cannot reach its machine. Its height never changes. */
export function DisconnectedBanner({ state, label, disconnectedCount, onReconnect, onReconnectAll }: DisconnectedBannerProps) {
  const { connecting, manualOnly, signIn, error, goesOn } = state;
  const seconds = useSecondsTo(connecting ? 0 : state.retryAt);
  const offline = goesOn ? "Offline. What runs there goes on." : "Offline.";
  const text = connecting
    ? `Reconnecting to ${label}`
    : signIn
      ? `${offline} Sign in again to go on.`
      : manualOnly
        ? `${offline} ${error ?? ""}`
        : `${offline} ${seconds ? `Trying again in ${seconds} s` : "Trying again"}`;

  return (
    <div className="offline-bar" data-soon={(connecting && !error) || undefined} data-testid="disconnected-banner">
      <span className="state-slot" aria-hidden>
        <i className={connecting ? "spinner" : "dot"} data-off />
      </span>
      <p role="status" aria-live={seconds ? "off" : "polite"} title={error ?? `${label} is offline`}>{text}</p>
      <button type="button" className="button" data-kind="ghost" disabled={connecting} onClick={onReconnect}>
        {signIn ? "Sign in" : "Reconnect"}
      </button>
      {disconnectedCount > 1 && (
        <button type="button" className="button" data-kind="ghost" onClick={onReconnectAll}>
          Reconnect all {disconnectedCount}
        </button>
      )}
    </div>
  );
}
