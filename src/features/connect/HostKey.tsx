import { useEffect, useRef } from "react";
import type { Attempt } from "./attempt";

interface HostKeyProps {
  host: string;
  attempt: Attempt;
  onTrust: () => void;
  onForget: () => void;
  onCancel: () => void;
}

const SHOW_KEYS = "cat /etc/ssh/ssh_host_*_key.pub | ssh-keygen -lf -";

/** Who is answering? Nothing is sent to a machine before this has a yes. */
export function HostKey({ host, attempt, onTrust, onForget, onCancel }: HostKeyProps) {
  const box = useRef<HTMLDivElement>(null);
  // Focus goes to the question, never to the yes: an extra Enter must not answer it.
  useEffect(() => box.current?.focus({ preventScroll: true }), []);

  const busy = attempt.step === "busy";
  const pin = attempt.step === "key" || busy ? attempt.pin : undefined;
  const was = attempt.step === "key" ? attempt.was : undefined;
  const testing = (attempt.step === "key" || busy) && attempt.goal === "test";

  return (
    <div ref={box} className="connect-key" role="group" aria-labelledby="connect-key-title" tabIndex={-1} data-testid="host-key">
      <h3 id="connect-key-title" data-failed={!!was || undefined}>
        {was ? "This machine's key has changed" : "Is this the right machine?"}
      </h3>
      {was ? (
        <>
          <p>
            {host} answered with another key than before. That is normal after it was installed again. If it was not,
            somebody may be standing in for it. Nothing was sent.
          </p>
          <dl>
            <dt>Before</dt>
            <dd><code>{was}</code></dd>
            <dt>Now</dt>
            <dd><code>{pin}</code></dd>
          </dl>
        </>
      ) : (
        <>
          <p>Tron has not connected to {host} before. The machine that answered has this key:</p>
          <code>{pin}</code>
          <p>Compare it with the keys of the machine itself. This command shows them there:</p>
          <code>{SHOW_KEYS}</code>
        </>
      )}
      <footer className="connect-end">
        <p role="status">{busy ? attempt.text : ""}</p>
        <button type="button" className="button" data-kind="ghost" onClick={onCancel}>Cancel</button>
        {was ? (
          <button type="button" className="button" onClick={onForget}>Forget the old key</button>
        ) : (
          <button type="button" className="button" data-kind="primary" aria-disabled={busy} onClick={() => !busy && onTrust()}>
            {busy ? (testing ? "Testing" : "Connecting") : testing ? "It matches, test" : "It matches, connect"}
          </button>
        )}
      </footer>
    </div>
  );
}
