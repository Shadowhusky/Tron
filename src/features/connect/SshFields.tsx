import { useState } from "react";
import FolderPickerModal from "../../components/ui/FolderPickerModal";
import { IPC } from "../../constants/ipc";
import { useTheme } from "../../contexts/ThemeContext";
import { isSshOnly } from "../../services/mode";
import { isElectronApp } from "../../utils/platform";
import { defaultName, readInto, type Draft } from "./draft";
import { Field } from "./Field";

export interface FieldsProps {
  draft: Draft;
  /** Fields keep the focus while connecting, so they are locked instead of disabled. */
  locked: boolean;
  onEdit: (changes: Partial<Draft>) => void;
}

const USUAL_KEY = "~/.ssh/id_ed25519";

export function SshFields({ draft, locked, onEdit }: FieldsProps) {
  const { resolvedTheme } = useTheme();
  const [picking, setPicking] = useState(false);

  const choose = async () => {
    if (!isElectronApp()) return setPicking(true);
    const file = await window.electron.ipcRenderer.invoke(IPC.SSH_CHOOSE_KEY);
    if (file) onEdit({ keyPath: file });
  };

  return (
    <div className="connect-grid">
      <Field
        label="User"
        need="username"
        value={draft.username}
        readOnly={locked}
        onChange={(e) => onEdit({ username: e.target.value })}
      />
      {draft.useKey ? (
        <>
          <Field
            label="Key file"
            need="key"
            className="font-mono"
            placeholder={USUAL_KEY}
            value={draft.keyPath}
            readOnly={locked}
            onChange={(e) => onEdit({ keyPath: e.target.value })}
            aside={<button type="button" onClick={() => onEdit({ useKey: false })}>Use a password</button>}
          >
            {!isSshOnly() && <button type="button" onClick={() => void choose()}>Choose</button>}
          </Field>
          <Field
            label="Passphrase"
            need="passphrase"
            type="password"
            placeholder={draft.passphrase === undefined ? "Saved" : "If the key has one"}
            value={draft.passphrase ?? ""}
            readOnly={locked}
            onChange={(e) => onEdit({ passphrase: e.target.value })}
          />
        </>
      ) : (
        <Field
          label="Password"
          need="password"
          type="password"
          placeholder={draft.password === undefined ? "Saved" : ""}
          value={draft.password ?? ""}
          readOnly={locked}
          onChange={(e) => onEdit({ password: e.target.value })}
          aside={
            <button type="button" onClick={() => onEdit({ useKey: true, keyPath: draft.keyPath || USUAL_KEY })}>
              Use a key file
            </button>
          }
        />
      )}
      <FolderPickerModal
        show={picking}
        resolvedTheme={resolvedTheme}
        initialPath="~/.ssh"
        mode="file"
        onSelect={(keyPath) => {
          onEdit({ keyPath });
          setPicking(false);
        }}
        onClose={() => setPicking(false)}
      />
    </div>
  );
}

export function MoreSshFields({ draft, locked, onEdit }: FieldsProps) {
  return (
    <div className="connect-grid">
      <Field
        label="Name"
        placeholder={defaultName(draft)}
        value={draft.name}
        readOnly={locked}
        onChange={(e) => onEdit({ name: e.target.value })}
      />
      <div className="connect-pair">
        <Field
          label="Address"
          need="host"
          className="font-mono"
          inputMode="url"
          value={draft.host}
          readOnly={locked}
          onChange={(e) => onEdit(readInto(e.target.value))}
        />
        <Field
          label="Port"
          need="port"
          className="font-mono"
          inputMode="numeric"
          value={draft.port}
          readOnly={locked}
          onChange={(e) => onEdit({ port: e.target.value })}
        />
      </div>
      {draft.fingerprint && (
        <p className="connect-pin">
          Trusted key <code>{draft.fingerprint}</code>
        </p>
      )}
    </div>
  );
}
