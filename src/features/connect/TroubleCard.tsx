import { isElectronApp } from "../../utils/platform";
import type { Source } from "./machineList";
import { explainTrouble } from "./troubles";
import type { Why } from "./useMachineList";

interface TroubleCardProps extends Why {
  source: Source;
  /** The name of the computer that looks for machines. */
  computer: string;
  onLookAgain: () => void;
}

/** Stands where the machines of a source would be, and looks like one of them. */
export function TroubleCard({ source, trouble, app, computer, onLookAgain }: TroubleCardProps) {
  const here = isElectronApp();
  const [title, advice] = explainTrouble(source, trouble, here ? "" : ` on ${computer}`);
  return (
    <div className="connect-trouble" role="status">
      <span className="state-slot" aria-hidden />
      <p><b>{title}</b><small>{advice}</small></p>
      <span>
        <button type="button" className="button" onClick={onLookAgain}>Look again</button>
        {here && app && (
          <button type="button" className="button" data-kind="primary" onClick={() => void window.electron.ipcRenderer.openPath(app)}>
            Open Tailscale
          </button>
        )}
      </span>
    </div>
  );
}
