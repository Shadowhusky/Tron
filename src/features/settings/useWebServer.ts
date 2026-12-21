import { useEffect, useRef, useState } from "react";
import { useConfig } from "../../contexts/ConfigContext";
import type { WebServerConfig } from "../../types";

type Status = Awaited<ReturnType<typeof window.electron.ipcRenderer.getWebServerStatus>>;

const POLL_MS = 3000;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export const portIsFree = async (port: number) => (await window.electron.ipcRenderer.checkPort(port)).available;

/** The web server inside the desktop app, and what it was told to do. */
export function useWebServer() {
  const ipc = window.electron.ipcRenderer;
  const { config, updateConfig } = useConfig();
  const wanted: WebServerConfig = { enabled: true, port: 3888, expose: true, ...config.webServer };
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  /** Settings that wait for a yes, because another program holds the port. */
  const [taken, setTaken] = useState<WebServerConfig | null>(null);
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
      if (next.enabled && !ours && !(await portIsFree(next.port))) {
        if (!stopOther) return setTaken(next);
        await ipc.invoke("webServer.killPort", next.port);
        for (let i = 0; i < 8 && !(await portIsFree(next.port)); i++) await wait(250);
      }
      updateConfig({ webServer: next });
      if (now.running) await ipc.stopWebServer();
      if (next.enabled) await ipc.startWebServer(next.port, next.expose);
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

  return { wanted, status, busy, taken, apply, leaveIt: () => setTaken(null) };
}
