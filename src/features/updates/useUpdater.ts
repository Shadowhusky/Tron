import { useEffect, useState, useSyncExternalStore } from "react";
import { IPC } from "../../constants/ipc";
import { useStatuses } from "../../contexts/MachineContext";
import { isElectronApp } from "../../utils/platform";
import { cleanConnectError } from "../../utils/reconnect";

type State = Awaited<ReturnType<typeof window.electron.ipcRenderer.getUpdateStatus>>;

const UNKNOWN: State = { status: "idle", updateInfo: null, downloadProgress: null, failed: null, lastError: null };
const OFFLINE = /ERR_(INTERNET|NETWORK|NAME|CONNECTION|ADDRESS|PROXY)|ENOTFOUND|ETIMEDOUT|ECONN|EAI_AGAIN/;

const WENT_WRONG = {
  checking: "Could not check for updates.",
  downloading: "The download stopped.",
  installing: "The update could not be installed.",
};

const explain = (error: string | null) =>
  !error ? ""
  : OFFLINE.test(error) ? "Check your connection to the internet."
  : cleanConnectError(error).split("\n")[0].slice(0, 140);

/** "Check for updates" also brings back what was put off. */
export const MANUAL_CHECK = "tron:manual-update-check";

/** "1.13" for 1.13.0, and 1.13.1 as it is. */
export const shortVersion = (version: string) => version.replace(/^(\d+\.\d+)\.0$/, "$1");

/** Somebody has asked for the restart while an agent was working. */
let waits = false;
const watchers = new Set<() => void>();
const watchWaiting = (tell: () => void) => {
  watchers.add(tell);
  return () => void watchers.delete(tell);
};
export function waitForAgents(on: boolean) {
  waits = on;
  watchers.forEach((tell) => tell());
}

/** First the agents have to finish, and then nobody may be typing. */
export const restartsWhen = (agents: number) =>
  !agents ? "Restarts when you pause" : `Restarts when ${agents > 1 ? `${agents} agents are` : "the agent is"} done`;

/** Where the desktop app stands with its updates, and the next step it can take. A browser has none. */
export function useUpdater() {
  const [version, setVersion] = useState("");
  const [state, setState] = useState(UNKNOWN);
  const working = [...useStatuses().values()].filter(({ active }) => active).length;
  const isWaiting = useSyncExternalStore(watchWaiting, () => waits);

  useEffect(() => {
    if (!isElectronApp()) return;
    const ipc = window.electron.ipcRenderer;
    ipc.getAppVersion().then(setVersion, () => {});
    ipc.getUpdateStatus().then(setState, () => {});
    return ipc.on(IPC.UPDATER_STATUS, setState);
  }, []);

  const { status, updateInfo, downloadProgress, failed, lastError } = state;
  return {
    version: shortVersion(version),
    next: shortVersion(updateInfo?.version ?? ""),
    notes: updateInfo?.releaseNotes ?? "",
    status,
    /** How many agents have to finish before the restart that somebody has asked for. Null when nobody has. */
    waitsFor: isWaiting && status === "downloaded" ? working : null,
    progress: downloadProgress,
    failed,
    problem: status === "error" && failed ? WENT_WRONG[failed] : "",
    reason: explain(lastError),
    check: () => {
      window.dispatchEvent(new Event(MANUAL_CHECK));
      void window.electron.ipcRenderer.checkForUpdates();
    },
    download: () => void window.electron.ipcRenderer.downloadUpdate(),
    /** At once, or when the agents that work are done. Asked for a second time it does not wait for them. */
    restart: () => {
      const isFirst = working > 0 && !isWaiting;
      waitForAgents(isFirst);
      if (!isFirst) void window.electron.ipcRenderer.quitAndInstall();
    },
  };
}
