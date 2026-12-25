import { useEffect, useRef, useState } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import type { TronConfig, WebServerConfig } from "../../types";

type Status = Awaited<ReturnType<typeof window.electron.ipcRenderer.getWebServerStatus>>;

const POLL_MS = 3000;

const askPort = (port: number) => window.electron.ipcRenderer.checkPort(port);
export const portIsFree = async (port: number) => (await askPort(port)).available;

/** Settings from before 1.12.1 have none, and it was on then. */
export const webServerOf = ({ webServer }: TronConfig): WebServerConfig => ({ enabled: true, port: 3888, expose: true, ...webServer });

/** The web server inside the desktop app, and what it was told to do. */
export function useWebServer() {
  const ipc = window.electron.ipcRenderer;
  const { config, updateConfig } = useConfig();
  const wanted = webServerOf(config);
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  /** Settings that wait for a yes, because another program holds the port. */
  const [taken, setTaken] = useState<{ next: WebServerConfig; by?: string } | null>(null);
  const work = useRef(Promise.resolve());

  const look = () => ipc.getWebServerStatus().then(setStatus, () => {});
  useEffect(() => {
    void look();
    const timer = setInterval(look, POLL_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (next: WebServerConfig, stopOther: boolean) => {
    setBusy(true);
    try {
      const now = await ipc.getWebServerStatus();
      const ours = now.running && now.port === next.port;
      if (next.enabled && !ours) {
        const { available, by } = await askPort(next.port);
        if (!available && !stopOther) return setTaken({ next, by });
        if (!available) await ipc.invoke("webServer.killPort", next.port);
      }
      updateConfig({ webServer: { ...next, signInTold: true } });
      if (now.running) await ipc.stopWebServer();
      if (next.enabled) await ipc.startWebServer(next.port, next.expose, next.https);
    } finally {
      await look();
      setBusy(false);
    }
  };

  /** One change after the other, so the last one decides. */
  const apply = (next: WebServerConfig, stopOther = false) => {
    setTaken(null);
    work.current = work.current.then(() => run(next, stopOther)).catch(() => {});
    return work.current;
  };

  const stayAwake = (staysAwake: boolean) => updateConfig({ webServer: { ...wanted, staysAwake } });

  return { wanted, status, busy, taken, apply, stayAwake, leaveIt: () => setTaken(null) };
}
