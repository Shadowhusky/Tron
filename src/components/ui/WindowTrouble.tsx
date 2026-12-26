import { IPC } from "../../constants/ipc";
import { STORAGE_KEYS } from "../../constants/storage";
import { memory } from "../../services/memory";
import { startOver } from "../../services/page";
import { isElectronApp } from "../../utils/platform";
import { Trouble } from "./Trouble";

/** Ends the open sessions and starts without them. Settings stay. */
async function startEmpty() {
  const ipc = window.electron?.ipcRenderer;
  const layout = memory.get(STORAGE_KEYS.LAYOUT) ?? "";
  for (const [, id] of layout.matchAll(/"sessionId":"([^"]+)"/g)) ipc?.send(IPC.TERMINAL_CLOSE, id);
  if (isElectronApp()) {
    memory.drop(STORAGE_KEYS.LAYOUT);
    await ipc?.writeSessions?.({ _discardLayout: true })?.catch?.(() => {});
  } else startOver();
  window.location.reload();
}

/** The whole window could not be drawn. It works without the providers, since one of them may be what failed. */
export const WindowTrouble = () => (
  <div className="window-trouble">
    <Trouble
      title="Tron ran into a problem"
      actions={[
        { label: "Reload", run: () => window.location.reload() },
        { label: "Open an empty window", run: () => void startEmpty() },
      ]}
    >
      Reloading usually fixes it. If it happens again, open an empty window: your settings stay, the sessions that were open are closed.
    </Trouble>
  </div>
);
