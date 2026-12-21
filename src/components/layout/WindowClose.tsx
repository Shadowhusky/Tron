import { useContext, useEffect, useRef, useState } from "react";
import { IPC } from "../../constants/ipc";
import { AgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { unsavedChanges } from "../../services/drafts";
import type { TerminalSession } from "../../types";
import { isElectronApp } from "../../utils/platform";
import Modal from "../ui/Modal";

const NOT_A_SHELL = /^(settings|browser-|editor-|ssh-connect)/;

const hasWork = (sessions: Map<string, TerminalSession>) =>
  !!unsavedChanges() || [...sessions].some(([id, session]) => session.dirty && !NOT_A_SHELL.test(id));

/** Asks before the window closes or reloads over sessions that were used. */
export function WindowClose() {
  const { sessions, discardPersistedLayout } = useLayout();
  const agents = useContext(AgentContext);
  const [asking, setAsking] = useState(false);
  const closing = useRef(false);
  const open = useRef(sessions);
  useEffect(() => {
    open.current = sessions;
  }, [sessions]);

  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      // In the app a reload keeps the shells, but not an agent's work or text that is not saved.
      const atStake = agents?.isWorking() || (isElectronApp() ? unsavedChanges() : hasWork(open.current));
      if (closing.current || !atStake) return;
      e.preventDefault();
      e.returnValue = "Sessions are still running.";
    };
    window.addEventListener("beforeunload", onUnload);
    const ipc = window.electron?.ipcRenderer;
    const stop = ipc?.on?.(IPC.WINDOW_CONFIRM_CLOSE, () => {
      ipc.send(IPC.WINDOW_CLOSE_HEARD, {});
      if (hasWork(open.current)) return setAsking(true);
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
      description={[unsavedChanges(), "Keep your sessions and they come back next time."].filter(Boolean).join(" ")}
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
