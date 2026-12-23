import { useEffect, useId, useRef, useState, type SyntheticEvent } from "react";
import { ChevronDown } from "lucide-react";
import { addPortForward } from "../../../services/portForwards";
import type { PortForwardSpec, PortForwardType } from "../../../types";
import { readPlace } from "../../../utils/portForward";
import { cleanConnectError } from "../../../utils/reconnect";
import { Field } from "../../connect/Field";

interface PortForwardFormProps {
  sessionId: string;
  machine: string;
  /** Below a list of forwards, set apart by a line. */
  openInside: boolean;
}

const toPort = (text: string) => (text.trim() ? Number(text) : undefined);

export function PortForwardForm({ sessionId, machine, openInside }: PortForwardFormProps) {
  const [type, setType] = useState<PortForwardType>("local");
  const [there, setThere] = useState("");
  const [here, setHere] = useState("");
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  /** `missing`: the one field that is needed is empty or unreadable. */
  const [problem, setProblem] = useState<{ text: string; missing?: boolean } | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const kind = useId();

  const spec = (): PortForwardSpec | string => {
    const localPort = toPort(here);
    if (type === "dynamic") return { type, localPort };
    if (type === "remote") return localPort ? { type, remotePort: toPort(there) ?? 0, localPort } : "Type the port on this side, like 3000.";
    const place = readPlace(there);
    return place ? { type, remoteHost: place.host, remotePort: place.port, localPort } : "Type a port, like 5173, or a host and port, like db:5432.";
  };

  useEffect(() => {
    if (problem?.missing) form.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus();
  }, [problem]);

  const submit = async (e: SyntheticEvent) => {
    e.preventDefault();
    if (busy) return;
    const wanted = spec();
    if (typeof wanted === "string") return setProblem({ text: wanted, missing: true });
    setBusy(true);
    setProblem(null);
    try {
      const forward = await addPortForward(sessionId, wanted, keep);
      if (forward.status === "error") return setProblem({ text: forward.error || "That port could not be forwarded." });
      setThere("");
      setHere("");
      form.current?.querySelector("input")?.focus();
    } catch (e) {
      setProblem({ text: cleanConnectError((e as Error).message) });
    } finally {
      setBusy(false);
    }
  };

  const edit = (set: (text: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setProblem(null);
  };
  const digits = (set: (text: string) => void) => (e: { target: { value: string } }) => edit(set)({ target: { value: e.target.value.replace(/\D/g, "") } });

  return (
    <form ref={form} data-testid="port-forward-form" data-inside={openInside || undefined} onSubmit={submit}>
      <label htmlFor={kind}>Forward a port</label>
      <div className="field">
        <select
          id={kind}
          value={type}
          onChange={(e) => {
            setType(e.target.value as PortForwardType);
            setProblem(null);
          }}
        >
          <option value="local">Open a port of {machine} here</option>
          <option value="remote">Open a port from here on {machine}</option>
          <option value="dynamic">Send traffic through {machine} (SOCKS)</option>
        </select>
        <ChevronDown aria-hidden />
      </div>
      <div className="ports-pair">
        {type !== "dynamic" && (
          <Field
            label={`On ${machine}`}
            data-first={type === "local" || undefined}
            className="font-mono"
            inputMode={type === "local" ? "url" : "numeric"}
            placeholder={type === "local" ? "5173" : "Any"}
            aria-invalid={(problem?.missing && type === "local") || undefined}
            value={there}
            onChange={type === "local" ? edit(setThere) : digits(setThere)}
          />
        )}
        <Field
          label="Here"
          className="font-mono"
          inputMode="numeric"
          placeholder={type === "local" ? "Same" : type === "dynamic" ? "1080" : "3000"}
          aria-invalid={(problem?.missing && type === "remote") || undefined}
          value={here}
          onChange={digits(setHere)}
        />
        <button type="submit" className="button" data-kind="primary" aria-disabled={busy}>Forward</button>
      </div>
      <label className="check">
        <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        Do this every time {machine} connects
      </label>
      <p role="status" data-failed={!!problem || undefined}>{problem?.text}</p>
    </form>
  );
}
