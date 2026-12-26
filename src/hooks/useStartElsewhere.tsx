import { useState } from "react";
import { onDemand } from "../components/ui/onDemand";
import { Once } from "../components/ui/Once";
import { useLayout } from "../contexts/LayoutContext";
import type { Agent } from "../services/pastConversations";
import { isElectronApp } from "../utils/platform";
import { useHandler } from "./useHandler";

const FolderPickerModal = onDemand(() => import("../components/ui/FolderPickerModal"));

/** Starts an agent in a folder that somebody chooses first: in the dialog of the system, or in a list of what is there. */
export function useStartElsewhere() {
  const { startAgent } = useLayout();
  const [agent, setAgent] = useState<Agent | null>(null);
  const choose = useHandler(async (agent: Agent) => {
    if (!isElectronApp()) return setAgent(agent);
    const folder = await window.electron?.ipcRenderer?.selectFolder?.();
    if (folder) void startAgent(folder, agent);
  });
  const dialog = (
    <Once when={!!agent}>
      <FolderPickerModal show={!!agent} onSelect={(folder) => agent && void startAgent(folder, agent)} onClose={() => setAgent(null)} />
    </Once>
  );
  return { choose, dialog };
}
