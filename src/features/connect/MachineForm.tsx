import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { ChevronDown } from "lucide-react";
import { getHostName } from "../../services/mode";
import { isElectronApp, isTouchDevice } from "../../utils/platform";
import type { Goal } from "./attempt";
import { defaultName, type Draft, type Need } from "./draft";
import { Field } from "./Field";
import { MoreSshFields, SshFields } from "./SshFields";
import type { Active } from "./useConnect";

interface MachineFormProps {
  active: Active;
  /** It can be removed, and edited without connecting. */
  saved: boolean;
  /** It can be reached over SSH and through Tron. */
  eitherWay: boolean;
  onEdit: (changes: Partial<Draft>) => void;
  onMore: () => void;
  onSubmit: (goal: Goal) => void;
  onSave: () => void;
  onRemove: () => void;
  onCancel: () => void;
}

const firstEmpty = ({ via, username, useKey, keyPath }: Draft): Need =>
  via === "tron" ? "url" : !username ? "username" : !useKey ? "password" : keyPath ? "passphrase" : "key";

function hint(draft: Draft): string {
  if (draft.via === "tron") return draft.url.startsWith("https:") ? "" : "http is not encrypted, so use it on a network you trust.";
  const host = getHostName();
  if (draft.keep && (draft.useKey || draft.password !== ""))
    return isElectronApp()
      ? "It is kept as plain text in Tron's folder on this computer."
      : `It is kept as plain text in ~/.tron/ssh-profiles.json on ${host || "the computer running Tron"}.`;
  if (draft.useKey) return `The key is read on ${isElectronApp() ? "this computer" : host || "the computer running Tron"} and never sent.`;
  return draft.password === undefined ? "Type a password to replace the saved one." : "Leave the password empty to use your SSH keys.";
}

export function MachineForm({ active, saved, eitherWay, onEdit, onMore, onSubmit, onSave, onRemove, onCancel }: MachineFormProps) {
  const { draft, more, attempt } = active;
  const form = useRef<HTMLFormElement>(null);
  const [removing, setRemoving] = useState(false);
  const [begin] = useState(() => firstEmpty(draft));
  const busy = attempt?.step === "busy";
  const failed = attempt?.step === "failed" ? attempt : null;
  const overTron = draft.via === "tron";
  const fields = { draft, locked: busy, onEdit };

  useEffect(() => {
    if (!isTouchDevice()) form.current?.querySelector<HTMLInputElement>(`[data-need="${begin}"]`)?.focus({ preventScroll: true });
  }, [begin]);
  useEffect(() => {
    if (isTouchDevice()) return;
    const wanted = failed ? (failed.need ? `[data-need="${failed.need}"]` : "[type=submit]") : null;
    if (wanted) form.current?.querySelector<HTMLElement>(wanted)?.focus({ preventScroll: true });
  }, [failed]);

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    if (!busy && !removing) onSubmit("connect");
  };
  const cancel = () => {
    onCancel();
    form.current?.querySelector<HTMLElement>("[type=submit]")?.focus({ preventScroll: true });
  };
  const text = attempt && attempt.step !== "key" ? attempt.text : removing ? `Remove ${draft.name || defaultName(draft)} from your saved machines?` : hint(draft);

  return (
    <form ref={form} className="connect-form" noValidate onSubmit={submit}>
      {overTron ? (
        <div className="connect-grid">
          <Field
            label="Link"
            need="url"
            wide={!more}
            className="font-mono"
            inputMode="url"
            value={draft.url}
            readOnly={busy}
            onChange={(e) => onEdit({ url: e.target.value })}
          />
          {more && (
            <Field
              label="Name"
              placeholder={defaultName(draft)}
              value={draft.name}
              readOnly={busy}
              onChange={(e) => onEdit({ name: e.target.value })}
            />
          )}
        </div>
      ) : (
        <SshFields {...fields} />
      )}
      <div className="connect-choices">
        {!overTron && (
          <label className="check">
            <input type="checkbox" checked={draft.keep} disabled={busy} onChange={(e) => onEdit({ keep: e.target.checked })} />
            {draft.useKey ? "Save the passphrase" : "Save the password"}
          </label>
        )}
        {eitherWay && (
          <button type="button" onClick={() => onEdit({ via: overTron ? "ssh" : "tron" })}>
            {overTron ? "Use SSH instead" : "Use Tron instead"}
          </button>
        )}
        <button type="button" aria-expanded={more} onClick={onMore}>
          More options
          <ChevronDown aria-hidden />
        </button>
      </div>
      {more && !overTron && <MoreSshFields {...fields} />}
      <footer className="connect-end">
        <p role="status" data-failed={!!failed || undefined}>{text}</p>
        {removing ? (
          <>
            <button type="button" className="button" data-kind="ghost" onClick={() => setRemoving(false)}>Keep it</button>
            <button type="button" className="button" data-kind="danger" onClick={onRemove}>Remove</button>
          </>
        ) : (
          <>
            {more && !busy && (
              <span className="connect-extras">
                {saved && <button type="button" className="button" data-kind="ghost" onClick={() => setRemoving(true)}>Remove</button>}
                <button type="button" className="button" data-kind="ghost" onClick={() => onSubmit("test")}>Test</button>
                <button type="button" className="button" data-kind="ghost" onClick={onSave}>Save</button>
              </span>
            )}
            {busy && <button type="button" className="button" data-kind="ghost" onClick={cancel}>Cancel</button>}
            <button type="submit" className="button" data-kind="primary" aria-disabled={busy}>
              {busy ? (attempt.goal === "test" ? "Testing" : "Connecting") : "Connect"}
            </button>
          </>
        )}
      </footer>
    </form>
  );
}
