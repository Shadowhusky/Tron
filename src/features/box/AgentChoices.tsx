import { useEffect, useRef, useState, type CSSProperties } from "react";
import { agentThere } from "../../services/agentActivity";
import { answerMenu, isSame, readChoices } from "../terminal/answerMenu";
import type { Choices } from "../terminal/choices";
import { READING } from "./Decision";
import { keepFocus } from "./Key";

const LOOK_MS = 300;
/** An agent draws its question row by row. What is there still after so long is whole. */
const DRAWN_MS = 60;
/** Until then the agent has taken the answer and shows something else. */
const TAKES_MS = 3_000;
const KNOWN = ["Claude Code", "Codex"];

/** What the agent asks now. What has its answer already is left out, although it still stands there for a moment. */
function useQuestion(sessionId: string) {
  const [asked, setAsked] = useState<Choices | null>(null);
  const answered = useRef<{ choices: Choices; at: number } | null>(null);
  useEffect(() => {
    let last: Choices | null = null;
    let again: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      const now = KNOWN.includes(agentThere(sessionId) ?? "") ? readChoices(sessionId) : null;
      const isWhole = isSame(now, last);
      last = now;
      clearTimeout(again);
      if (!isWhole) return void (again = setTimeout(look, DRAWN_MS));
      const { choices, at } = answered.current ?? {};
      if (choices && isSame(choices, now) && Date.now() - at! < TAKES_MS) return;
      answered.current = null;
      setAsked((was) => (was === now || (was && now && isSame(was, now)) ? was : now));
    };
    look();
    const timer = setInterval(look, LOOK_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(again);
    };
  }, [sessionId]);
  const done = () => {
    answered.current = asked && { choices: asked, at: Date.now() };
    setAsked(null);
  };
  return { asked, done };
}

interface QuestionProps {
  sessionId: string;
  asked: Choices;
  onDone: () => void;
}

function Question({ sessionId, asked, onDone }: QuestionProps) {
  const { question, answers } = asked;
  /** A press counts now. The answers may have come up right under a finger. */
  const [counts, setCounts] = useState(false);
  const [taken, setTaken] = useState<number | null>(null);
  useEffect(() => {
    const timer = setTimeout(setCounts, READING, true);
    return () => clearTimeout(timer);
  }, []);
  const answer = async (at: number) => {
    if (!counts || taken !== null) return;
    setTaken(at);
    if (await answerMenu(sessionId, asked, at)) return onDone();
    setTaken(null);
    window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "That did not reach the question. Answer it with the arrow keys." } }));
  };
  return (
    <div className="decision choices" role="group" aria-label={question} data-testid="agent-choices">
      <h3>{question}</h3>
      <div className="choice-list" style={{ "--beside": answers.length === 4 ? 2 : Math.min(3, answers.length) } as CSSProperties}>
        {answers.map(({ number, text, more }, at) => (
          <button key={number} type="button" className="choice" data-counts={counts || undefined} data-taken={taken === at || undefined} onPointerDown={keepFocus} onClick={() => void answer(at)}>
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

/** What Claude Code or Codex asks in the terminal, with its own answers to press. A touch screen has no keys for its menu. */
export function AgentChoices({ sessionId }: { sessionId: string }) {
  const { asked, done } = useQuestion(sessionId);
  return asked && <Question key={JSON.stringify([asked.question, asked.answers])} sessionId={sessionId} asked={asked} onDone={done} />;
}
