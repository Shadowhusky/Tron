import { IPC } from "../../../constants/ipc";
import type { Disk, Lead } from "./files";

type Entry = { name: string; isDirectory: boolean };
type Answer = { success: boolean; error?: string; found?: (Lead | null)[]; top?: string; files?: string[]; later?: boolean; contents?: Entry[] };

const PLAIN_NAMES = 20;

/** An older Tron on another computer can only list folders. That is enough to follow a text, one folder after the other. */
export async function followByLists(list: (folder: string) => Promise<Entry[] | null>, folders: string[], asks: { folder: number; text: string }[]): Promise<(Lead | null)[]> {
  const listed = new Map<string, Promise<Entry[] | null>>();
  const entriesOf = (folder: string) => {
    if (!listed.has(folder)) listed.set(folder, list(folder).catch(() => null));
    return listed.get(folder)!;
  };
  return Promise.all(
    asks.map(async ({ folder, text }) => {
      let at = folders[folder];
      let used = 0;
      for (;;) {
        const entries = await entriesOf(at);
        if (!entries) return null;
        const rest = text.slice(used);
        const slash = rest.search(/[\\/]/);
        const name = slash < 0 ? null : rest.slice(0, slash);
        if (name === "" || name === "." || entries.some((entry) => entry.isDirectory && entry.name === name)) {
          if (name && name !== ".") at = `${at.replace(/\/$/, "")}/${name}`;
          used += slash + 1;
          continue;
        }
        const stub = rest.split(/…|\.{3}/, 1)[0].trimEnd();
        const names = entries.filter((entry) => rest.startsWith(entry.name) || (!!stub && entry.name.startsWith(stub))).sort((a, b) => b.name.length - a.name.length);
        return used || names.length ? { folder: at, used, names: names.slice(0, PLAIN_NAMES) } : null;
      }
    }),
  );
}

/** The files that a session can reach: on this computer, on another one that runs Tron, or over SSH. */
export function diskOf(sessionId: string, isSsh: () => boolean): Disk {
  let isOld = false;
  const ask = async (channel: string, data: object) => {
    const answer = (await window.electron!.ipcRenderer.invoke(channel, { sessionId, ssh: isSsh(), ...data })) as Answer;
    if (!answer?.success) throw new Error(answer?.error);
    return answer;
  };
  const list = async (dirPath: string) => (await ask(IPC.FILE_LIST, { dirPath })).contents ?? null;
  return {
    async follow(folders, asks) {
      if (!isOld) {
        try {
          return (await ask(IPC.FILE_FOLLOW, { folders, asks })).found ?? [];
        } catch (error) {
          if (!/unknown channel|not allowed|no handler/i.test(String(error))) throw error;
          isOld = true;
        }
      }
      return followByLists(list, folders, asks);
    },
    async named(folder, names) {
      if (isOld) return { top: "", files: [] };
      const { top = "", files = [], later } = await ask(IPC.FILE_NAMED, { folder, names });
      return { top, files, later };
    },
  };
}
