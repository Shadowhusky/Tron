import { useSyncExternalStore } from "react";
import { getRemoteConnection, isRemoteSession } from "./remote-bridge";
import { isServerConnected, onConnectionChange } from "./ws-bridge";
import { isElectronApp } from "../utils/platform";

export function canSendInput(id?: string) {
  if (id && isRemoteSession(id))
    return !!getRemoteConnection(id)?.isConnected();
  return isElectronApp() || isServerConnected();
}
const noop = () => () => {};
export function useTerminalLink(id?: string) {
  const remote = id ? getRemoteConnection(id) : null;
  return useSyncExternalStore(
    remote
      ? (listener) => remote.onStateChange(listener)
      : isElectronApp()
        ? noop
        : onConnectionChange,
    () => canSendInput(id),
  );
}
