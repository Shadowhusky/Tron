import { useEffect, useState } from "react";
import { IPC } from "../../constants/ipc";
import { cleanConnectError } from "../../utils/reconnect";

type State = Awaited<ReturnType<typeof window.electron.ipcRenderer.getUpdateStatus>>;

const UNKNOWN: State = { status: "idle", updateInfo: null, downloadProgress: null, lastError: null };
const OFFLINE = /ERR_(INTERNET|NETWORK|NAME|CONNECTION|ADDRESS|PROXY)|ENOTFOUND|ETIMEDOUT|ECONN|EAI_AGAIN/;

const explain = (error: string | null) =>
  !error ? ""
  : OFFLINE.test(error) ? "Check your connection to the internet."
  : cleanConnectError(error).split("\n")[0].slice(0, 140);

/** Where the desktop app stands with its updates, and the next step it can take. */
export function useUpdater() {
  const ipc = window.electron.ipcRenderer;
  const [version, setVersion] = useState("");
  const [state, setState] = useState(UNKNOWN);
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    ipc.getAppVersion().then(setVersion, () => {});
    ipc.getUpdateStatus().then(setState, () => {});
    return ipc.on(IPC.UPDATER_STATUS, (news: Partial<State>) => setState((now) => ({ ...now, ...news })));
  }, [ipc]);

  const { status, updateInfo, downloadProgress, lastError } = state;
  const failed = (error: unknown) =>
    setState((now) => ({ ...now, status: "error", lastError: error instanceof Error ? error.message : null }));

  const check = async () => {
    setAsked(true);
    // Brings the update dialog back if it was put off earlier.
    window.dispatchEvent(new Event("tron:manual-update-check"));
    await ipc.checkForUpdates().catch(failed);
    setAsked(false);
  };
  const download = () => {
    setState((now) => ({ ...now, status: "downloading", downloadProgress: null }));
    ipc.downloadUpdate().catch(failed);
  };
  const restart = () => {
    setState((now) => ({ ...now, status: "installing" }));
    ipc.quitAndInstall().catch(failed);
  };

  return {
    version,
    next: updateInfo?.version ?? "",
    status: asked && status !== "available" ? "checking" : status,
    progress: downloadProgress,
    /** It broke off while downloading, not while looking. */
    brokeOff: status === "error" && !!downloadProgress,
    reason: explain(lastError),
    check,
    download,
    restart,
  };
}
