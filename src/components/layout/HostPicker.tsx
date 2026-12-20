import { useState } from "react";
import {
  Monitor,
  Plus,
  RefreshCw,
  Search,
  List,
  ChevronLeft,
  Network,
  FileKey2,
} from "lucide-react";
import { isGatewayMode, isSshOnly } from "../../services/mode";
import { cleanConnectError } from "../../utils/reconnect";
import type { Destination } from "../../services/connectionTargets";
import "./connections.css";

type Source = "tailscale" | "openssh";
type Result = { rows: Destination[]; busy?: boolean; error?: string };
interface Props {
  saved: { id: string; name: string; address: string }[];
  selected?: string;
  onSelect: (id?: string) => void;
  onChoose: (host: Destination) => void;
  ssh?: boolean;
  disabled?: boolean;
}

export default function HostPicker({
  saved,
  selected,
  onSelect,
  onChoose,
  ssh,
  disabled,
}: Props) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [results, setResults] = useState<Partial<Record<Source, Result>>>({});
  const filter = (text: string) =>
    text.toLowerCase().includes(query.trim().toLowerCase());
  const choose = (fn: () => void) => {
    fn();
    setExpanded(false);
  };
  const load = async (source: Source) => {
    if (results[source]?.busy) return;
    setResults((state) => ({
      ...state,
      [source]: { rows: state[source]?.rows || [], busy: true },
    }));
    try {
      const rows = await window.electron.ipcRenderer.invoke(
        "connections.discover",
        { source, refresh: !!results[source] },
      );
      if (!Array.isArray(rows))
        throw Error("Update the Tron host to enable discovery.");
      setResults((state) => ({ ...state, [source]: { rows } }));
    } catch (e) {
      const error =
        e instanceof Error
          ? cleanConnectError(e.message)
          : "Discovery unavailable.";
      setResults((state) => ({ ...state, [source]: { rows: [], error } }));
    }
  };
  const discovered = (source: Source, label: string) => {
    const result = results[source];
    const rows = result?.rows.filter((row) =>
      filter([row.name, row.host, row.dns, row.username].join(" ")),
    );
    return (
      <div className="host-group">
        <button
          type="button"
          className="host-source"
          disabled={disabled || result?.busy}
          onClick={() => void load(source)}
          aria-label={result ? "Refresh " + label : "Load " + label}
        >
          {source === "tailscale" ? <Network /> : <FileKey2 />}
          {label}
          {result ? (
            <RefreshCw className={result.busy ? "animate-spin" : ""} />
          ) : (
            <span>Load</span>
          )}
        </button>
        {result?.error && <p role="alert">{result.error}</p>}
        {result && !result.busy && !result.error && !rows?.length && (
          <p>
            {query
              ? "No matches."
              : source === "openssh"
                ? "No direct aliases in ~/.ssh/config."
                : "No other devices found."}
          </p>
        )}
        {rows?.map((row) => (
          <button
            type="button"
            className="host-row"
            key={row.host + row.name}
            disabled={disabled || result?.busy}
            title={[row.dns || row.name, row.host].join(" · ")}
            onClick={() => choose(() => onChoose(row))}
          >
            {source === "tailscale" ? (
              <i
                data-online={!!row.online}
                aria-label={row.online ? "Online" : "Offline"}
              />
            ) : (
              <Monitor />
            )}
            <span>
              {row.name}
              <small>
                {row.host}
                {row.port ? ":" + row.port : ""}
                {row.online === false ? " · Offline" : ""}
              </small>
            </span>
          </button>
        ))}
      </div>
    );
  };
  const filtered = saved.filter((row) => filter(row.name + " " + row.address));
  return (
    <aside className="host-picker" data-expanded={expanded}>
      <button
        className="host-open"
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
      >
        {expanded ? <ChevronLeft /> : <List />}
        {expanded ? "Back to connection" : "Saved hosts & discovery"}
      </button>
      <div className="host-list">
        <label className="provider-control">
          <Search />
          <input
            type="search"
            onKeyDown={(e) => {
              if (e.key === "Enter") e.preventDefault();
            }}
            aria-label="Search connections"
            placeholder="Search connections"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="host-row new-host"
          disabled={disabled}
          onClick={() => choose(() => onSelect())}
        >
          <Plus />
          New connection
        </button>
        <h3>Saved</h3>
        {filtered.map((row) => (
          <button
            type="button"
            className="host-row"
            key={row.id}
            disabled={disabled}
            aria-pressed={selected === row.id}
            onClick={() => choose(() => onSelect(row.id))}
          >
            <Monitor />
            <span>
              {row.name}
              <small>{row.address}</small>
            </span>
          </button>
        ))}
        {!filtered.length && (
          <p>{query ? "No matches." : "Saved connections will appear here."}</p>
        )}
        {!isSshOnly() && !isGatewayMode() && (
          <>
            {discovered("tailscale", "Tailscale")}
            {ssh && discovered("openssh", "OpenSSH")}
            <p>
              Lists come from the Tron host. Choose a device to fill in its
              address.
            </p>
          </>
        )}
      </div>
    </aside>
  );
}
