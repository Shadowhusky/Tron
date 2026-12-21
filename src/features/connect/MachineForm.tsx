import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { ChevronDown } from "lucide-react";
import { NO_KEYCHAIN, useKeychain } from "../../hooks/useKeychain";
import { getHostName } from "../../services/mode";
import { isElectronApp, isTouchDevice } from "../../utils/platform";
import type { Goal } from "./attempt";
import { defaultName, type Draft, type Need } from "./draft";
import { Field } from "./Field";
import { MoreSshFields, SshFields } from "./SshFields";
import type { Active } from "./useConnect";
import { CODE_LENGTH } from "../../services/signIn";
import { useCodeInput } from "../signin/useCodeInput";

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

const firstEmpty = ({ via, username, useKey, keyPath, asks, code }: Draft): Need =>
  via === "tron" ? (asks && !code ? "code" : "url") : !username ? "username" : !useKey ? "password" : keyPath ? "passphrase" : "key";

function hint(draft: Draft, seals?: boolean): string {
  if (draft.via === "tron") return draft.url.startsWith("https:") ? "" : "http is not encrypted, so use it on a network you trust.";
  const computer = isElectronApp() ? "this computer" : getHostName() || "the computer running Tron";
  if (draft.keep && (draft.useKey || draft.password !== ""))
    return seals === undefined ? "" : seals ? `It is kept encrypted on ${computer}.` : NO_KEYCHAIN;
  if (draft.useKey) return `The key is read on ${computer} and never sent.`;
  return draft.password === undefined ? "Type a password to replace the saved one." : "Leave the password empty to use your SSH keys.";
}

export function MachineForm({ active, saved, eitherWay, onEdit, onMore, onSubmit, onSave, onRemove, onCancel }: MachineFormProps) {
  const { draft, more, attempt } = active;
  const keychain = useKeychain();
  const form = useRef<HTMLFormElement>(null);
  const [removing, setRemoving] = useState(false);
  const [begin] = useState(() => firstEmpty(draft));
  const busy = attempt?.step === "busy";
  const failed = attempt?.step === "failed" ? attempt : null;
  const overTron = draft.via === "tron";
  const fields = { draft, locked: busy, onEdit };
  const code = useCodeInput(draft.code, (typed) => onEdit({ code: typed }));
  // The last character connects, like on the page that asks for it.
  const sent = useRef(draft.code);
  useEffect(() => {
    if (draft.asks !== "code" || draft.code.length !== CODE_LENGTH || draft.code === sent.current) return;
    sent.current = draft.code;
    onSubmit("connect");
  });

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
  const text = attempt && attempt.step !== "key" ? attempt.text : removing ? `Remove ${draft.name || defaultName(draft)} from your saved machines?` : hint(draft, keychain?.seals);

  return (
    <form ref={form} className="connect-form" noValidate onSubmit={submit}>
      {overTron ? (
        <div className="connect-grid">
          <Field
            label="Link"
            need="url"
            wide={!more && !draft.asks}
            className="font-mono"
            inputMode="url"
            value={draft.url}
            readOnly={busy}
            onChange={(e) => onEdit({ url: e.target.value })}
          />
          {draft.asks === "code" && <Field label="Code" need="code" className="font-mono" {...code} enterKeyHint="go" readOnly={busy} />}
          {draft.asks === "password" && (
            <Field
              label="Password"
              need="code"
              type="password"
              autoComplete="current-password"
              value={draft.code}
              readOnly={busy}
              onChange={(e) => onEdit({ code: e.target.value })}
            />
          )}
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
