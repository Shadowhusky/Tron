import { useEffect, useRef, useState, type CSSProperties } from "react";
import { agentThere } from "../../services/agentActivity";
import { pressKeys } from "../../services/keys";
import { readScreenBuffer } from "../../services/terminalBuffer";
import { choicesIn, type Choices } from "../terminal/choices";
import { READING } from "./Decision";
import { keepFocus } from "./Key";

const ROWS = 40;
const LOOK_MS = 300;
/** Until then the agent has taken the answer and shows something else. */
const TAKES_MS = 3_000;
/** They choose an answer with the key of its number. Others only move there. */
const KNOWN = ["Claude Code", "Codex"];

const same = (a: Choices | null, b: Choices | null) => JSON.stringify(a) === JSON.stringify(b);

function useChoices(sessionId: string) {
  const [shown, setShown] = useState<Choices | null>(null);
  /** A press counts now. The answers may have come up right under a finger. */
  const [counts, setCounts] = useState(false);
  const answered = useRef<{ choices: Choices; at: number } | null>(null);
  const read = () => (KNOWN.includes(agentThere(sessionId) ?? "") ? choicesIn(readScreenBuffer(sessionId, ROWS) ?? "") : null);

  useEffect(() => {
    const look = () => {
      const now = read();
      const { choices, at } = answered.current ?? {};
      if (choices && same(choices, now) && Date.now() - at! < TAKES_MS) return;
      answered.current = null;
      setShown((was) => (same(was, now) ? was : now));
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);
  useEffect(() => {
    setCounts(false);
    if (!shown) return;
    const timer = setTimeout(setCounts, READING, true);
    return () => clearTimeout(timer);
  }, [shown]);

  const answer = (number: string) => {
    if (!shown || !counts || !same(shown, read())) return;
    answered.current = { choices: shown, at: Date.now() };
    setShown(null);
    pressKeys(sessionId, number);
  };
  return { shown, counts, answer };
}

/** What Claude Code or Codex asks in the terminal, with its own answers to press. A touch screen has no keys for its menu. */
export function AgentChoices({ sessionId }: { sessionId: string }) {
  const { shown, counts, answer } = useChoices(sessionId);
  if (!shown) return null;
  return (
    <div className="decision choices" role="group" aria-label={shown.question} data-testid="agent-choices">
      <h3>{shown.question}</h3>
      <div className="choice-list" style={{ "--beside": shown.answers.length === 4 ? 2 : Math.min(3, shown.answers.length) } as CSSProperties}>
        {shown.answers.map(({ number, text, more }) => (
          <button key={number} type="button" className="choice" data-counts={counts || undefined} onPointerDown={keepFocus} onClick={() => answer(number)}>
            <b>{number}</b>
            <span>
              {text}
              {more && <small>{more}</small>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
