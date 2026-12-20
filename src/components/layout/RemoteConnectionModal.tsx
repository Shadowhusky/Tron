import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { ArrowRight, Server, X, LoaderCircle, Trash2 } from "lucide-react";
import type { RemoteServerProfile } from "../../types";
import HostPicker from "./HostPicker";
import { tronTarget } from "../../services/connectionTargets";
import { remoteAddress, probeServer } from "../../services/remoteAddress";

interface Props {
  profileId?: string;
  onConnect: (url: string, signal: AbortSignal) => Promise<void>;
  onClose: () => void;
}
export default function RemoteConnectionModal({
  profileId,
  onConnect,
  onClose,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const active = useRef<AbortController | null>(null);
  const [profiles, setProfiles] = useState<RemoteServerProfile[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState<"saving" | "connecting" | "testing" | null>(
    null,
  );
  const [status, setStatus] = useState("");
  const [remove, setRemove] = useState(false);
  const address = remoteAddress(url);
  const select = (item?: RemoteServerProfile) => {
    setSelected(item?.id || "");
    setName(item?.name || "");
    setUrl(item?.url || "");
    setRemove(false);
    setStatus("");
  };
  const close = () => {
    active.current?.abort();
    onClose();
  };
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => {
      active.current?.abort();
      el.close();
    };
  }, []);
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const items = await window.electron.ipcRenderer.invoke(
          "remote.profiles.read",
        );
        if (!current) return;
        const saved: RemoteServerProfile[] = Array.isArray(items) ? items : [];
        setProfiles(saved);
        if (profileId) select(saved.find((p) => p.id === profileId));
        setReady(true);
      } catch {
        if (current)
          setStatus(
            "Saved connections are unavailable. Enter the address to connect directly.",
          );
      }
    })();
    return () => {
      current = false;
    };
  }, [profileId]);
  const save = async () => {
    if (busy || !ready || (!address && !remove)) return;
    setBusy("saving");
    const updated = profiles.filter((p) => p.id !== selected);
    const item = {
      id: selected || crypto.randomUUID?.() || Date.now().toString(),
      name: name.trim() || new URL(address || "http://localhost").host,
      url: address,
    };
    if (!remove) updated.push(item);
    try {
      if (
        !(await window.electron.ipcRenderer.invoke(
          "remote.profiles.write",
          updated,
        ))
      )
        throw new Error();
      setProfiles(updated);
      select(remove ? undefined : item);
      setStatus(remove ? "Connection removed." : "Saved to Remote Servers.");
      window.dispatchEvent(new Event("tron:remote-profiles-changed"));
    } catch {
      setStatus("Could not save connections. Check the host and retry.");
    } finally {
      setBusy(null);
    }
  };
  const connect = async () => {
    if (busy || active.current || !address) return;
    setBusy("connecting");
    setStatus("Waiting for the server and terminal…");
    const controller = (active.current = new AbortController());
    try {
      await onConnect(address, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      setStatus(
        error instanceof Error
          ? error.message
          : "Could not connect. Check the address and port.",
      );
      active.current = null;
      setBusy(null);
    }
  };
  const probe = async () => {
    if (!address || busy || active.current) return;
    const controller = (active.current = new AbortController());
    setBusy("testing");
    setStatus("Testing the Tron server…");
    try {
      setStatus(await probeServer(address, controller.signal));
    } catch (error) {
      if (!controller.signal.aborted)
        setStatus(
          error instanceof Error ? error.message : "Server did not respond.",
        );
    } finally {
      active.current = null;
      setBusy(null);
    }
  };
  const mixed = location.protocol === "https:" && address.startsWith("http:");
  const invalid = url.trim() && !address;
  return (
    <dialog
      ref={dialog}
      aria-labelledby="remote-heading"
      className="remote-dialog setup-dialog host-dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <Server size={19} />
        <h2 id="remote-heading">Remote server</h2>
        <span />
        <button
          type="button"
          aria-label="Close connection dialog"
          onClick={close}
        >
          <X size={17} />
        </button>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!remove && !mixed) void connect();
        }}
      >
        <div className="connection-body">
          <HostPicker
            saved={profiles.map((item) => ({ ...item, address: item.url }))}
            selected={selected}
            disabled={!!busy}
            onSelect={(id) => select(profiles.find((item) => item.id === id))}
            onChoose={(row) => {
              select();
              setName(row.name);
              setUrl(
                tronTarget(
                  location.protocol === "https:" && row.dns
                    ? row.dns
                    : row.host,
                ),
              );
              setStatus(
                "Address filled from Tailscale. Check the port and test before connecting.",
              );
            }}
          />
          <div className="host-fields">
            <fieldset disabled={!!busy} className="provider-fields">
              <label className="provider-wide">
                <span>Server address</span>
                <input
                  className="provider-input"
                  data-testid="remote-address"
                  autoFocus
                  autoComplete="off"
                  spellCheck={false}
                  autoCapitalize="off"
                  placeholder="192.168.1.10:3888 or https://tron.example.com"
                  value={url}
                  onChange={(e) => {
                    setUrl(e.target.value);
                    setRemove(false);
                    setStatus("");
                  }}
                />
              </label>
              <label className="provider-wide">
                <span>
                  Name <em>Optional</em>
                </span>
                <input
                  className="provider-input"
                  placeholder="Office Mac"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setRemove(false);
                    setStatus("");
                  }}
                />
              </label>
              <div className="test-tron provider-wide">
                <strong>
                  {address ? new URL(address).host : "Tron web server"}
                </strong>
                <p className="hint">
                  {address.startsWith("https:")
                    ? "Secure WebSocket (WSS)"
                    : "HTTP is unencrypted. Use a trusted private network or HTTPS."}
                </p>
                <p className="hint">
                  Use the host’s Web Server address. The default port is 3888.
                  Test checks the handshake without opening a shell.
                </p>
              </div>
            </fieldset>
          </div>
        </div>
        <div className="remote-status" role="status">
          {remove
            ? "Remove this saved connection?"
            : mixed
              ? "This secure page requires an HTTPS server address."
              : invalid
                ? "Enter a host and port or a server URL without a path, credentials or query."
                : status || "Enter an address or choose a device."}
        </div>
        <footer className="setup-actions">
          {selected && (
            <button
              type="button"
              disabled={!!busy}
              aria-label={remove ? "Cancel removal" : "Remove connection"}
              onClick={() => setRemove(!remove)}
            >
              {remove ? "Cancel" : <Trash2 size={15} />}
            </button>
          )}
          <span style={{ flex: 1 }} />
          {!remove && (
            <button
              type="button"
              disabled={!address || mixed || !!busy}
              onClick={() => void probe()}
            >
              {busy === "testing" ? "Testing…" : "Test"}
            </button>
          )}
          <button
            type="button"
            disabled={!!busy || !ready || (!address && !remove)}
            onClick={() => void save()}
          >
            {remove ? "Remove" : "Save"}
          </button>
          {!remove && (
            <button
              type="submit"
              className="primary"
              disabled={!address || mixed || !!busy}
            >
              {busy === "connecting" ? (
                <>
                  <LoaderCircle size={15} className="animate-spin" />
                  Connecting
                </>
              ) : (
                <>
                  Connect
                  <ArrowRight size={15} />
                </>
              )}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  );
}
