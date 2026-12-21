import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { IPC } from "../../constants/ipc";

export interface Device {
  id: string;
  name: string;
  kind: "phone" | "tablet" | "computer" | "tron";
  seen: number;
  isHere: boolean;
  /** The browser that shows this page. */
  isAsking: boolean;
  /** Terminals it has open on this computer. */
  sessions: number;
}

export interface Invitation {
  code: string;
  until: number;
  addresses: string[];
}

export interface Joined {
  id: string;
  name: string;
}

export const askDevices = <T,>(channel: string, data?: unknown) => window.electron.ipcRenderer.invoke(channel, data) as Promise<T>;

/** Says when a device was let in or removed. */
export const onDevicesChanged = (heard: (joined?: Joined) => void) =>
  window.electron.ipcRenderer.on(IPC.DEVICES_CHANGED, (data?: { joined?: Joined }) => heard(data?.joined));

let watching = 0;
/** While the list or a code is on screen, a new device shows there and needs no notice. */
export function watchJoins() {
  watching++;
  return () => void watching--;
}
export const isWatchingJoins = () => watching > 0;

/** The devices that may use this computer, while its server runs. */
export function useDevices(running: boolean) {
  const client = useQueryClient();
  useEffect(() => onDevicesChanged(() => void client.invalidateQueries({ queryKey: ["devices"] })), [client]);
  return useQuery({
    queryKey: ["devices"],
    queryFn: () => askDevices<Device[]>(IPC.DEVICES_LIST),
    enabled: running,
    retry: false,
    refetchInterval: 15_000,
  });
}
