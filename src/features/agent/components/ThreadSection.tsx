import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useUnfold } from "../../../hooks/useUnfold";
import { fadeAway, moveBelow, stayPut } from "../../../utils/glide";
import { MadeLine } from "../../changes/components/MadeLine";
import { useRow } from "../../changes/requests";
import { headingOf } from "../../changes/rows";
import { countSteps, inShort, type EndingItem, type PlanItem, type Section, type StepRow, type TextItem, type ThreadItem } from "../threadModel";
import { formatTime } from "../stepText";
import { useThread } from "../threadContext";
import { useInSight } from "../useInSight";
import { ThreadAnswer, ThreadMessage } from "./ThreadAnswer";
import { Field, Mark } from "./ThreadParts";
import { ThreadPictures } from "./ThreadPictures";
import { PinnedPlan, PlanRows } from "./ThreadPlan";
import { ThreadStep } from "./ThreadStep";

const CONTINUE = "Continue from where you stopped.";
/** The rows that a finished request folds into one. */
const FOLDS = ":scope > .step:not([data-kind=fold], [data-kind=ending])";
/** What a terminal says when it needs the person, like a sign-in in the browser. */
const NEEDS_YOU = /\b(login|password|confirm|auth|browser|visit|open.*url|waiting.*input|unchanged)\b/i;

function Heading({ text }: { text: string }) {
  const { hold } = useThread();
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const words = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = words.current;
    if (!el || open) return;
    const watch = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 1));
    watch.observe(el);
    return () => watch.disconnect();
  }, [text, open]);
  const said = <span ref={words} data-open={open || undefined}>{text}</span>;
  return (
    <h3>
      {long || open ? (
        <button type="button" aria-expanded={open} onClick={() => { hold(); setOpen(!open); }}>{said}</button>
      ) : (
        said
      )}
    </h3>
  );
}

function Ending({ item, section: { prompt, along, isCut }, last }: { item: EndingItem; section: Section; last: boolean }) {
  const { ask, hold } = useThread();
  const goesOn = item.stopped || isCut;
  const [open, setOpen] = useState(false);
  const { row, body, prepare } = useUnfold();
  const press = () => {
    if (!open) {
      hold();
      prepare();
    }
    setOpen(!open);
  };
  const words = (
    <>
      <Mark state={item.stopped ? "quiet" : "failed"} />
      <span className="step-said">{item.text}</span>
    </>
  );
  return (
    <div ref={row} className="step" data-kind="ending" data-open={open || undefined}>
      <div className="step-row">
        {item.detail ? (
          <button type="button" className="step-line" aria-expanded={open} onClick={press}>{words}</button>
        ) : (
          <div className="step-line">{words}</div>
        )}
        {last && (isCut || prompt || along.images.length > 0) && (
          <button type="button" className="quiet-button" onClick={() => (goesOn ? ask(CONTINUE) : ask(prompt, along))}>
            {goesOn ? "Continue" : "Try again"}
          </button>
        )}
      </div>
      {open && <div ref={body} className="step-body"><Field>{item.detail}</Field></div>}
    </div>
  );
}

function Line({ item }: { item: TextItem }) {
  return (
    <div className="step" data-kind={item.kind}>
      <div className="step-row">
        <div className="step-line">
          <Mark state={item.state} />
          <span className="step-said">{item.text}</span>
          {item.kind === "added" && <span className="step-result">{item.state === "running" ? "Waits" : "Added"}</span>}
          {item.kind === "answered" && <span className="step-result">Your answer</span>}
        </div>
      </div>
      {item.images && <div className="step-body"><ThreadPictures images={item.images} /></div>}
    </div>
  );
}

/** True once the plan has scrolled up under the heading. */
function useScrolledPast(target: RefObject<HTMLElement | null>, head: RefObject<HTMLElement | null>, on: boolean) {
  const [past, setPast] = useState(false);
  useEffect(() => {
    const el = target.current;
    if (!on || !el) return;
    const top = head.current?.clientHeight ?? 0;
    const watch = new IntersectionObserver(
      (entries) => {
        const { isIntersecting, boundingClientRect, rootBounds } = entries.at(-1)!;
        setPast(!isIntersecting && boundingClientRect.top < (rootBounds?.top ?? 0));
      },
      { root: el.closest(".thread-scroll"), rootMargin: `${-top}px 0px 0px 0px` },
    );
    watch.observe(el);
    return () => {
      watch.disconnect();
      setPast(false);
    };
  }, [on, target, head]);
  return on && past;
}

function waitsForYou(row: StepRow): boolean {
  return row.nextCheck > 0 && Number(row.source?.payload?._checkCount) >= 2 && NEEDS_YOU.test(row.source?.output ?? "");
}

/** Skips the rest of the wait. The agent loop reads this between two looks at the terminal. */
function goOn() {
  (globalThis as { __tronAgentContinue?: boolean }).__tronAgentContinue = true;
}

