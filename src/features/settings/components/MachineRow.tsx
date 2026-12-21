import { useState } from "react";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { Swatches } from "../../../components/layout/Swatches";
import { Menu, MenuItem, MenuRule } from "../../../components/ui/Menu";
import { useLayout } from "../../../contexts/LayoutContext";
import { cleanConnectError, isPermanentConnectError } from "../../../utils/reconnect";
import type { SavedMachine } from "../useSavedMachines";

/** The connect page, opened on this machine. */
const edit = ({ kind, id }: SavedMachine) =>
  window.dispatchEvent(
    kind === "ssh"
      ? new CustomEvent("tron:open-ssh-modal", { detail: { profileId: id } })
      : new CustomEvent("tron:open-remote-modal", { detail: { id } }),
  );

/** A host key nobody has checked yet, or a password that was not saved. */
const needsSomething = (machine: SavedMachine) =>
  machine.kind === "ssh" &&
  (!machine.profile.fingerprint || (machine.profile.authMethod === "password" && !machine.profile.savedPassword));

export function MachineRow({ machine, onRemove }: { machine: SavedMachine; onRemove: () => void }) {
  const { createSSHTab, createRemoteTab } = useLayout();
  const [connecting, setConnecting] = useState(false);
  const [problem, setProblem] = useState("");
  const { name, address, colour } = machine;

  const connect = async () => {
    if (needsSomething(machine)) return edit(machine);
    setConnecting(true);
    setProblem("");
    try {
      if (machine.kind === "remote") await createRemoteTab(machine.profile.url);
      else {
        const { savedPassword, savedPassphrase, ...profile } = machine.profile;
        await createSSHTab({ ...profile, password: savedPassword, passphrase: savedPassphrase });
      }
    } catch (error) {
      const said = cleanConnectError(error instanceof Error ? error.message : "");
      if (isPermanentConnectError(said)) edit(machine);
      setProblem(`Could not connect. ${said}`.trim());
    }
    setConnecting(false);
  };

  return (
    <li className="machine-row" data-line={colour} data-testid={`machine-${machine.id}`}>
      <i className="dot" aria-hidden />
      <span className="machine-name">
        <b>{name}</b>
        <small role="status" className={problem ? undefined : "font-mono"} title={problem || undefined}>
          {problem ? <><i className="problem" aria-hidden />{problem}</> : address}
        </small>
      </span>
      <button type="button" className="button machine-connect" disabled={connecting} aria-label={`Connect ${name}`} onClick={() => void connect()}>
        <span data-shown={!connecting || undefined}>Connect</span>
        <span data-shown={connecting || undefined}>
          <i className="spinner" aria-label="Connecting" />
        </span>
      </button>
      <Menu
        label={`Options for ${name}`}
        align="end"
        trigger={
          <button type="button" className="icon-button" aria-label={`Options for ${name}`} title="Options">
            <Ellipsis />
          </button>
        }
      >
        <MenuItem icon={Pencil} onSelect={() => edit(machine)}>Edit</MenuItem>
        <MenuItem icon={Trash2} danger onSelect={onRemove}>Remove</MenuItem>
        <MenuRule />
        <Swatches machine={machine} />
      </Menu>
    </li>
  );
}
