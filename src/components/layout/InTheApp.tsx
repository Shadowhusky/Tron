import { useState } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import type { OpenInTheApp } from "../../hooks/useInTheApp";
import { noteOfNoShell, placeOf, type AppSession } from "../../services/appSessions";
import { SessionLine } from "./SessionLine";
import { SessionSign } from "./SessionState";

const noteOf = ({ needsYou, away, noShell, from }: AppSession) =>
  needsYou ? <span className="needs-you">Needs you</span> : away !== undefined ? "Offline" : noShell ? noteOfNoShell(noShell) : from ? placeOf(from) : "In the app";

interface InTheAppProps extends OpenInTheApp {
  /** There is room for a second line. */
  preview: boolean;
  onDone?: () => void;
}

/** A press opens the same shell. */
export function InTheApp({ name, colour, list, preview, onDone }: InTheAppProps) {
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
          <div className="session-row" data-line={colour} data-elsewhere data-lost={session.away !== undefined || !!session.noShell || undefined}>
            <SessionSign sessionId={session.id} works={opening === session.id || !!session.working} />
            <button type="button" className="session-open" title={session.name} onClick={() => void open(session)}>
              <span className="session-head">
                <span className="session-name">{session.name}</span>
                <span className="session-note">{noteOf(session)}</span>
              </span>
              {preview && <SessionLine sessionId={session.id} inApp={session} />}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The same under the name of its machine, for a page that has no session of its own there. */
export function InTheAppAlone(props: InTheAppProps) {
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
