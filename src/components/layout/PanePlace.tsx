import { memo, useEffect, useState } from "react";
import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { useDisplayCwd } from "../../hooks/useDisplayCwd";
import { usePortForwards } from "../../hooks/usePortForwards";
import { BranchMenu } from "../../features/changes/components/BranchMenu";
import { useCopyPlace } from "../../features/changes/copies";
import { useSummary } from "../../features/changes/look";
import { PortForwardsChip } from "../../features/ssh/components/PortForwardsChip";
import SSHStatusBadge from "../../features/ssh/components/SSHStatusBadge";
import type { SSHConnectionStatus } from "../../types";
import { typeLine } from "../../services/keys";
import { isHere, isOverSsh } from "../../utils/machines";
import { isElectronApp } from "../../utils/platform";
import { forwardOpensLocally } from "../../utils/portForward";
import { shellPath } from "../../utils/shellPaths";
import { onDemand } from "../ui/onDemand";
import { Once } from "../ui/Once";
import ConnectionDetails from "./ConnectionDetails";

const FolderPickerModal = onDemand(() => import("../ui/FolderPickerModal"));

/** Lets the Enter that closed a dialog pass before the shell gets a line. */
const SETTLE = 200;

/** The folder a session is in, which is also how to go to another, and the branch checked out there. */
export const PanePlace = memo(function PanePlace({ sessionId }: { sessionId: string }) {
  const { sessions, refreshCwd } = useLayout();
  const session = sessions.get(sessionId);
  const shown = useDisplayCwd(session);
  const copyOf = useCopyPlace(sessionId);
  const summary = useSummary(sessionId);
  const [read, setRead] = useState(summary);
  const [branch, setBranch] = useState(summary?.branch ?? "");
  const [picking, setPicking] = useState(false);
  const cwd = session?.cwd || "~";

  // The shell tells the branch at its prompt. An agent goes to another one, or to another folder, without a prompt.
  if (summary !== read) {
    setRead(summary);
    if (summary === null) setBranch("");
    else if (summary?.branch) setBranch(summary.branch);
  }

  useEffect(() => {
    const onBranch = (e: Event) => {
      const detail = (e as CustomEvent<{ sessionId: string; branch: string }>).detail;
      if (detail.sessionId === sessionId) setBranch(detail.branch);
    };
    window.addEventListener("tron:branch", onBranch);
    return () => window.removeEventListener("tron:branch", onBranch);
  }, [sessionId]);

  const go = (folder: string) =>
    setTimeout(() => {
      const path = shellPath(folder);
      if (!path) return;
      typeLine(sessionId, `cd ${path}`);
      setTimeout(() => refreshCwd(sessionId), 300);
    }, SETTLE);
  const pick = async () => {
    if (!isHere(session) || !isElectronApp()) return setPicking(true);
    const folder = await window.electron?.ipcRenderer?.selectFolder?.(cwd);
    if (folder) go(folder);
  };

  return (
    <>
      <button type="button" className="pane-path" data-testid="cwd-display" title={`${cwd}\nGo to another folder`} onClick={pick}>
        <bdi>{copyOf ?? shown}</bdi>
      </button>
      {isOverSsh(session) ? branch && <span title={`Branch ${branch}`}>{branch}</span> : <BranchMenu sessionId={sessionId} branch={branch} />}
      <Once when={picking}>
        <FolderPickerModal
          show={picking}
          initialPath={cwd}
          mode="directory"
          sessionId={sessionId}
          onSelect={go}
          onClose={() => setPicking(false)}
        />
      </Once>
    </>
  );
});

/** How the session reaches its machine. Says nothing about a terminal on this computer. */
export const PaneLinks = memo(function PaneLinks({ sessionId }: { sessionId: string }) {
  const { sessions, reconnectSSH } = useLayout();
  const session = sessions.get(sessionId);
  const ssh = !!session?.sshProfileId;
  const forwards = usePortForwards(sessionId, ssh);
  const [status, setStatus] = useState<SSHConnectionStatus>("connected");

  useEffect(() => {
    if (!ssh) return;
    return window.electron?.ipcRenderer?.on?.(IPC.SSH_STATUS_CHANGE, (data: { sessionId: string; status: SSHConnectionStatus }) => {
      if (data.sessionId === sessionId) setStatus(data.status);
    });
  }, [sessionId, ssh]);

  return (
    <>
      {ssh && (
        <>
          {!session.disconnected && <SSHStatusBadge status={status} label={session.title || "SSH"} onReconnect={() => reconnectSSH(sessionId)} />}
          <PortForwardsChip
            sessionId={sessionId}
            forwards={forwards}
            canOpenLocally={forwardOpensLocally({ isElectron: isElectronApp(), locationHostname: window.location.hostname, sessionRemote: !!session.remoteUrl })}
          />
        </>
      )}
      {!isElectronApp() && <ConnectionDetails compact />}
    </>
  );
});
