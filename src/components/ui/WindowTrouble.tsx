import { STORAGE_KEYS } from "../../constants/storage";
import { Trouble } from "./Trouble";

/** Opens the next window without the sessions that were open, as "Exit Without Saving" does. Settings stay. */
async function startEmpty() {
  localStorage.removeItem(STORAGE_KEYS.LAYOUT);
  await window.electron?.ipcRenderer?.writeSessions?.({ _discardLayout: true })?.catch?.(() => {});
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
