import { useState } from "react";
import Modal from "../../../components/ui/Modal";
import { SwitchRow } from "../../../components/ui/Switch";
import { useConfig } from "../../../contexts/ConfigContext";
import { useMachines } from "../../../contexts/MachineContext";
import { useSavedMachines, type SavedMachine } from "../useSavedMachines";
import { MachineRow } from "./MachineRow";

const connectOne = () => window.dispatchEvent(new CustomEvent("tron:open-ssh-modal"));

/** What else is lost with a machine. */
function consequences(machine: SavedMachine, open: boolean) {
  const { kind, profile } = machine;
  const secret = kind === "ssh" && (profile.savedPassword ? "password" : profile.savedPassphrase ? "passphrase" : "");
  return [
    secret ? `Its saved ${secret} goes with it.` : "You can add it again at any time.",
    open ? "Its open sessions stay open, but cannot reconnect." : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function Machines() {
  const { config, updateConfig } = useConfig();
  const { groups } = useMachines();
  const { machines, failed, remove } = useSavedMachines();
  const [removing, setRemoving] = useState<SavedMachine | null>(null);
  const [problem, setProblem] = useState("");

  const confirmRemoval = async () => {
    if (!removing) return;
    setRemoving(null);
    try {
      await remove(removing);
      setProblem("");
    } catch {
      setProblem(`Could not remove ${removing.name}. Check that Tron can write to its folder, then try again.`);
    }
  };

  return (
    <>
      {machines && machines.length > 0 && (
        <ul className="machine-rows" data-testid="machines">
          {machines.map((machine) => (
            <MachineRow key={machine.key} machine={machine} onRemove={() => setRemoving(machine)} />
          ))}
        </ul>
      )}
      {machines?.length === 0 && (
        <p className="settings-empty">No machines yet. Connect one and it stays here, with its own colour.</p>
      )}
      {(failed || problem) && (
        <p className="settings-problem" role="alert">
          <i className="problem" aria-hidden />
          {problem || "Could not read your saved machines."}
        </p>
      )}
      <button type="button" className="button" data-testid="connect-machine-settings" onClick={connectOne}>
        Connect a machine
      </button>
      <SwitchRow
        label="Shells on servers go on without a connection"
        note="After a break in the network or a restart of Tron you are back in the same shell, for up to a day. The server needs Python 3 for that. Nothing is installed there."
        on={config.keepRemoteShells !== false}
        testId="toggle-keepRemoteShells"
        onChange={(keepRemoteShells) => updateConfig({ keepRemoteShells })}
      />
      <Modal
        show={!!removing}
        onClose={() => setRemoving(null)}
        title={`Remove ${removing?.name}?`}
        description={removing ? consequences(removing, groups.some((g) => g.key === removing.key)) : undefined}
        buttons={[
          { label: "Cancel", type: "ghost", onClick: () => setRemoving(null) },
          { label: "Remove", type: "danger", testId: "confirm-remove", onClick: () => void confirmRemoval() },
        ]}
      />
    </>
  );
}
