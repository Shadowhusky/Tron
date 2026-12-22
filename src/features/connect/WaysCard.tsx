import { Laptop, Network, SquareTerminal } from "lucide-react";
import { isElectronApp } from "../../utils/platform";
import type { Trouble } from "./troubles";

interface WaysCardProps {
  /** `alone` on its network, or `unknown` to this Tron. Any trouble but `missing` is told above. */
  tailscale: Trouble | "alone" | "unknown";
  computer: string;
}

const DOWNLOAD = "https://tailscale.com/download";

/** What to do on a page that knows no machine yet. */
export function WaysCard({ tailscale, computer }: WaysCardProps) {
  const here = isElectronApp();
  const shown = tailscale === "missing" || tailscale === "alone";
  const told = !shown && tailscale !== "unknown";
  return (
    <section className="connect-group" aria-labelledby="connect-ways">
      <h2 id="connect-ways">{told ? "Other ways to connect" : "Ways to connect"}</h2>
      <ul className="connect-ways">
        <li>
          <SquareTerminal aria-hidden />
          <p><b>SSH</b><small>Type an address above, like user@203.0.113.7. Tron asks for the rest.</small></p>
        </li>
        {shown && (
          <li>
            <Network aria-hidden />
            <p>
              <b>Tailscale</b>
              <small>
                {tailscale === "alone"
                  ? "No other machine is on your network yet. Sign in to Tailscale on one, and it appears here."
                  : `Put it on ${here ? "your machines" : `${computer} and your other machines`}, and they appear here by themselves.`}
              </small>
            </p>
            {here && tailscale === "missing" && (
              <button type="button" className="button" onClick={() => void window.electron.ipcRenderer.openExternal(DOWNLOAD)}>Get Tailscale</button>
            )}
          </li>
        )}
        <li>
          <Laptop aria-hidden />
          <p><b>Tron on another computer</b><small>Open Remote access in its Settings and press Add a device. Its link goes above.</small></p>
        </li>
      </ul>
    </section>
  );
}
