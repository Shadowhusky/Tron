import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type changes from "../../../shared/changes.cjs";
import type { LastWords } from "../../../shared/transcript.cjs";
import { useLayout } from "../../contexts/LayoutContext";
import { useLastSaid } from "../../services/lastSaid";
import { useLimits, type Reached } from "../limits/useLimits";
import { sayDone, sayTime, useAmounts } from "./amounts";
import type { Side, Tries } from "./tries";

const EVERY_MS = 10_000;

/** In one line, how far it is. */
function sayState({ attempt, needsYou }: Pick<Side, "attempt" | "needsYou">, limit?: Reached, amount?: Partial<changes.Amount>, said?: LastWords | null) {
  if (needsYou) return "Needs you";
  if (limit) return limit.goesOn ? limit.text : limit.name;
  if (!attempt) return "Making its copy";
  if (attempt.isCut) return "Stopped before it had finished";
  if (attempt.doneAt) return amount ? sayDone(amount) : "Done";
  if (!attempt.toldAt) return attempt.isStuck ? "Not ready, have a look" : "Starting";
  return said?.text && !said.isAsked ? said.text : "Working";
}

function Card({ side: { name, sessionId = "", attempt, needsYou }, amount, onShow }: { side: Side; amount?: Partial<changes.Amount>; onShow: () => void }) {
  const { toldAt, doneAt, isCut, isStuck } = attempt ?? {};
  const works = !!toldAt && !doneAt;
  const limit = useLimits().find(({ sessions }) => sessions.includes(sessionId));
  const said = useLastSaid(sessionId, works);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!works) return;
    const timer = setInterval(() => setNow(Date.now()), EVERY_MS);
    return () => clearInterval(timer);
  }, [works]);
  return (
    <button type="button" className="two-card" disabled={!attempt} title={attempt && `Go to ${name}`} onClick={onShow}>
      <span className="state-slot" aria-hidden>{needsYou || isStuck || limit || isCut ? <i className="dot" data-needs={needsYou || isStuck || undefined} data-off={!(needsYou || isStuck) || undefined} /> : doneAt ? <Check /> : <i className="spinner" />}</span>
      <b>{name}</b>
      <time>{toldAt && !isCut ? sayTime((doneAt ?? now) - toldAt) : ""}</time>
      <span className="two-says" data-needs={needsYou || isStuck || undefined}>{sayState({ attempt, needsYou }, limit, amount, said)}</span>
    </button>
  );
}

/** Two agents try the same request in sessions of their own. What they do is seen from where they were asked. */
export function TwoCards({ sessionId, tries }: { sessionId: string; tries: Tries }) {
  const { sessions, revealSession, openAppSession } = useLayout();
  const goTo = (id = "") => void (sessions.has(id) ? revealSession(id) : openAppSession(id));
  const amounts = useAmounts(sessionId, tries);
  return (
    <div className="two-cards" role="group" aria-label={tries.sides.length > 1 ? "Two agents try the same" : "An agent tries it"} data-testid="two-cards">
      {tries.sides.map((side, at) => (
        <Card key={at} side={side} amount={amounts.get(side.attempt?.copy ?? "")} onShow={() => goTo(side.sessionId)} />
      ))}
    </div>
  );
}
