import { IPC } from "../constants/ipc";
import type { SyncTab } from "../types";

export async function readSavedTabs(): Promise<SyncTab[]> {
  const saved = await window.electron.ipcRenderer.invoke(IPC.SYNC_TABS_READ);
  return Array.isArray(saved) ? saved : [];
}

/** Changes the list as it is on disk now, so that another window's changes stay. */
export async function editSavedTabs(change: (saved: SyncTab[]) => SyncTab[]) {
  if (!(await window.electron.ipcRenderer.invoke(IPC.SYNC_TABS_WRITE, change(await readSavedTabs()))))
    throw new Error("Could not save. Check that Tron can write to its folder.");
}
