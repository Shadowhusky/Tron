import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { IPC } from "../../constants/ipc";
import { STORAGE_KEYS } from "../../constants/storage";
import { AgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { unsavedChanges } from "../../services/drafts";
import { memory } from "../../services/memory";
import { leaves } from "../../utils/machines";
import { isElectronApp } from "../../utils/platform";
import Modal from "../ui/Modal";

/** Asks before Tron ends or reloads over sessions that were used, and says once that a window that is closed on a Mac ends nothing. */
export function WindowClose() {
  const { tabs, sessions, discardPersistedLayout } = useLayout();
  const agents = useContext(AgentContext);
  const [asking, setAsking] = useState<"end" | "stay" | null>(null);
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
    const stop = ipc?.on?.(IPC.WINDOW_CONFIRM_CLOSE, ({ ending, stays }: { ending?: boolean; stays?: boolean } = {}) => {
      // Sessions come back, so a computer that shuts down only waits for text that would be lost.
      const asks = stays ? !memory.get(STORAGE_KEYS.STAYS_TOLD) : ending ? !!unsavedChanges() : hasWork.current();
      ipc.send(IPC.WINDOW_CLOSE_HEARD, { asks });
      if (asks) return setAsking(stays ? "stay" : "end");
      if (stays) return ipc.send(IPC.WINDOW_PUT_AWAY, {});
      closing.current = true;
      ipc.send(IPC.WINDOW_CLOSE_CONFIRMED, {});
    });
    return () => {
      window.removeEventListener("beforeunload", onUnload);
      stop?.();
    };
  }, [agents]);

  const answer = (channel: string) => {
    setAsking(null);
    window.electron?.ipcRenderer?.send(channel, {});
  };
  const cancel = () => answer(IPC.WINDOW_CLOSE_CANCELLED);
  const close = async (keep: boolean) => {
    setAsking(null);
    if (!keep) await discardPersistedLayout();
    closing.current = true;
    answer(IPC.WINDOW_CLOSE_CONFIRMED);
  };
  const putAway = () => {
    memory.set(STORAGE_KEYS.STAYS_TOLD, "true");
    answer(IPC.WINDOW_PUT_AWAY);
  };

  return (
    <>
      <Modal
        show={asking === "stay"}
        onClose={cancel}
        title="Tron keeps running"
        description="Your sessions, agents and devices go on without the window. Click Tron in the Dock to bring it back. ⌘Q quits."
        maxWidth="max-w-md"
        testId="window-stays"
        zIndex="z-[100]"
        buttons={[
          { label: "Quit Tron", type: "default", onClick: () => answer(IPC.WINDOW_QUIT), testId: "window-quit" },
          { label: "Close the window", type: "primary", onClick: putAway, testId: "window-put-away" },
        ]}
      />
      <Modal
        show={asking === "end"}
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
    </>
  );
}
