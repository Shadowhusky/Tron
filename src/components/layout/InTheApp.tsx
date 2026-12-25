import { useState } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import type { OpenInTheApp } from "../../hooks/useInTheApp";
import { placeOf, type AppSession } from "../../services/appSessions";

const noteOf = ({ needsYou, away, from }: AppSession) =>
  needsYou ? <span className="needs-you">Needs you</span> : away !== undefined ? "Offline" : from ? placeOf(from) : "In the app";

/** A press opens the same shell. */
export function InTheApp({ name, colour, list, onDone }: OpenInTheApp & { onDone?: () => void }) {
  const { openAppSession } = useLayout();
  const [opening, setOpening] = useState("");
  const open = async (session: AppSession) => {
    if (opening) return;
    setOpening(session.id);
    await openAppSession(session.id).finally(() => setOpening(""));
    onDone?.();
  };
  return (
    <ul aria-label={`Open in the app on ${name}`}>
      {list.map((session) => (
        <li key={session.id} className="session">
          <div className="session-row" data-line={colour} data-elsewhere data-lost={session.away !== undefined || undefined}>
            <span className="session-state" aria-hidden>
              {(opening === session.id || session.working) && <i className="spinner" />}
            </span>
            <button type="button" className="session-open" title={session.name} onClick={() => void open(session)}>
              <span>{session.name}</span>
            </button>
            <span className="session-note">{noteOf(session)}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The same under the name of its machine, for a page that has no session of its own there. */
export function InTheAppAlone(props: OpenInTheApp & { onDone?: () => void }) {
  return (
    <section className="machine" data-line={props.colour} aria-label={props.name}>
      <header>
        <i className="dot" aria-hidden />
        <h2>{props.name}</h2>
      </header>
      <InTheApp {...props} />
    </section>
  );
}
