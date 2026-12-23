import { IPC } from "../constants/ipc";
import { extractFilename } from "./platform";

/** Opens a file or folder in the program it belongs to, or shows it in its folder. Says so when that is not possible. */
export async function openOutside(path: string, how: "open" | "show" = "open") {
  const problem: string | undefined = await window.electron?.ipcRenderer
    ?.invoke(how === "open" ? IPC.SHELL_OPEN_PATH : IPC.SHELL_SHOW_ITEM, path)
    .catch(() => "failed");
  if (!problem) return;
  const name = extractFilename(path) || path;
  const message = problem === "gone" ? `${name} is not there any more.` : `No program on this computer opens ${name}.`;
  window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message } }));
}
