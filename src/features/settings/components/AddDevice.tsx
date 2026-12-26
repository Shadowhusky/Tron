import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { CopyButton } from "../../../components/ui/CopyButton";
import Modal from "../../../components/ui/Modal";
import { Select } from "../../../components/ui/Select";
import { IPC } from "../../../constants/ipc";
import { useCountdown } from "../../../hooks/useCountdown";
import { showCode } from "../../../services/signIn";
import { isElectronApp } from "../../../utils/platform";
import { qrPath } from "../../../utils/qr";
import { cleanConnectError } from "../../../utils/reconnect";
import { askDevices, onDevicesChanged, watchJoins, type Invitation, type Joined } from "../useDevices";

/** The names and the numbers that computers have in Tailscale. */
const TAILSCALE = /\.ts\.net$|^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./;
const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\])$/;

const isInTailscale = (address: string) => TAILSCALE.test(new URL(address).hostname);
const whereOf = (address: string, all: string[]) => {
  const { hostname, protocol } = new URL(address);
  if (isInTailscale(address)) return protocol === "http:" && all.some((one) => one.startsWith("https:") && isInTailscale(one)) ? "Over Tailscale, by its number" : "Over Tailscale";
  return LOOPBACK.test(hostname) ? "On this computer" : protocol === "https:" ? "At its own address" : "On your network";
};

/** Behind a proxy only the browser knows the address it used, so that one comes first. */
const addressesFor = ({ addresses }: Invitation) => [
  ...new Set([...(isElectronApp() || LOOPBACK.test(location.hostname) ? [] : [location.origin]), ...addresses]),
];

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

interface AddDeviceProps {
  /** Counts up with every new code; 0 is closed. */
  round: number;
  onAgain: () => void;
  onClose: () => void;
}

/** One code at a time: a QR code for phones, the address and the code for everything else. */
export function AddDevice({ round, onAgain, onClose }: AddDeviceProps) {
  const [made, setMade] = useState<{ round: number; invitation?: Invitation; problem?: string }>();
  const [joined, setJoined] = useState<Joined & { round: number }>();
  const [at, setAt] = useState(0);

  useEffect(() => {
    if (!round) return;
    let gone = false;
    askDevices<Invitation>(IPC.DEVICES_CODE).then(
      (invitation) => !gone && setMade({ round, invitation }),
      (e: Error) => !gone && setMade({ round, problem: cleanConnectError(e.message) }),
    );
    const stopHearing = onDevicesChanged((device) => !gone && device && setJoined({ ...device, round }));
    const stopWatching = watchJoins();
    return () => {
      gone = true;
      stopHearing();
      stopWatching();
    };
  }, [round]);

  const { invitation, problem } = made?.round === round ? made : {};
  const came = joined?.round === round ? joined : undefined;
  const addresses = useMemo(() => (invitation ? addressesFor(invitation) : []), [invitation]);
  const address = addresses[Math.min(at, addresses.length - 1)] ?? "";
  const picture = useMemo(() => invitation && address && qrPath(`${address}/#${invitation.code}`), [invitation, address]);
  const left = useCountdown(invitation?.until);
  const over = !!invitation && left === 0;
  const code = invitation ? showCode(invitation.code) : "";

  const where = addresses.map((one, i) => ({ value: String(i), label: whereOf(one, addresses), note: new URL(one).host }));
  const note = came ? undefined : over ? <small>The code has run out</small> : invitation && <small>Works once, for another {clock(left)}</small>;
  const buttons = [
    ...(came ? [{ label: "Add another", type: "ghost" as const, onClick: onAgain }] : []),
    ...(over ? [{ label: "New code", type: "ghost" as const, onClick: onAgain }] : []),
    ...(problem ? [{ label: "Try again", type: "ghost" as const, onClick: onAgain }] : []),
    { label: "Done", onClick: onClose, testId: "add-device-done" },
  ];

  return (
    <Modal
      show={round > 0}
      onClose={onClose}
      title={came ? `${came.name} can use this computer now` : "Add a device"}
      buttons={buttons}
      note={note}
      maxWidth="max-w-[560px]"
      align="top"
      testId="add-device"
    >
      <div className="pair">
        {came ? (
          <div className="pair-picture" data-done>
            <Check aria-hidden />
          </div>
        ) : (
          <div className="pair-picture" role="img" aria-label="QR code">
            {picture && !over && (
              <svg viewBox={`0 0 ${picture.size} ${picture.size}`} fill="currentColor" aria-hidden>
                <path d={picture.d} />
              </svg>
            )}
          </div>
        )}
        <div className="pair-ways">
          {came ? (
            <p>It stays signed in. To stop that, remove it from the list of devices.</p>
          ) : problem ? (
            <p role="alert">{problem}</p>
          ) : (
            <>
              {where.length > 1 && (
                <Select label="Where the device is" testId="add-device-where" value={String(at)} options={where} onChange={(i) => setAt(Number(i))} />
              )}
              <p>Scan this with the camera of a phone or tablet{address && isInTailscale(address) ? " that has Tailscale too" : ""}. Tron opens and is signed in.</p>
              <div>
                <p>On a computer, open this address</p>
                <div className="pair-value">
                  <code data-testid="add-device-address">{address}</code>
                  {address && <CopyButton icon text={address} what="the address" />}
                </div>
              </div>
              <div>
                <p>and type this code</p>
                <div className="pair-value">
                  <code data-code data-testid="add-device-code" data-over={over || undefined}>
                    {code}
                  </code>
                  {code && !over && <CopyButton icon text={code} what="the code" />}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
