import { useEffect, useState } from "react";
import { IPC } from "../../constants/ipc";
import { isGatewayMode, isSshOnly } from "../../services/mode";
import { extractFilename } from "../../utils/platform";

let known = "";

/** The account Tron runs under: who ssh signs in as when nobody is named. */
export function useAccount(): string {
  const [account, setAccount] = useState(known);
  useEffect(() => {
    if (known || isSshOnly() || isGatewayMode()) return;
    window.electron.ipcRenderer.invoke(IPC.CONFIG_GET_SYSTEM_PATHS).then(
      (paths: { home?: string } | null) => setAccount((known = extractFilename(paths?.home ?? ""))),
      () => {},
    );
  }, []);
  return account;
}
