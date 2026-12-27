import { Suspense, useEffect, useState } from "react";
import Modal, { type ModalButton } from "../../components/ui/Modal";
import { IPC } from "../../constants/ipc";
import { useHandler } from "../../hooks/useHandler";
import { openUrlExternally } from "../../services/portForwards";
import { Notes } from "./lazyNotes";
import { SHOW_UPDATE, type WhatIsNew } from "./useUpdateNotices";
import { useUpdater } from "./useUpdater";

const PAGE = "https://github.com/Shadowhusky/Tron/releases";
const WAIT = <div className="update-wait"><i className="spinner" aria-label="Loading" /></div>;

/** An agent can pause for a moment in the middle of its work. */
const DONE_FOR_MS = 10_000;

/** What is new in a version, and the step that brings it here. */
export function UpdateDialog() {
  const { version, next, notes, status, waitsFor, download, restart } = useUpdater();
  const [{ which, had }, setWhat] = useState<WhatIsNew>({ which: "next" });
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const show = (e: Event) => {
      setWhat((e as CustomEvent<WhatIsNew>).detail);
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
  const buttons: ModalButton[] =
    isNext && status === "available" ? [{ label: "Later", type: "ghost", onClick: close }, { label: "Download", type: "primary", onClick: then(download) }]
    : isNext && status === "downloaded" ? [{ label: "Later", type: "ghost", onClick: close }, { label: waitsFor === null ? "Restart" : "Restart now", type: "primary", onClick: then(restart) }]
    : [{ label: "Close", type: "primary", onClick: close }];

  return (
    <>
      <Modal show={open} maxWidth="max-w-lg" onClose={close} title={`What is new in Tron ${isNext ? next : version}`} buttons={buttons} testId="update-dialog">
        {isNext && !notes ? (
          <p className="update-note">
            Its notes are <a href={PAGE} onClick={(e) => { e.preventDefault(); openUrlExternally(PAGE); }}>on GitHub</a>.
          </p>
        ) : (
          <div className="update-notes" tabIndex={0} aria-label="What is new">
            <Suspense fallback={WAIT}><Notes text={isNext ? notes : undefined} had={had} /></Suspense>
          </div>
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
