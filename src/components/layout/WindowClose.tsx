import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { IPC } from "../../constants/ipc";
import { AgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { unsavedChanges } from "../../services/drafts";
import { leaves } from "../../utils/machines";
import { isElectronApp } from "../../utils/platform";
import Modal from "../ui/Modal";

/** Asks before the window closes or reloads over sessions that were used. */
export function WindowClose() {
  const { tabs, sessions, discardPersistedLayout } = useLayout();
  const agents = useContext(AgentContext);
  const [asking, setAsking] = useState(false);
  const closing = useRef(false);
  // What was closed a moment ago is not asked about again
  const open = useMemo(() => tabs.flatMap((tab) => leaves(tab.root)).map((leaf) => leaf.sessionId), [tabs]);
  const hasWork = useRef((): boolean => false);
  useEffect(() => {
    hasWork.current = () => !!unsavedChanges(open) || open.some((id) => !!sessions.get(id)?.dirty);
  }, [open, sessions]);

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      // In the app a reload keeps the shells, but not an agent's work or text that is not saved.
      const atStake = agents?.isWorking() || (isElectronApp() ? unsavedChanges() : hasWork.current());
      if (closing.current || !atStake) return;
      e.preventDefault();
      e.returnValue = "Sessions are still running.";
    };
    window.addEventListener("beforeunload", onUnload);
    const ipc = window.electron?.ipcRenderer;
    const stop = ipc?.on?.(IPC.WINDOW_CONFIRM_CLOSE, ({ ending }: { ending?: boolean } = {}) => {
      ipc.send(IPC.WINDOW_CLOSE_HEARD, {});
      // Sessions come back, so a computer that shuts down only waits for text that would be lost.
      if (ending ? unsavedChanges() : hasWork.current()) return setAsking(true);
      closing.current = true;
      ipc.send(IPC.WINDOW_CLOSE_CONFIRMED, {});
    });
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      stop?.();
    };
  }, [agents]);

  const cancel = () => {
    setAsking(false);
    window.electron?.ipcRenderer?.send(IPC.WINDOW_CLOSE_CANCELLED, {});
  };
  const close = async (keep: boolean) => {
    setAsking(false);
    if (!keep) await discardPersistedLayout();
    closing.current = true;
    window.electron?.ipcRenderer?.send(IPC.WINDOW_CLOSE_CONFIRMED, {});
  };

  return (
    <Modal
      show={asking}
      onClose={cancel}
      title="Close Tron?"
      description={[unsavedChanges(open), "Keep your sessions and they come back next time."].filter(Boolean).join(" ")}
      maxWidth="max-w-md"
      testId="close-confirm-modal"
      zIndex="z-[100]"
      buttons={[
        { label: "Cancel", type: "ghost", onClick: cancel, testId: "close-confirm-cancel" },
        { label: "Close and forget", type: "default", onClick: () => void close(false), testId: "close-confirm-discard" },
        { label: "Close and keep", type: "primary", onClick: () => void close(true), testId: "close-confirm-save" },
      ]}
    />
  );
}
