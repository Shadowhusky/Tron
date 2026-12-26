import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { keepFocus, ReturnSign } from "./Key";
import type { Approval } from "./approval";

export type Answer = "allow" | "always" | "deny";

/** Nobody reads a question in less. Keys pressed sooner were meant for something else. */
export const READING = 500;

/** One answer per question. Risky ones are asked twice, and a key pressed while typing never counts. */
export function useDecision(approval: Approval | null, onAnswer: (answer: Answer) => void) {
  const [sure, setSure] = useState(false);
  /** A press would count now, and the key shows it. */
  const [counts, setCounts] = useState(false);
  const quietSince = useRef(0);
  const reading = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stir = useCallback(() => {
    quietSince.current = performance.now();
    setCounts(false);
    clearTimeout(reading.current);
    reading.current = setTimeout(setCounts, READING, true);
  }, []);

  useEffect(() => {
    setSure(false);
    if (approval) stir();
    return () => clearTimeout(reading.current);
  }, [approval, stir]);

  const yes = () => {
    if (!approval || performance.now() - quietSince.current < READING) return stir();
    if (approval.danger && !sure) {
      setSure(true);
      return stir();
    }
    onAnswer("allow");
  };
  return { sure, counts, stir, yes, no: () => onAnswer("deny"), always: () => onAnswer("always") };
}

interface DecisionProps {
  approval: Approval;
  machine: { name: string; colour: string };
  decision: ReturnType<typeof useDecision>;
}

const LONG = { characters: 300, lines: 8 };

/** The question the box turns into when the agent needs a yes. */
export function Decision({ approval, machine, decision }: DecisionProps) {
  const { title, code = "", reason, lasting, yes, facts } = approval;
  const said = facts ? facts.map((fact) => fact.join(" ")).join("\n") : code;
  const lines = said.split("\n").length;
  const long = said.length > LONG.characters || lines > LONG.lines;
  const [whole, setWhole] = useState(false);
  const codeId = useId();
  const no = { Run: "Don’t run", Start: "Not yet", Stop: "Let it run", Allow: "Don’t allow" }[yes];

  return (
    <div className="decision" role="alertdialog" aria-label={title} aria-describedby={code || facts ? codeId : undefined} data-testid="approval">
      <h3>{title}</h3>
      {said && (
        <div id={codeId} className="decision-what" data-short={(long && !whole) || undefined}>
          {facts ? (
            <dl className="decision-facts">
              {facts.map(([name, value], n) => (
                <Fragment key={n}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </Fragment>
              ))}
            </dl>
          ) : (
            <pre className="decision-code">{code}</pre>
          )}
        </div>
      )}
      {facts?.length === 0 && <p id={codeId} className="decision-reason">It gets no input.</p>}
      {long && (
        <button type="button" className="text-button" onPointerDown={keepFocus} onClick={() => setWhole(!whole)}>
          {whole ? "Show less" : `Show all ${lines > LONG.lines ? `${lines} lines` : "of it"}`}
        </button>
      )}
      {reason && <p className="decision-reason">{reason}.</p>}
      <div className="box-row decision-row">
        <span className="box-machine" data-line={machine.colour}><i className="dot" /><span>{machine.name}</span></span>
        <span className="box-end">
          <button type="button" className="button" data-kind="ghost" data-testid="approval-deny" onPointerDown={keepFocus} onClick={decision.no}>{no}</button>
          {lasting && (
            <button
              type="button"
              className="button"
              data-kind="ghost"
              data-testid="approval-always"
              title="Until this session ends. Risky commands still ask."
              onPointerDown={keepFocus}
              onClick={decision.always}
            >
              Always allow here
            </button>
          )}
          <span className="key" data-strong={decision.counts || undefined} data-danger={approval.danger || undefined}>
            <button type="button" className="key-main" data-testid="approval-allow" onPointerDown={keepFocus} onClick={decision.yes}>
              <span key={String(decision.sure)}>{decision.sure ? `Yes, ${yes.toLowerCase()}` : yes}</span>
              <ReturnSign />
            </button>
          </span>
        </span>
      </div>
    </div>
  );
}
