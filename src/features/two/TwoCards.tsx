import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import type changes from "../../../shared/changes.cjs";
import { useLayout } from "../../contexts/LayoutContext";
import { useStatuses } from "../../contexts/MachineContext";
import { useLastSaid } from "../../services/lastSaid";
import { sayDone, sayTime, useAmounts } from "./amounts";
import type { Side, Tries } from "./tries";

const EVERY_MS = 10_000;

function Card({ side: { name, sessionId = "", attempt }, amount, onShow }: { side: Side; amount?: Partial<changes.Amount>; onShow: () => void }) {
  const { toldAt, doneAt } = attempt ?? {};
  const needsYou = !!useStatuses().get(sessionId)?.permission;
  const works = !!toldAt && !doneAt;
  const said = useLastSaid(sessionId, works);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!works) return;
    const timer = setInterval(() => setNow(Date.now()), EVERY_MS);
    return () => clearInterval(timer);
  }, [works]);
  const says = needsYou ? "Needs you" : doneAt ? (amount ? sayDone(amount) : "Done") : !attempt ? "Making its copy" : !toldAt ? "Starting" : said?.text && !said.isAsked ? said.text : "Working";
  return (
    <button type="button" className="two-card" disabled={!attempt} title={attempt && `Go to ${name}`} onClick={onShow}>
      <span className="state-slot" aria-hidden>{needsYou ? <i className="dot" data-needs /> : doneAt ? <Check /> : <i className="spinner" />}</span>
      <b>{name}</b>
      <time>{toldAt ? sayTime((doneAt ?? now) - toldAt) : ""}</time>
      <span className="two-says" data-needs={needsYou || undefined}>{says}</span>
    </button>
  );
}

/** Two agents try the same request in sessions of their own. What they do is seen from where they were asked. */
export function TwoCards({ sessionId, tries }: { sessionId: string; tries: Tries }) {
  const { revealSession } = useLayout();
  const amounts = useAmounts(sessionId, tries);
  return (
    <div className="two-cards" role="group" aria-label="Two agents try the same" data-testid="two-cards">
      {tries.sides.map((side, at) => (
        <Card key={at} side={side} amount={amounts.get(side.attempt?.copy ?? "")} onShow={() => side.sessionId && revealSession(side.sessionId)} />
      ))}
    </div>
  );
}
