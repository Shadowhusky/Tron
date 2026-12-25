import { useQuery } from "@tanstack/react-query";
import type { TerminalSession } from "../types";
import { isHere } from "../utils/machines";
import { abbreviateHome } from "../utils/platform";

// The shell may use a custom home directory, e.g. on a mounted volume.
// Keep the absolute path in session state for the terminal and agent.
export function useDisplayCwd(session?: TerminalSession) {
  const local = isHere(session);
  const { data: home } = useQuery({
    queryKey: ["local-home-directory"],
    enabled: local,
    staleTime: Infinity,
    queryFn: async () => {
      const paths = await window.electron?.ipcRenderer?.invoke(
        "config.getSystemPaths",
      );
      return typeof paths?.home === "string" ? (paths.home as string) : null;
    },
  });
  const cwd = session?.cwd || "~";
  if (!local || !home) return abbreviateHome(cwd);
  if (cwd === home) return "~";
  if (cwd.startsWith(home + "/") || cwd.startsWith(home + "\\"))
    return "~" + cwd.slice(home.length);
  return cwd;
}
