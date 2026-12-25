import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import Modal from "../../../components/ui/Modal";
import { SwitchRow } from "../../../components/ui/Switch";
import { IPC } from "../../../constants/ipc";
import { askDevices } from "../useDevices";

interface Secure {
  state: "off" | "asking" | "on" | "failed";
  name?: string;
  trouble?: string;
  /** What Tailscale said. */
  detail?: string;
}

const ADMIN = "https://login.tailscale.com/admin/dns";
const WHY: Record<string, string> = {
  missing: "Tailscale is not installed on this computer.",
  "signed-out": "Tailscale is signed out on this computer.",
  waiting: "Whoever runs your Tailscale network has to let this computer in first.",
  stopped: "Tailscale is not running on this computer.",
  silent: "Tailscale does not answer.",
  "no-https": "HTTPS is off in your Tailscale network. Turn on HTTPS certificates there, then try again.",
};
const explain = ({ trouble = "", detail }: Secure) => WHY[trouble] ?? (detail ? `Tailscale said: ${detail}` : "Tailscale gave no certificate.");

interface HttpsProps {
  on: boolean;
  /** The port of the server while it runs. */
  port: number | null;
  onChange: (on: boolean) => void;
}

/** Browsers show notifications only from an address like this. */
export function Https({ on, port, onChange }: HttpsProps) {
  const [asking, setAsking] = useState(false);
  const { data, refetch } = useQuery({
    queryKey: ["devices", "https"],
    queryFn: () => askDevices<Secure>(IPC.DEVICES_HTTPS),
    enabled: on && port !== null,
    retry: false,
    // Turning it on replaces the server. The old one still says that it is off, and between the two nobody answers.
    refetchInterval: (query) => (/^(?:on|failed)$/.test(query.state.data?.state ?? "") ? false : 1000),
  });
  const now = on ? data : undefined;
  const again = () => void askDevices(IPC.DEVICES_HTTPS_AGAIN).then(() => refetch(), () => {});

  return (
    <>
      <SwitchRow
        label="HTTPS over Tailscale"
        note={
          now?.state === "on" ? <span className="font-mono">{`https://${now.name}:${port}`}</span>
          : now?.state === "asking" ? "Tailscale makes a certificate. That can take a minute."
          : "A phone can notify you only from an address with HTTPS. Tailscale has one for this computer."
        }
        on={on}
        testId="toggle-https"
        onChange={(next) => (next ? setAsking(true) : onChange(false))}
      />
      {now?.state === "failed" && (
        <div className="address-row" role="status" data-testid="https-trouble">
          <i className="problem" aria-hidden />
          <span>{explain(now)}</span>
          {now.trouble === "no-https" && (
            <button type="button" className="button" data-kind="ghost" onClick={() => void window.electron.ipcRenderer.openExternal(ADMIN)}>
              Open Tailscale
            </button>
          )}
          <button type="button" className="button" onClick={again}>
            Try again
          </button>
        </div>
      )}
      <Modal
        show={asking}
        onClose={() => setAsking(false)}
        title="Use HTTPS over Tailscale?"
        description="Tailscale gets a certificate for this computer. Like every certificate it stands in a public list, with the name this computer has in your Tailscale network. Only devices in that network can open the address."
        maxWidth="max-w-[440px]"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAsking(false) },
          {
            label: "Use HTTPS",
            type: "primary",
            testId: "use-https",
            onClick: () => {
              setAsking(false);
              onChange(true);
            },
          },
        ]}
      />
    </>
  );
}
