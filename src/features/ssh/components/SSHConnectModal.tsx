import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Server,
  X,
  ArrowRight,
  FileKey,
  LockKeyhole,
  KeyRound,
  Fingerprint,
  Trash2,
  Folder,
  LoaderCircle,
} from "lucide-react";
import type { ResolvedTheme } from "../../../contexts/ThemeContext";
import type { SSHConnectionConfig, SSHAuthMethod } from "../../../types";
import { isElectronApp } from "../../../utils/platform";
import { isSshOnly } from "../../../services/mode";
import {
  sshTarget,
  type Destination,
} from "../../../services/connectionTargets";
import { cleanConnectError } from "../../../utils/reconnect";
import FolderPickerModal from "../../../components/ui/FolderPickerModal";
import HostPicker from "../../../components/layout/HostPicker";

type Profile = SSHConnectionConfig & {
  savedPassword?: string;
  savedPassphrase?: string;
};
interface Props {
  profileId?: string;
  show: boolean;
  resolvedTheme: ResolvedTheme;
  onConnect: (config: SSHConnectionConfig) => Promise<void>;
  onClose: () => void;
  preventClose?: boolean;
}
function fresh(): Profile {
  return {
    id:
      crypto.randomUUID?.() ||
      Date.now().toString(36) + Math.random().toString(36).slice(2),
    name: "",
    host: "",
    username: "",
    port: 22,
    authMethod: "agent",
    privateKeyPath: "~/.ssh/id_ed25519",
  };
}
const methods = [
  ["agent", "SSH agent", KeyRound],
  ["password", "Password", LockKeyhole],
  ["key", "Key file", FileKey],
] as const;
type Action = "Connect" | "Test" | "Save" | "Remove";
export default function SSHConnectModal(props: Props) {
  return props.show ? <ConnectionForm {...props} /> : null;
}
function ConnectionForm({
  profileId,
  resolvedTheme,
  onConnect,
  onClose,
  preventClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [draft, setDraft] = useState<Profile>(fresh);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<Action | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState(false);
  const [check, setCheck] = useState<{ pin: string; action: Action } | null>(
    null,
  );
  const [remove, setRemove] = useState(false);
  const [picker, setPicker] = useState(false);
  const ipc = window.electron.ipcRenderer;
  const saved = profiles.find((p) => p.id === draft.id);
  const host = draft.host.trim().replace(/^\[|\]$/g, "");
  const user = draft.username.trim();
  const valid =
    !!host &&
    !!user &&
    draft.port >= 1 &&
    draft.port <= 65535 &&
    Number.isInteger(draft.port) &&
    !/[\s/@?#]/.test(host);
  const pinned =
    profiles.find(
      (p) =>
        p.host.toLowerCase() === host.toLowerCase() &&
        p.port === draft.port &&
        p.fingerprint,
    )?.fingerprint || draft.fingerprint;
  function feedback(text = "", fail = false) {
    setNotice(text);
    setError(fail);
  }
  function clear() {
    setCheck(null);
    feedback();
    setRemove(false);
  }
  function patch(changes: Partial<Profile>) {
    clear();
    setDraft((previous) => {
      const different =
        (changes.host !== undefined && changes.host !== previous.host) ||
        (changes.port !== undefined && changes.port !== previous.port);
      return {
        ...previous,
        ...(different
          ? {
              fingerprint: undefined,
              password: "",
              passphrase: "",
              saveCredentials: false,
            }
          : {}),
        ...changes,
      };
    });
  }
  const choose = (row?: Destination) => {
    clear();
    setDraft({
      ...fresh(),
      name: row?.name || "",
      host: row?.host || "",
      username: row?.username || "",
      port: row?.port || 22,
      ...(row?.privateKeyPath
        ? { privateKeyPath: row.privateKeyPath, authMethod: "key" }
        : {}),
    });
  };
  const select = (id?: string) => {
    const row = profiles.find((p) => p.id === id);
    if (!row) return choose();
    clear();
    setDraft({
      ...row,
      password: row.savedPassword,
      passphrase: row.savedPassphrase,
    });
  };
  useLayoutEffect(() => {
    const el = dialog.current!;
    if (!picker) el.showModal();
    return () => el.close();
  }, [picker]);
  useEffect(() => {
    let current = true;
    ipc
      .invoke("ssh.profiles.read")
      .then((data) => {
        if (current && Array.isArray(data)) {
          setProfiles(data);
          setReady(true);
          const row: Profile | undefined = data.find(
            (p: Profile) => p.id === profileId,
          );
          if (row)
            setDraft({
              ...row,
              password: row.savedPassword,
              passphrase: row.savedPassphrase,
            });
        }
      })
      .catch(() => {
        if (current)
          feedback(
            "Could not read the saved hosts. Reopen this window to retry.",
            true,
          );
      });
    return () => {
      current = false;
    };
  }, [ipc, profileId]);
  const act = async (action: Action, confirmed?: string) => {
    if (busy || !ready) return;
    setBusy(action);
    feedback();
    setCheck(null);
    try {
      if (action !== "Remove" && !valid)
        throw Error("Enter a valid host, port (1–65535) and username.");
      const auth = draft.authMethod;
      const config: SSHConnectionConfig = {
        id: draft.id,
        host,
        username: user,
        port: draft.port,
        name: draft.name.trim() || user + "@" + host,
        authMethod: auth,
        privateKeyPath:
          auth === "key" ? draft.privateKeyPath?.trim() : undefined,
        password: auth === "password" ? draft.password : undefined,
        passphrase: auth === "key" ? draft.passphrase : undefined,
        saveCredentials: auth !== "agent" && !!draft.saveCredentials,
        fingerprint: pinned || confirmed,
      };
      if (action === "Connect" || action === "Test") {
        if (auth === "password" && !config.password)
          throw Error("Enter a password.");
        if (auth === "key" && !config.privateKeyPath)
          throw Error("Enter the path to a private key on the Tron host.");
        if (!config.fingerprint) {
          const pin = await ipc.invoke("ssh.inspectHost", {
            host,
            port: config.port,
          });
          if (!/^SHA256:[\w+/]{43}$/.test(pin))
            throw Error("Update the Tron server to verify this host.");
          setCheck({ pin, action });
          requestAnimationFrame(() =>
            dialog.current
              ?.querySelector(".ssh-pin")
              ?.scrollIntoView({ block: "nearest" }),
          );
          return;
        }
        if (confirmed)
          setDraft((prev) => ({ ...prev, fingerprint: confirmed }));
        if (action === "Test") {
          const start = performance.now();
          const result = await ipc.invoke("ssh.testConnection", config);
          if (!result?.success)
            throw Error(result?.error || "SSH test failed.");
          feedback(
            "Authenticated in " +
              Math.round(performance.now() - start) +
              " ms. No shell opened.",
          );
          return;
        }
        await onConnect(config);
      } else {
        const updated = profiles.filter((p) => p.id !== draft.id);
        if (action === "Save") {
          const { password, passphrase, ...profile } = config;
          updated.push({
            ...profile,
            savedPassword: config.saveCredentials ? password : undefined,
            savedPassphrase: config.saveCredentials ? passphrase : undefined,
          });
        }
        if (!(await ipc.invoke("ssh.profiles.write", updated)))
          throw Error("Could not save the host list. Check permissions.");
        setProfiles(updated);
        setRemove(false);
        if (action === "Remove") choose();
        feedback(
          action === "Remove"
            ? "Connection removed."
            : "Saved on the Tron host.",
        );
      }
      window.dispatchEvent(new Event("tron:ssh-profiles-changed"));
    } catch (e) {
      feedback(
        cleanConnectError(
          e instanceof Error ? e.message : "Connection failed.",
        ),
        true,
      );
    } finally {
      setBusy(null);
    }
  };
  const updateHost = (raw: string) => patch({ host: raw });
  const normalizeHost = () => {
    const parsed = sshTarget(draft.host);
    if (parsed && /@|^ssh\s|^ssh:\/\/|:\d+$/.test(draft.host))
      patch({ ...parsed, username: parsed.username || draft.username });
  };
  const browse = async () => {
    if (!isElectronApp()) return setPicker(true);
    try {
      const file = await ipc.invoke("ssh.chooseKey");
      if (file) patch({ privateKeyPath: file });
    } catch {
      feedback(
        "Could not open file picker. Enter the key path directly.",
        true,
      );
    }
  };
  const method = (authMethod: SSHAuthMethod) => patch({ authMethod });
  return (
    <>
      <dialog
        className="remote-dialog setup-dialog host-dialog"
        ref={dialog}
        aria-labelledby="ssh-heading"
        onCancel={(e) => {
          e.preventDefault();
          if (!preventClose && !busy) onClose();
        }}
      >
        <header>
          <Server size={19} />
          <h2 id="ssh-heading">SSH Connection</h2>
          <span />
          {!preventClose && (
            <button
              disabled={!!busy}
              aria-label="Close SSH connection"
              onClick={onClose}
            >
              <X size={17} />
            </button>
          )}
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!remove && !check) void act("Connect");
          }}
        >
          <div className="connection-body">
            <HostPicker
              ssh
              saved={profiles.map((p) => ({
                ...p,
                address: p.username + "@" + p.host + ":" + p.port,
              }))}
              selected={saved?.id}
              onSelect={select}
              onChoose={choose}
              disabled={!!busy}
            />
            <div className="host-fields">
              <fieldset disabled={!!busy} className="provider-fields">
                <div className="provider-wide ssh-target">
                  <label>
                    <span>Host</span>
                    <input
                      className="provider-input"
                      autoFocus
                      autoComplete="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      placeholder="Host or user@host"
                      value={draft.host}
                      onBlur={normalizeHost}
                      onChange={(e) => updateHost(e.target.value)}
                      onPaste={(e) => {
                        const dest = sshTarget(e.clipboardData.getData("text"));
                        if (dest) {
                          e.preventDefault();
                          patch({
                            ...dest,
                            username: dest.username || draft.username,
                          });
                        }
                      }}
                    />
                  </label>
                  <label>
                    <span>Port</span>
                    <input
                      className="provider-input"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={65535}
                      value={draft.port || ""}
                      onChange={(e) => patch({ port: Number(e.target.value) })}
                    />
                  </label>
                </div>
                <label>
                  <span>Username</span>
                  <input
                    className="provider-input"
                    autoCapitalize="off"
                    autoComplete="off"
                    value={draft.username || ""}
                    onChange={(e) => patch({ username: e.target.value })}
                    placeholder="dev"
                  />
                </label>
                <label>
                  <span>
                    Name <em>Optional</em>
                  </span>
                  <input
                    className="provider-input"
                    value={draft.name}
                    onChange={(e) => patch({ name: e.target.value })}
                    placeholder="Office workstation"
                  />
                </label>
                <div className="provider-wide">
                  <div className="provider-model-heading">Authentication</div>
                  <div
                    className="ssh-methods"
                    role="group"
                    aria-label="Authentication"
                  >
                    {methods.map(([id, label, Icon]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={draft.authMethod === id}
                        onClick={() => method(id)}
                      >
                        <Icon />
                        {label}
                      </button>
                    ))}
                  </div>
                  {draft.authMethod === "agent" && (
                    <p>Use keys loaded in the SSH agent on the Tron host.</p>
                  )}
                </div>
                {draft.authMethod === "password" && (
                  <label className="provider-wide">
                    <span>Password</span>
                    <input
                      className="provider-input"
                      type="password"
                      autoComplete="off"
                      value={draft.password || ""}
                      onChange={(e) => patch({ password: e.target.value })}
                    />
                  </label>
                )}
                {draft.authMethod === "key" && (
                  <>
                    <label className="provider-wide">
                      <span>Private key on host</span>
                      <div className="ssh-key-row">
                        <input
                          className="provider-input"
                          value={draft.privateKeyPath || ""}
                          onChange={(e) =>
                            patch({ privateKeyPath: e.target.value })
                          }
                          placeholder="~/.ssh/id_ed25519"
                        />
                        {!isSshOnly() && (
                          <button
                            type="button"
                            aria-label="Browse keys"
                            onClick={browse}
                          >
                            <Folder size={16} />
                          </button>
                        )}
                      </div>
                    </label>
                    <label className="provider-wide">
                      <span>
                        Passphrase <em>Optional</em>
                      </span>
                      <input
                        type="password"
                        className="provider-input"
                        autoComplete="off"
                        value={draft.passphrase || ""}
                        onChange={(e) => patch({ passphrase: e.target.value })}
                      />
                    </label>
                  </>
                )}
                {draft.authMethod !== "agent" && (
                  <label className="ssh-store provider-wide">
                    <input
                      type="checkbox"
                      checked={!!draft.saveCredentials}
                      onChange={(e) =>
                        patch({ saveCredentials: e.target.checked })
                      }
                    />
                    Store this secret in the host’s profile file (plain text)
                  </label>
                )}
                <div className="ssh-pin provider-wide" data-check={!!check}>
                  <Fingerprint size={21} />
                  <div>
                    Host fingerprint
                    <code>{check?.pin || pinned || "Not verified yet"}</code>
                    {check && (
                      <p className="hint">
                        Check this fingerprint with the host administrator
                        before trusting {host}.
                      </p>
                    )}
                  </div>
                </div>
              </fieldset>
            </div>
          </div>
          <div role="status" data-error={error} className="remote-status">
            {busy ? (
              <>
                <LoaderCircle size={15} className="animate-spin" />
                Working…
              </>
            ) : remove ? (
              "Remove this saved connection?"
            ) : check ? (
              "Verify the host key above to continue."
            ) : (
              notice ||
              "Paste an SSH address or a simple ssh command into Host."
            )}
          </div>
          <footer className="setup-actions">
            {saved && !check && (
              <button
                disabled={!!busy}
                type="button"
                aria-label={remove ? "Cancel removal" : "Remove connection"}
                onClick={() => {
                  feedback();
                  setRemove(!remove);
                }}
              >
                {remove ? "Cancel" : <Trash2 size={15} />}
              </button>
            )}
            <span style={{ flex: 1 }} />
            {remove ? (
              <button
                disabled={!!busy}
                type="button"
                onClick={() => void act("Remove")}
              >
                Remove
              </button>
            ) : check ? (
              <>
                <button type="button" onClick={() => setCheck(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => void act(check.action, check.pin)}
                >
                  Trust & {check.action.toLowerCase()}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={!ready || !!busy || !valid}
                  onClick={() => void act("Test")}
                >
                  Test
                </button>
                <button
                  type="button"
                  disabled={!ready || !!busy || !valid}
                  onClick={() => void act("Save")}
                >
                  Save
                </button>
                <button
                  type="submit"
                  className="primary"
                  disabled={!ready || !!busy || !valid}
                >
                  Connect <ArrowRight size={15} />
                </button>
              </>
            )}
          </footer>
        </form>
      </dialog>
      <FolderPickerModal
        show={picker}
        mode="file"
        resolvedTheme={resolvedTheme}
        initialPath="~/.ssh"
        onSelect={(file) => patch({ privateKeyPath: file })}
        onClose={() => setPicker(false)}
      />
    </>
  );
}