/** "Stopped running npm test" already says how it ended, so it carries the button itself. */
function joinEnding(items: ThreadItem[]): ThreadItem[] {
  const [row, end] = items.slice(-2);
  const joins = end?.kind === "ending" && end.text === "Stopped" && row.kind === "step" && row.verb.startsWith("Stopped ");
  return joins ? items.slice(0, -1) : items;
}

function timeTaken({ source }: Section): string {
  const from = source[0]?.payload?.startedAt;
  const until = source.map((s) => s.payload?.finishedAt).filter(Boolean).at(-1);
  return from && until > from ? formatTime(until - from) : "";
}

interface ThreadSectionProps {
  section: Section;
  last: boolean;
  /** An earlier request, whose steps fold into one row. */
  folds: boolean;
  /** See `useInSight`. */
  rested?: number;
  /** Told whether there are rows above that somebody has to ask for. */
  onHides?: (hides: boolean) => void;
}

export const ThreadSection = memo(function ThreadSection({ section, last, folds, rested = 0, onHides }: ThreadSectionProps) {
  const { sessionId, agent, ask, hold, showTerminal } = useThread();
  const { items, cwd, running, prompt, along, steps, isCut } = section;
  const isFolded = folds && steps > 1;
  const { from, isOpen, press } = useInSight(items, { isFolded, isShortened: !!agent, rested });
  const isClosed = isFolded && !isOpen;
  const hides = from > 0 && !isClosed;
  useEffect(() => onHides?.(hides), [onHides, hides]);
  const fold = useRef<HTMLDivElement>(null);
  const settle = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    settle.current?.();
    settle.current = null;
  }, [from]);
  const unfold = () => {
    hold();
    const el = fold.current!;
    const body = el.parentElement!;
    settle.current = hides && el.nextElementSibling ? stayPut(el.nextElementSibling) : moveBelow(el);
    if (isFolded && !from) for (const row of body.querySelectorAll<HTMLElement>(FOLDS)) if (row.getBoundingClientRect().top < innerHeight) fadeAway(row, body);
    press();
  };
  // What it did before somebody saw it is just there. What happens now comes in softly, also the last words.
  const [live, setLive] = useState(section.running);
  if (section.running && !live) setLive(true);
  const made = useRow(sessionId, section.running ? undefined : section.request);
  const head = useRef<HTMLElement>(null);
  const planBox = useRef<HTMLDivElement>(null);
  const plan = items.find((item): item is PlanItem => item.kind === "plan");
  const pinned = useScrolledPast(planBox, head, running && !!plan);

  const rows = joinEnding(items);
  const inSight = isClosed ? inShort(items) : from ? rows.filter((item, i) => i >= from || item.kind === "plan") : rows;
  const held = hides ? countSteps(items.slice(0, from)) : steps;
  const stoppedAt = last && !running && rows !== items ? rows.at(-1) : undefined;
  const goAgain = () => ask(CONTINUE);
  const actOn = (row: StepRow) => {
    if (row === stoppedAt) return { act: "Continue", onAct: goAgain };
    if (row.isStuck) return showTerminal && { act: "Show the terminal", onAct: showTerminal };
    return waitsForYou(row) ? { act: "Continue", onAct: goOn } : undefined;
  };
  const show = (item: ThreadItem) => {
    switch (item.kind) {
      case "step":
        return <ThreadStep key={item.key} row={item} cwd={cwd} {...actOn(item)} />;
      case "answer":
        return <ThreadAnswer key={item.key} item={item} cwd={cwd} made={item === items.at(-1) ? made : undefined} />;
      case "plan":
        return <div key={item.key} ref={planBox} className="thread-plan"><PlanRows todos={item.todos} /></div>;
      case "ending":
        return <Ending key={item.key} item={item} section={section} last={last && !running} />;
      case "message":
        return <ThreadMessage key={item.key} text={item.text} cwd={cwd} />;
      default:
        return <Line key={item.key} item={item} />;
    }
  };

  return (
    <article className="thread-part" data-last={last || undefined} data-folds={folds || undefined} data-live={live || undefined} data-unfolded={(isFolded && isOpen) || undefined}>
      <header className="thread-head" ref={head}>
        <Heading text={headingOf(prompt) || (isCut ? "An earlier request" : "Commands you ran")} />
        {pinned && <PinnedPlan todos={plan!.todos} />}
      </header>
      <div className="thread-body">
        {along.images.length > 0 && <ThreadPictures images={along.images} />}
        {(isFolded || hides || isOpen) && (
          <div ref={fold} className="step" data-kind="fold">
            <div className="step-row">
              <button type="button" className="step-line" aria-expanded={!from} onClick={unfold}>
                <Mark state={items.some((item) => item.kind === "ending") ? "quiet" : "done"} />
                <span className="step-label"><span className="step-name">{`${held}${isCut ? "+" : ""} ${hides ? "earlier " : ""}${held === 1 && !isCut ? "step" : "steps"}`}</span></span>
                {isFolded && <span className="step-result">{timeTaken(section)}</span>}
              </button>
            </div>
          </div>
        )}
        {inSight.map(show)}
        {made && items.at(-1)?.kind !== "answer" && <MadeLine sessionId={sessionId} row={made} />}
      </div>
    </article>
  );
});
