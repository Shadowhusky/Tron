import { Suspense, useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Modal, { type ModalButton } from "../../components/ui/Modal";
import { onDemand } from "../../components/ui/onDemand";
import { IPC } from "../../constants/ipc";
import { useHandler } from "../../hooks/useHandler";
import { openUrlExternally } from "../../services/portForwards";
import { SHOW_UPDATE } from "./useUpdateNotices";
import { useUpdater } from "./useUpdater";

const Notes = onDemand(() => import("./Notes"));

const PAGE = "https://github.com/Shadowhusky/Tron/releases";
const WAIT = <p className="update-note"><i className="spinner" aria-label="Loading" /></p>;

/** An agent can pause for a moment in the middle of its work. */
const DONE_FOR_MS = 10_000;

/** What is new in a version, and the step that brings it here. */
export function UpdateDialog() {
  const { version, next, notes, status, waitsFor, download, restart } = useUpdater();
  const [which, setWhich] = useState<"next" | "this">("next");
  const [open, setOpen] = useState(false);
  const own = useQuery({
    queryKey: ["release-notes", version],
    queryFn: () => window.electron.ipcRenderer.invoke(IPC.UPDATER_NOTES) as Promise<string>,
    enabled: open && which === "this",
    staleTime: (query) => (query.state.data ? Infinity : 0),
  });

  useEffect(() => {
    const show = (e: Event) => {
      setWhich((e as CustomEvent<"next" | "this">).detail);
      setOpen(true);
    };
    window.addEventListener(SHOW_UPDATE, show);
    return () => window.removeEventListener(SHOW_UPDATE, show);
  }, []);

  const restartWhenFree = useHandler(async () => {
    if (await window.electron.ipcRenderer.invoke(IPC.UPDATER_IS_FREE)) restart();
  });
  useEffect(() => {
    if (waitsFor !== 0) return;
    const timer = setInterval(restartWhenFree, DONE_FOR_MS);
    return () => clearInterval(timer);
  }, [waitsFor, restartWhenFree]);

  const close = () => setOpen(false);
  const then = (run: () => void) => () => (close(), run());
  const isNext = which === "next";
  const text = isNext ? notes : own.data;
  const buttons: ModalButton[] =
    isNext && status === "available" ? [{ label: "Later", type: "ghost", onClick: close }, { label: "Download", type: "primary", onClick: then(download) }]
    : isNext && status === "downloaded" ? [{ label: "Later", type: "ghost", onClick: close }, { label: waitsFor === null ? "Restart" : "Restart now", type: "primary", onClick: then(restart) }]
    : [{ label: "Close", type: "primary", onClick: close }];

  return (
    <>
      <Modal show={open} maxWidth="max-w-lg" onClose={close} title={`What is new in Tron ${isNext ? next : version}`} buttons={buttons} testId="update-dialog">
        {text ? <Suspense fallback={WAIT}><Notes text={text} /></Suspense>
        : !isNext && own.isFetching ? WAIT
        : (
          <p className="update-note">
            The notes could not be loaded. They are also <a href={PAGE} onClick={(e) => { e.preventDefault(); openUrlExternally(PAGE); }}>on GitHub</a>.
          </p>
        )}
      </Modal>
      <Modal show={status === "installing"} onClose={() => {}} title={`Installing Tron ${next}`} buttons={[]}>
        <div className="update-progress">
          <progress />
          <p>Tron restarts by itself.</p>
        </div>
      </Modal>
    </>
  );
}
