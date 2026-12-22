import { useEffect, useEffectEvent, useState, type KeyboardEvent } from "react";
import { SpotlightOverlay } from "../../../components/ui/SpotlightOverlay";
import { isTouchDevice } from "../../../utils/platform";

interface TourStep {
  /** The first of these that is on screen. */
  targets: string[];
  side: "top" | "bottom" | "right";
  title: string;
  text: string;
}

const BOX = "Type here";
const STEPS: TourStep[] = [
  {
    targets: ["[data-tutorial='tab-bar']:not([data-cover])"],
    side: "right",
    title: "Your sessions",
    text: "They are listed under the machine they run on. A machine keeps its colour everywhere in Tron.",
  },
  {
    targets: [".pane-menu"],
    side: "bottom",
    title: "Your sessions are in here",
    text: "They are listed under the machine they run on. A machine keeps its colour everywhere in Tron.",
  },
  {
    targets: ["[data-tutorial='smart-input']"],
    side: "top",
    title: BOX,
    text: "A command runs in the terminal. Anything else goes to your model as a request.",
  },
  {
    targets: ["[data-tutorial='key']"],
    side: "top",
    title: "What Enter does",
    text: "This key says it before you press it. The small arrow beside it changes it.",
  },
];

const onScreen = (el: HTMLElement) => {
  const { left, top, right, bottom, width, height } = el.getBoundingClientRect();
  return width > 0 && height > 0 && left < innerWidth && right > 0 && top < innerHeight && bottom > 0 && el.checkVisibility({ visibilityProperty: true });
};
const find = ({ targets }: TourStep) =>
  targets.flatMap((selector) => [...document.querySelectorAll<HTMLElement>(selector)]).find(onScreen);

type Stop = TourStep & { target: HTMLElement };
const findStops = (): Stop[] =>
  STEPS.flatMap((step) => {
    const target = find(step);
    return target ? [{ ...step, target }] : [];
  });
const hasBox = (stops: Stop[]) => stops.some(({ title }) => title === BOX);

const PATIENCE = 2000;

/** The box comes with a session, and a slow computer may still be opening one. */
function useStops(): Stop[] | null {
  const [stops, setStops] = useState(() => {
    const now = findStops();
    return hasBox(now) ? now : null;
  });
  useEffect(() => {
    if (stops) return;
    const until = Date.now() + PATIENCE;
    const timer = setInterval(() => {
      const now = findStops();
      if (hasBox(now) || Date.now() > until) setStops(now);
    }, 100);
    return () => clearInterval(timer);
  }, [stops]);
  return stops;
}

/** Points at the few things that matter, one after the other. What is not on screen is left out. */
export function TutorialOverlay({ onDone }: { onDone: () => void }) {
  const stops = useStops();
  const [at, setAt] = useState(0);

  const leaveEmpty = useEffectEvent(() => {
    window.dispatchEvent(new CustomEvent("tron:toast", { detail: { message: "Open a session first, then ask to be shown around." } }));
    onDone();
  });
  const empty = stops?.length === 0;
  useEffect(() => {
    if (empty) leaveEmpty();
  }, [empty]);
  if (!stops?.length) return null;

  const last = at === stops.length - 1;

  const done = () => {
    onDone();
    if (!isTouchDevice()) stops.find((s) => s.title === BOX)?.target.querySelector("textarea")?.focus({ preventScroll: true });
  };
  const next = () => (last ? done() : setAt(at + 1));
  const back = () => setAt(Math.max(0, at - 1));
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    if (e.key === "ArrowLeft") back();
    else if (!last) next();
  };

  const { target, side, title, text } = stops[at];
  return (
    <SpotlightOverlay target={target} side={side} label={title} onDismiss={done}>
      <div data-testid="tour" onKeyDown={onKeyDown}>
        <div aria-live="polite">
          <h2>{title}</h2>
          <p>{text}</p>
        </div>
        <footer>
          <span>
            {at + 1} of {stops.length}
          </span>
          {at > 0 && (
            <button type="button" className="button" data-kind="ghost" data-testid="tour-back" onClick={back}>
              Back
            </button>
          )}
          <button type="button" className="button" data-kind="primary" data-testid="tour-next" onClick={next}>
            {last ? "Done" : "Next"}
          </button>
        </footer>
      </div>
    </SpotlightOverlay>
  );
}
