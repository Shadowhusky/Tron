import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { IPC } from "../../constants/ipc";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useKeychain } from "../../hooks/useKeychain";
import { isElectronApp, isTouchDevice } from "../../utils/platform";
import { useKeyboard } from "../../hooks/useAppHeight";
import { useCallsOffer } from "../calls/useCallsOffer";
import { useHomeOffer } from "../calls/useHomeOffer";
import { useLimits } from "../limits/useLimits";
import { useUpdateNotices } from "../updates/useUpdateNotices";
import { isWatchingJoins, onDevicesChanged, type Joined } from "./useDevices";
import { webServerOf } from "./useWebServer";

export interface TronNotice {
  id: string;
  name: string;
  text: string;
  kind: string;
  onOpen?: () => void;
  onDismiss: () => void;
  action?: { label: string; run: () => void };
  /** The text is a number that goes up, which nobody wants to hear read out. */
  counts?: boolean;
}

const fileName = (kept: string) => kept.split(/[\\/]/).pop()!.replace(/\.broken-[\d-T]+$/, "");

/** What Tron itself has to say: who came in, what changed with this version, and what it could not read. */
export function useTronNotices(mayOffer: boolean): TronNotice[] {
  const { config, isLoaded, updateConfig } = useConfig();
  const { openSettingsTab } = useLayout();
  const keychain = useKeychain();
  const versions = useUpdateNotices();
  const [gone, setGone] = useState<string[]>([]);
  const [joined, setJoined] = useState<Joined[]>([]);
  const { data: broken = [] } = useQuery({
    queryKey: ["broken-files"],
    queryFn: () => window.electron.ipcRenderer.invoke(IPC.STORAGE_BROKEN) as Promise<string[]>,
    staleTime: Infinity,
    retry: false,
  });

  useEffect(() => onDevicesChanged((device) => device && !isWatchingJoins() && setJoined((now) => [...now, device])), []);

  const home = useHomeOffer();
  const calls = useCallsOffer();
  // An offer can wait until nobody types and nothing else is there to read, for a phone has no room for both.
  const isTyping = useKeyboard() > 0;
  const offer = mayOffer && !isTyping ? (home ?? calls) : null;
  const limits = useLimits();
  const app = isElectronApp();
  const server = webServerOf(config);
  const hide = (id: string) => setGone((now) => [...now, id]);
  const remote = () => openSettingsTab("remote-access");
  const notices: TronNotice[] = [];

  if (app && isLoaded && server.enabled && !server.signInTold) {
    const told = () => updateConfig({ webServer: { ...server, signInTold: true } });
    notices.push({
      id: "sign-in",
      name: "Remote access",
      text: "Devices sign in with a code now",
      kind: "devices",
      onOpen: () => (told(), remote()),
      onDismiss: told,
    });
  }
  if (offer) notices.push(offer);
  for (const device of joined) {
    const forget = () => setJoined((now) => now.filter((one) => one !== device));
    notices.push({
      id: `joined-${device.id}`,
      name: device.name,
      text: "Can use this computer now",
      kind: "devices",
      onOpen: () => (forget(), remote()),
      onDismiss: forget,
    });
  }
  for (const kept of broken) {
    notices.push({
      id: kept,
      name: fileName(kept),
      text: "Could not be read, so it was set aside",
      kind: "failed",
      onOpen: app ? () => void window.electron.ipcRenderer.showItemInFolder(kept) : undefined,
      onDismiss: () => hide(kept),
    });
  }
  // The box of the session in front says so on a phone.
  for (const limit of isTouchDevice() ? [] : limits) {
    if (!limit.goesOn) notices.push({ id: limit.id, name: limit.name, text: limit.text, kind: "limit", onDismiss: () => hide(limit.id), action: { label: limit.label, run: limit.act } });
  }
  if (keychain?.locked) {
    notices.push({
      id: "locked",
      name: "Saved keys",
      text: "Some did not open. Enter them again",
      kind: "failed",
      onOpen: () => openSettingsTab("models"),
      onDismiss: () => hide("locked"),
    });
  }
  return [...notices.filter((notice) => !gone.includes(notice.id)), ...versions];
}
