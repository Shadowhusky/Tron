import { useEffect, useRef, useState } from "react";
import { IPC } from "../../constants/ipc";
import { Markdown } from "../ui/Markdown";
import Modal from "../ui/Modal";

interface Progress {
  percent: number;
  bytesPerSecond: number;
  transferred: number;
  total: number;
}

interface UpdaterEvent {
  status: string;
  installStep?: string;
  downloadProgress?: Progress;
  updateInfo?: { version?: string; releaseNotes?: string };
}

type Stage = "idle" | "available" | "downloading" | "ready" | "installing";

const megabytes = (bytes: number) => (bytes / 1024 / 1024).toFixed(1);

/** The desktop app's update dialogs. "Later" holds until the next launch or a manual check. */
export function Updates() {
  const [stage, setStage] = useState<Stage>("idle");
  const [version, setVersion] = useState("");
  const [notes, setNotes] = useState("");
  const [step, setStep] = useState("");
  const [progress, setProgress] = useState<Progress | null>(null);
  const dismissed = useRef(false);

  useEffect(() => {
    const reset = () => { dismissed.current = false; };
    window.addEventListener("tron:manual-update-check", reset);
    const stop = window.electron?.ipcRenderer?.on?.(IPC.UPDATER_STATUS, (data: UpdaterEvent) => {
      if (data.status === "installing") {
        setStage("installing");
        if (data.installStep) setStep(data.installStep);
      } else if (data.status === "downloading") {
        setStage("downloading");
        if (data.downloadProgress) setProgress(data.downloadProgress);
      } else if (data.status === "error") {
        setStage((s) => (s === "downloading" ? "idle" : s));
        setProgress(null);
      } else if (data.updateInfo?.version && !dismissed.current) {
        if (data.status !== "downloaded" && data.status !== "available") return;
        setVersion(data.updateInfo.version);
        setNotes(data.updateInfo.releaseNotes || "");
        setProgress(null);
        setStage(data.status === "downloaded" ? "ready" : "available");
      }
    });
    return () => {
      window.removeEventListener("tron:manual-update-check", reset);
      stop?.();
    };
  }, []);

  const later = () => {
    dismissed.current = true;
    setStage("idle");
  };
  const ipc = window.electron?.ipcRenderer;
  const body = notes && (
    <div className="update-notes"><Markdown content={notes} /></div>
  );

  return (
    <>
      <Modal
        show={stage === "available"}
        maxWidth="max-w-md"
        onClose={later}
        title={`Tron ${version} is out`}
        buttons={[
          { label: "Later", type: "ghost", onClick: later },
          { label: "Download", type: "primary", onClick: () => { setStage("downloading"); void ipc?.downloadUpdate?.(); } },
        ]}
      >
        {body}
      </Modal>
      <Modal show={stage === "downloading"} onClose={() => {}} title={`Downloading Tron ${version}`} buttons={[]}>
        <div className="update-progress">
          <progress max={100} value={progress?.percent ?? 0} />
          <p>
            {progress?.total
              ? `${megabytes(progress.transferred)} of ${megabytes(progress.total)} MB, ${megabytes(progress.bytesPerSecond)} MB a second`
              : "Starting"}
          </p>
        </div>
      </Modal>
      <Modal
        show={stage === "ready"}
        maxWidth="max-w-md"
        onClose={later}
        title={`Tron ${version} is ready`}
        description="Restart to finish the update. Your sessions come back."
        buttons={[
          { label: "Later", type: "ghost", onClick: later },
          {
            label: "Restart now",
            type: "primary",
            onClick: () => {
              setStage("installing");
              setStep("Preparing");
              void ipc?.quitAndInstall?.();
            },
          },
        ]}
      >
        {body}
      </Modal>
      <Modal show={stage === "installing"} onClose={() => {}} title={`Installing Tron ${version}`} buttons={[]}>
        <div className="update-progress">
          <progress />
          <p>{step || "Preparing"}. Tron restarts by itself.</p>
        </div>
      </Modal>
    </>
  );
}
