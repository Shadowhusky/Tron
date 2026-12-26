import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Laptop, Smartphone, SquareTerminal, Tablet } from "lucide-react";
import Modal from "../../../components/ui/Modal";
import { IPC } from "../../../constants/ipc";
import { isElectronApp } from "../../../utils/platform";
import { lastHere } from "../../../utils/lastHere";
import { cleanConnectError } from "../../../utils/reconnect";
import { askDevices, useDevices, watchJoins, type Device } from "../useDevices";
import { AddDevice } from "./AddDevice";
import { Problem } from "./Problem";

const ICONS = { phone: Smartphone, tablet: Tablet, computer: Laptop, tron: SquareTerminal };

const when = ({ isAsking, isHere, seen }: Device) => (isAsking ? "This device" : isHere ? "Here now" : lastHere(seen));

function Row({ device, onRemove }: { device: Device; onRemove: () => void }) {
  const Icon = ICONS[device.kind] ?? Laptop;
  return (
    <li className="device" data-testid="device">
      <Icon aria-hidden />
      <span className="machine-name">
        <b>{device.name}</b>
        <small>{when(device)}</small>
      </span>
      <button type="button" className="button" data-kind="ghost" aria-label={`Remove ${device.name}`} onClick={onRemove}>
        Remove
      </button>
    </li>
  );
}

const loses = ({ isAsking, sessions }: Device) =>
  isAsking
    ? "This browser is signed out at once. To come back it needs a new code."
    : `${sessions === 1 ? "Its terminal on this computer closes" : `Its ${sessions} terminals on this computer close`}, and it needs a new code to come back.`;

interface DevicesProps {
  /** Other devices find the server. */
  reachable?: boolean;
  letThemReach?: () => Promise<unknown>;
}

/** Who may use this computer, and the way to let the next one in. */
export function Devices({ reachable = true, letThemReach }: DevicesProps) {
  const client = useQueryClient();
  const { data: devices, error, refetch } = useDevices(true);
  const [round, setRound] = useState(0);
  const [asking, setAsking] = useState(false);
  const [removing, setRemoving] = useState<Device>();
  // Whoever looks at the list sees a new device there.
  useEffect(() => watchJoins(), []);

  const add = () => (reachable ? setRound((n) => n + 1) : setAsking(true));
  /** Asks first when something of it would close, as it is now and not when the list was read. */
  const ask = async (device: Device) => {
    const now = (await refetch()).data?.find(({ id }) => id === device.id) ?? device;
    if (now.isAsking || now.sessions) setRemoving(now);
    else void remove(now);
  };
  const remove = async (device: Device) => {
    setRemoving(undefined);
    await askDevices(IPC.DEVICES_REMOVE, device.id).catch(() => {});
    void client.invalidateQueries({ queryKey: ["devices"] });
  };

  return (
    <section className="settings-group">
      <h2>Devices</h2>
      {error ? (
        <Problem onAgain={() => void refetch()}>{cleanConnectError(error.message)}</Problem>
      ) : devices?.length ? (
        <ul className="devices" data-testid="devices">
          {devices.map((device) => (
            <Row
              key={device.id}
              device={device}
              onRemove={() => void ask(device)}
            />
          ))}
        </ul>
      ) : (
        devices && <p className="settings-empty">No device can use this computer yet.</p>
      )}
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        <button type="button" className="button" data-testid="add-device-open" disabled={!!error} onClick={add}>
          Add a device
        </button>
        {isElectronApp() && (
          <button type="button" className="button" data-kind="ghost" onClick={() => void askDevices(IPC.DEVICES_OPEN).catch(() => {})}>
            Open on this computer
          </button>
        )}
      </div>
      <p className="settings-foot">On your own network the connection is not encrypted. From outside, use Tailscale or a reverse proxy with HTTPS.</p>

      <AddDevice round={round} onAgain={() => setRound((n) => n + 1)} onClose={() => setRound(0)} />
      <Modal
        show={asking}
        onClose={() => setAsking(false)}
        title="Other devices can’t reach this computer yet"
        description="Right now only a browser on this computer finds Tron. Every device on your network can find the page after this, and only those you let in can use it."
        maxWidth="max-w-[440px]"
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setAsking(false) },
          {
            label: "Let them reach it",
            type: "primary",
            testId: "let-them-reach",
            onClick: () => {
              setAsking(false);
              void letThemReach?.().then(() => setRound((n) => n + 1));
            },
          },
        ]}
      />
      <Modal
        show={!!removing}
        onClose={() => setRemoving(undefined)}
        title={`Remove ${removing?.name ?? ""}?`}
        description={removing && loses(removing)}
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setRemoving(undefined) },
          { label: "Remove", type: "danger", testId: "remove-device", onClick: () => removing && void remove(removing) },
        ]}
      />
    </section>
  );
}
