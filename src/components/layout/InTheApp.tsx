import { useState, useSyncExternalStore } from "react";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines } from "../../contexts/MachineContext";
import { appSessions, watchAppSessions, type AppSession } from "../../services/appSessions";

function useOnlyInTheApp() {
  const list = useSyncExternalStore(watchAppSessions, appSessions);
  const { sessions } = useLayout();
  return list.filter(({ id }) => !sessions.has(id));
}

function Rows({ list, onDone }: { list: AppSession[]; onDone?: () => void }) {
  const { openAppSession } = useLayout();
  const { here } = useMachines();
  const [opening, setOpening] = useState("");
  const open = async (session: AppSession) => {
    if (opening) return;
    setOpening(session.id);
    await openAppSession(session.id).finally(() => setOpening(""));
    onDone?.();
  };
  return (
    <ul aria-label={`Open in the app on ${here.name}`}>
      {list.map((session) => (
        <li key={session.id} className="session">
          <div className="session-row" data-line={here.colour} data-elsewhere>
            <span className="session-state" aria-hidden>
              {(opening === session.id || session.working) && <i className="spinner" />}
            </span>
            <button type="button" className="session-open" title={session.name} onClick={() => void open(session)}>
              <span>{session.name}</span>
            </button>
            <span className="session-note">{session.needsYou ? <span className="needs-you">Needs you</span> : "In the app"}</span>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The terminals that are open in the app on this computer and not here. A press opens the same shell. */
export function InTheApp({ onDone }: { onDone?: () => void }) {
  const list = useOnlyInTheApp();
  return list.length ? <Rows list={list} onDone={onDone} /> : null;
}

/** The same under the computer's name, for a page that has no session of its own there. */
export function InTheAppAlone({ onDone }: { onDone?: () => void }) {
  const list = useOnlyInTheApp();
  const { here } = useMachines();
  if (!list.length) return null;
  return (
    <section className="machine" data-line={here.colour} aria-label={here.name}>
      <header>
        <i className="dot" aria-hidden />
        <h2>{here.name}</h2>
      </header>
      <Rows list={list} onDone={onDone} />
    </section>
  );
}
