import { useEffect, useState, type CSSProperties } from "react";
import { useHandler } from "../../hooks/useHandler";
import { READING } from "../box/Decision";
import { keepFocus } from "../box/Key";
import { sayDone, useAmounts } from "./amounts";
import type { Done } from "./tries";
import { NEITHER } from "./useKeep";

interface KeepWhichProps {
  sessionId: string;
  tries: Done;
  /** The keys mean this question. */
  active: boolean;
  /** Gives back what was in the way. */
  onKeep: (id: string, side: number) => Promise<string | null>;
  onLater: () => void;
}

/** What the box asks while the work of two agents is compared above it. */
export function KeepWhich({ sessionId, tries, active, onKeep, onLater }: KeepWhichProps) {
  const amounts = useAmounts(sessionId, tries);
  const isOne = tries.sides.length === 1;
  const question = isOne ? "Do you keep it?" : "Which one do you keep?";
  /** Nobody reads the question in less. */
  const [counts, setCounts] = useState(false);
  const [taken, setTaken] = useState<number | null>(null);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const timer = setTimeout(setCounts, READING, true);
    return () => clearTimeout(timer);
  }, []);
  const keep = async (at: number) => {
    if (!counts || taken !== null) return;
    setTaken(at);
    setProblem((await onKeep(tries.id, at)) ?? "");
    setTaken(null);
  };
  const onKey = useHandler((e: KeyboardEvent) => {
    if (!active || e.repeat || e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest("[role=dialog], [role=menu]")) return;
    const at = ["1", "2"].indexOf(e.key);
    if (at >= tries.sides.length || (at < 0 && e.key !== "Escape")) return;
    e.preventDefault();
    e.stopPropagation();
    if (at < 0) onLater();
    else void keep(at);
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onKey]);

  return (
    <div className="decision two-keep" role="group" aria-label={question} data-testid="keep-which">
      <header className="two-asks">
        <h3>{question}</h3>
        <button type="button" className="text-button" data-taken={taken === NEITHER || undefined} onPointerDown={keepFocus} onClick={() => void keep(NEITHER)}>{isOne ? "No" : "Neither"}</button>
        <button type="button" className="text-button" onPointerDown={keepFocus} onClick={onLater}>Later</button>
      </header>
      {problem && <p className="decision-reason" role="alert">{problem}</p>}
      <div className="choice-list" style={{ "--beside": tries.sides.length } as CSSProperties}>
        {tries.sides.map(({ name, attempt }, at) => (
          <button key={attempt.side} type="button" className="choice" data-counts={counts || undefined} data-taken={taken === at || undefined} onPointerDown={keepFocus} onClick={() => void keep(at)}>
            <b>{at + 1}</b>
            <span>
              {name}
              <small>{[sayDone(amounts.get(attempt.copy) ?? {}), attempt.isCut && "not finished"].filter(Boolean).join(", ")}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
