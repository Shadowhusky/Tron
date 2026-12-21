import { useUpdater } from "../useUpdater";

const STEPS = { check: "Check for updates", download: "Download", restart: "Restart to update" };
const BUSY = ["checking", "downloading", "installing"];

export function Updates() {
  const updater = useUpdater();
  const { version, next, status, progress, brokeOff, reason } = updater;
  const busy = BUSY.includes(status);
  const step =
    status === "downloaded" || status === "installing" ? "restart"
    : status === "available" || status === "downloading" || brokeOff ? "download"
    : "check";

  const text =
    status === "checking" ? "Looking for a new version."
    : status === "available" ? `Tron ${next} is out.`
    : status === "downloading"
      ? `Downloading Tron ${next}${progress ? `, ${Math.round(progress.percent)}% of ${Math.round(progress.total / 1024 ** 2)} MB` : ""}.`
    : status === "downloaded" ? `Tron ${next} is ready. Your sessions come back after the restart.`
    : status === "installing" ? `Installing Tron ${next}. It restarts by itself.`
    : status === "not-available" ? "This is the newest version."
    : status === "error" ? `${brokeOff ? "The download stopped." : "Could not check for updates."} ${reason}`
    : "Not checked since Tron was opened.";

  return (
    <div className="setting">
      <span className="setting-text">
        <b>Tron {version}</b>
        <small role="status" data-testid="update-status" data-failed={status === "error" || undefined}>
          {text}
        </small>
      </span>
      <button
        type="button"
        className="button"
        data-kind={step === "check" ? undefined : "primary"}
        data-testid="update-step"
        disabled={busy}
        onClick={() => void updater[step]()}
      >
        {(Object.keys(STEPS) as (keyof typeof STEPS)[]).map((id) => (
          <span key={id} data-shown={(id === step && !busy) || undefined}>
            {STEPS[id]}
          </span>
        ))}
        <span data-shown={busy || undefined}>
          <i className="spinner" aria-label="Working" />
        </span>
      </button>
    </div>
  );
}
