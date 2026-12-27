import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useMotionValueEvent, type MotionValue } from "framer-motion";
import { askLastSaid } from "../../services/lastSaid";
import { fadesOut } from "../../utils/glide";
import { AnswerText } from "../agent/components/ThreadAnswer";
import { ChangesList } from "../changes/components/ChangesList";
import { sayAmount, sayFiles } from "../changes/madeText";
import { useReading } from "../changes/reading";
import type { Scope } from "../changes/sheet";
import { sayTime } from "./amounts";
import type { Done } from "./tries";

const SINCE_THE_COPY: Scope = { against: "copy" };

/** What an agent said at the end, in full and with its formatting. */
function useLastAnswer(sessionId: string) {
  const [answer, setAnswer] = useState("");
  useEffect(() => {
    let isHere = true;
    void askLastSaid(sessionId, true).then((said) => isHere && !said?.isAsked && setAnswer(said?.whole ?? ""));
    return () => void (isHere = false);
  }, [sessionId]);
  return answer;
}

interface AnswerProps {
  text: string;
  sessionId: string;
  cwd: string;
  /** Otherwise it ends where the files would have no room any more. */
  isWhole: boolean;
  onWhole: (isWhole: boolean) => void;
}
function Answer({ text, sessionId, cwd, isWhole, onWhole }: AnswerProps) {
  const words = useRef<HTMLDivElement>(null);
  const [isLong, setIsLong] = useState(false);
  useLayoutEffect(() => {
    const element = words.current!;
    const inner = element.firstElementChild!;
    const measure = () => setIsLong(inner.scrollHeight > parseFloat(getComputedStyle(element).getPropertyValue("--most")) + parseFloat(getComputedStyle(element).lineHeight) * 1.5);
    const observer = new ResizeObserver(measure);
    observer.observe(inner);
    measure();
    return () => observer.disconnect();
  }, [text]);
  return (
    <div className="two-said">
      <div ref={words} data-short={(isLong && !isWhole) || undefined}>
        <AnswerText text={text} sessionId={sessionId} cwd={cwd} />
      </div>
      {isLong && <button type="button" className="text-button" onClick={() => onWhole(!isWhole)}>{isWhole ? "Show less" : "Show all of it"}</button>}
    </div>
  );
}

function Work({ side: { name, sessionId, attempt } }: { side: Done["sides"][number] }) {
  const read = useReading(sessionId, SINCE_THE_COPY, true);
  const answer = useLastAnswer(sessionId);
  const [isWhole, setWhole] = useState(false);
  const took = attempt.isCut ? "Not finished" : sayTime(attempt.doneAt! - attempt.toldAt!);
  const files = read.reading?.files.length ?? 0;
  return (
    <section className="two-work" aria-label={name} data-testid="two-work">
      <header>
        <h2>{name}</h2>
        <span>{[took, files > 0 && sayFiles(files)].filter(Boolean).join(", ")}</span>
        {read.reading && files > 0 && <span className="change-count">{sayAmount(read.reading)}</span>}
      </header>
      <ChangesList
        sessionId={sessionId}
        read={read}
        live={false}
        message={read.why ? "The changes could not be read." : read.reading && !files ? "It has changed nothing." : null}
        before={answer && <Answer text={answer} sessionId={sessionId} cwd={attempt.copy} isWhole={isWhole} onWhole={setWhole} />}
      />
    </section>
  );
}

interface CompareTwoProps {
  tries: Done;
  /** There is no room for both, so one at a time. */
  single: boolean;
  /** So much of the lower end lies under the box. */
  covered: MotionValue<number>;
}

/** The work of two agents beside each other. */
export function CompareTwo({ tries, single, covered }: CompareTwoProps) {
  const [at, setAt] = useState(0);
  const isEither = single && tries.sides.length > 1;
  const root = useRef<HTMLDivElement>(null);
  const grow = (px: number) => root.current?.style.setProperty("--grow", `${px}px`);
  useMotionValueEvent(covered, "change", grow);
  return (
    <div
      ref={(el) => {
        root.current = el;
        grow(covered.get());
        return fadesOut(el);
      }}
      className="two-compare"
      data-testid="two-compare"
    >
      {isEither && (
        <div className="two-which" role="tablist" aria-label="Whose work">
          {tries.sides.map(({ name, attempt }, i) => (
            <button key={attempt.side} type="button" role="tab" aria-selected={i === at} onClick={() => setAt(i)}>{name}</button>
          ))}
        </div>
      )}
      {(isEither ? [tries.sides[at]] : tries.sides).map((side) => <Work key={side.sessionId} side={side} />)}
    </div>
  );
}
