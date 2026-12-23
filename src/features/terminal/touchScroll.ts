import type { Terminal } from "@xterm/xterm";

/** So much of its speed a flick keeps in each millisecond, as the lists of a phone do. */
const KEEPS = 0.998;
/** Pixels in a millisecond: a finger that is slower does not flick, and lines that are slower come to rest. */
const FLICKS = 0.25;
const RESTS = 0.08;
const FASTEST = 6;
/** Only the last moves of a finger count. One that rested before it left does not flick. */
const LAST_MS = 60;
/** A finger that moves less only touches. */
const STILL = 8;
/** Most programs go on by three lines when a wheel turns once. */
const LINES_PER_TURN = 3;

interface Place {
  at: number;
  x: number;
  y: number;
}

/** How fast a finger went up when it left. */
export function speedAtEnd(places: Pick<Place, "at" | "y">[], left: number): number {
  const recent = places.filter(({ at }) => left - at <= LAST_MS);
  const [first, last] = [recent[0], recent.at(-1)];
  if (!first || !last || first.at === last.at) return 0;
  const speed = (first.y - last.y) / (last.at - first.at);
  return Math.max(-FASTEST, Math.min(FASTEST, speed));
}

interface Options {
  lineHeight: () => number;
  /** The finger does something else now. */
  isOff: () => boolean;
}

/**
 * The lines follow the finger. After a flick they go on until they come to rest, reach the end or are touched again. A
 * program that has the whole screen is told that a wheel turns, and scrolls itself.
 */
export function scrollByTouch(el: HTMLElement, term: Terminal, { lineHeight, isOff }: Options): () => void {
  let places: Place[] = [];
  let last: Place = { at: 0, x: 0, y: 0 };
  let rest = 0;
  let frame = 0;
  let caught = false;

  /** False where there is no way further. */
  const scroll = (px: number): boolean => {
    const whole = term.buffer.active.type === "alternate";
    rest += px / (lineHeight() * (whole && term.modes.mouseTrackingMode !== "none" ? LINES_PER_TURN : 1));
    const steps = Math.trunc(rest);
    rest -= steps;
    if (!steps) return true;
    if (whole) {
      const turn = { deltaY: Math.sign(steps), deltaMode: WheelEvent.DOM_DELTA_LINE, clientX: last.x, clientY: last.y, bubbles: true, cancelable: true };
      for (let i = Math.abs(steps); i > 0; i--) el.querySelector(".xterm-screen")?.dispatchEvent(new WheelEvent("wheel", turn));
      return true;
    }
    const before = term.buffer.active.viewportY;
    term.scrollLines(steps);
    return term.buffer.active.viewportY !== before;
  };
  const stop = () => {
    cancelAnimationFrame(frame);
    frame = 0;
  };
  const glide = (speed: number) => {
    let then = performance.now();
    const step = (now: number) => {
      const keeps = KEEPS ** Math.min(50, now - then);
      then = now;
      const goesOn = scroll((speed * (keeps - 1)) / Math.log(KEEPS));
      speed *= keeps;
      frame = goesOn && Math.abs(speed) > RESTS ? requestAnimationFrame(step) : 0;
    };
    frame = requestAnimationFrame(step);
  };

  const placeOf = ({ timeStamp, touches: [{ clientX, clientY }] }: TouchEvent): Place => ({ at: timeStamp, x: clientX, y: clientY });
  const events = new AbortController();
  const on = (type: "touchstart" | "touchmove" | "touchend" | "touchcancel", run: (e: TouchEvent) => void) =>
    el.addEventListener(type, run, { signal: events.signal, passive: type !== "touchend" });

  on("touchstart", (e) => {
    caught = frame !== 0;
    stop();
    rest = 0;
    places = e.touches.length === 1 && !isOff() ? [placeOf(e)] : [];
  });
  on("touchmove", (e) => {
    if (e.touches.length !== 1 || isOff()) places = [];
    if (!places.length) return;
    const before = places.at(-1)!;
    last = placeOf(e);
    places = [...places.slice(-20), last];
    scroll(before.y - last.y);
  });
  on("touchend", (e) => {
    // Whoever stops the lines did not mean to press anything.
    if (caught && places.every(({ y }) => Math.abs(y - places[0].y) < STILL)) e.preventDefault();
    const speed = speedAtEnd(places, e.timeStamp);
    places = [];
    if (Math.abs(speed) > FLICKS) glide(speed);
  });
  on("touchcancel", () => (places = []));

  return () => {
    stop();
    events.abort();
  };
}
