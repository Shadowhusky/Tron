import { useState, type ReactNode } from "react";
import { sayAmount, sayFiles } from "../madeText";
import { turn, type Row } from "../requests";
import { showChanges } from "../sheet";

/** The line under an answer: what the request changed, and the way back. What is given joins at the end. */
export function MadeLine({ sessionId, row, children }: { sessionId: string; row: Row; children?: ReactNode }) {
  const [turning, setTurning] = useState(false);
  const [failed, setFailed] = useState(false);
  const undone = row.state === "undone";
  const note = failed ? "The files could not be put back." : row.note;

  const go = async () => {
    if (turning) return;
    setTurning(true);
    try {
      await turn(sessionId, row.id, undone ? "redo" : "undo");
      setFailed(false);
    } catch {
      setFailed(true);
    }
    setTurning(false);
  };

  return (
    <>
      <div className="made">
        {row.files > 0 && (
          <>
            <button type="button" className="quiet-button made-files" title="Show what this request changed" onClick={() => showChanges(sessionId, { against: "request", id: row.id })}>
              {undone ? `${sayFiles(row.back ?? 0)} put back` : `${sayFiles(row.files)} changed`}
              {!undone && <span className="change-count">{sayAmount(row)}</span>}
            </button>
            <button type="button" className="quiet-button" aria-busy={turning || undefined} onClick={go}>{undone ? "Redo" : "Undo"}</button>
          </>
        )}
        {children}
      </div>
      {note && <p className="made-note" role="status">{note}</p>}
    </>
  );
}
