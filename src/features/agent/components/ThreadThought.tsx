import { Fragment, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fadeAway, glide } from "../../../utils/glide";
import { closeEnds, readAnswer } from "../answerText";
import { wordsOf, type Shown, type Word } from "../subtitle";
import { AnswerBlock } from "./ThreadAnswer";

/** Between one word and the next, in milliseconds. */
const PACE = 16;

/** Keeps the place in line it came in with, whatever arrives after it, also when the rest of the word does. */
const Said = memo(
  function Said({ word, place }: { word: Word; place: number }) {
    const [delay] = useState(place * PACE);
    const text = <span className="ink" style={{ animationDelay: `${delay}ms` }}>{word.text}</span>;
    return word.code ? <code>{text}</code> : text;
  },
  (before, next) => before.word.text === next.word.text && before.word.code === next.word.code,
);

/** Makes room for what comes next: the old words go up and fade while the new ones come in. */
function Sentence({ words, known }: { words: Word[]; known: number }) {
  const text = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = text.current!;
    return () => fadeAway(el.parentElement!, el.closest(".step"), 7);
  }, []);
  return <p ref={text}>{words.map((word, i) => <Said key={i} word={word} place={Math.max(0, i - known)} />)}</p>;
}

/** The sentence lies over the room at the end of the sheet, so nothing moves when it comes or goes. */
export function Subtitle({ shown }: { shown: Shown }) {
  const words = useMemo(() => wordsOf(shown.text), [shown.text]);
  return (
    <div className="step-subtitle" aria-hidden>
      <Fragment key={`${shown.from} ${shown.since}`}>{shown.text && <Sentence words={words} known={shown.known} />}</Fragment>
    </div>
  );
}

/** The whole thought. While it grows its end stays in view, and the lines go up instead of jumping. */
export function WholeThought({ text, growing }: { text: string; growing: boolean }) {
  const { blocks, links } = useMemo(() => readAnswer(growing ? closeEnds(text) : text), [text, growing]);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = inner.current!;
    const sheet = el.parentElement!;
    let high = el.offsetHeight;
    const watch = new ResizeObserver(() => {
      // Only what goes past the top moves. A short thought stands still.
      const past = el.offsetHeight - sheet.clientHeight;
      if (sheet.scrollTop > -1) glide(el, Math.max(0, Math.min(el.offsetHeight - high, past)));
      high = el.offsetHeight;
    });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return (
    <div className="step-thought">
      <div ref={inner} className="answer-text">
        {blocks.map((block, i) => <AnswerBlock key={i} block={block} links={links} growing={growing} />)}
      </div>
    </div>
  );
}
