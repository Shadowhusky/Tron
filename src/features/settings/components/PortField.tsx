import { useEffect, useState } from "react";
import { TextField } from "../../../components/ui/TextField";
import { portIsFree } from "../useWebServer";

interface PortFieldProps {
  port: number;
  /** The port Tron itself is on now, which is not "taken". */
  own: number | null;
  onSave: (port: number) => void;
}

const valid = (text: string) => /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65535;

/** The port, checked while it is typed and changed with Enter. */
export function PortField({ port, own, onSave }: PortFieldProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const [busyPort, setBusyPort] = useState<number | null>(null);
  const text = typed ?? String(port);
  const changed = typed !== null && Number(typed) !== port;

  useEffect(() => {
    if (!changed || !valid(text) || Number(text) === own) return;
    let gone = false;
    const timer = setTimeout(async () => {
      const free = await portIsFree(Number(text)).catch(() => true);
      if (!gone) setBusyPort(free ? null : Number(text));
    }, 400);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, [changed, text, own]);

  const save = () => {
    if (!valid(text)) return;
    if (changed) onSave(Number(text));
    setTyped(null);
  };
  const problem =
    changed && !valid(text) ? "Use a number between 1 and 65535."
    : changed && busyPort === Number(text) ? `Another program is using ${text}.`
    : "";

  return (
    <div className="setting">
      <span className="setting-text">
        <b>Port</b>
        <small role="status" data-failed={!!problem || undefined}>
          {problem || "The number at the end of the address. Changing it ends sessions open in a browser."}
        </small>
      </span>
      <TextField
        label="Port"
        className="port-field"
        inputMode="numeric"
        maxLength={5}
        data-testid="web-server-port"
        aria-invalid={!!problem || undefined}
        value={text}
        onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
        onBlur={() => !changed && setTyped(null)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            // Without this the same key press would answer the question that may open.
            e.preventDefault();
            save();
          }
          if (e.key === "Escape" && typed !== null) {
            e.preventDefault();
            setTyped(null);
          }
        }}
      >
        <button type="button" data-hidden={!changed || undefined} disabled={!valid(text)} onClick={save}>
          Save
        </button>
      </TextField>
    </div>
  );
}
