import { useEffect, useState } from "react";
import { IPC } from "../../constants/ipc";
import { useHistory } from "../../contexts/HistoryContext";
import { useMachines } from "../../contexts/MachineContext";
import { useHandler } from "../../hooks/useHandler";
import type { Block } from "../../services/blocks";
import { getRemoteConnection } from "../../services/remote-bridge";
import { findFix } from "./fix";
import { shellHistory } from "./programs";

/** After this the offer stands, so it is never swapped for another one. */
const PATIENCE = 1000;

/** What the command that failed should have been. Null when that takes a model, undefined until it is known. */
export function useFix(sessionId: string, failed: Block | null): string | null | undefined {
  const { history } = useHistory();
  const { machineOf } = useMachines();
  const [fix, setFix] = useState<{ after: string; line: string | null } | null>(null);

  const find = useHandler(async (block: Block) => {
    const ipc = window.electron?.ipcRenderer;
    if (!ipc) return null;
    return findFix(block, {
      earlier: [...history, ...(await shellHistory())],
      here: machineOf(sessionId).kind === "local",
      home: async () => (await (getRemoteConnection(sessionId) ?? ipc).invoke(IPC.CONFIG_GET_SYSTEM_PATHS))?.home,
      exists: (command) => ipc.invoke(IPC.TERMINAL_CHECK_COMMAND, { command, sessionId }),
      list: async (dirPath) => (await ipc.invoke("file.listDir", { dirPath, sessionId }))?.contents ?? null,
    });
  });

  useEffect(() => {
    if (!failed) return;
    let waiting = true;
    const settle = (line: string | null) => {
      if (waiting) setFix({ after: failed.id, line });
      waiting = false;
    };
    const timer = setTimeout(settle, PATIENCE, null);
    find(failed).then(settle, () => settle(null));
    return () => {
      waiting = false;
      clearTimeout(timer);
    };
  }, [failed, find]);

  return failed && fix?.after === failed.id ? fix.line : undefined;
}
