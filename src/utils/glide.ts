const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

let curve: string | undefined;
/** Tron's spring, as it stands in tokens.css. */
const settle = () => (curve ??= getComputedStyle(document.documentElement).getPropertyValue("--settle").trim() || "ease-out");
const SETTLE_MS = 350;

/** Something that jumped to a new place goes there from the old one. Several at once add up, so it never stops halfway. */
export function glide(el: Element, down: number) {
  if (Math.abs(down) < 0.5 || still()) return;
  el.animate([{ transform: `translateY(${down}px)` }, { transform: "none" }], { duration: SETTLE_MS, easing: settle(), composite: "add" });
}

const topOf = (el: Element) => el.getBoundingClientRect().top;

/** What stands below an element inside a scrolled sheet, as far as it can be seen. */
function below(el: Element): Element[] {
  const sheet = el.closest(".thread-scroll");
  const end = sheet ? sheet.getBoundingClientRect().bottom : innerHeight;
  const found: Element[] = [];
  for (let at: Element | null = el; at && at !== sheet; at = at.parentElement)
    for (let next = at.nextElementSibling; next && topOf(next) < end + innerHeight; next = next.nextElementSibling) found.push(next);
  return found;
}

/** Call it before an element changes its height, and the answer right after. What stands below goes along smoothly. */
export function moveBelow(el: Element): () => void {
  const moved = below(el).map((it) => [it, topOf(it)] as const);
  return () => moved.forEach(([it, before]) => it.isConnected && glide(it, before - topOf(it)));
}

/** Call it before something comes in above an element, and the answer right after. The element stays where it is on the screen. */
export function stayPut(el: Element): () => void {
  const sheet = el.closest<HTMLElement>(".thread-scroll")!;
  const before = topOf(el);
  return () => {
    // Some browsers take care of that themselves, and then it would happen twice.
    sheet.style.overflowAnchor = "none";
    sheet.scrollTop += topOf(el) - before;
    requestAnimationFrame(() => (sheet.style.overflowAnchor = ""));
  };
}

const COVERED = { clipPath: "inset(0 0 100% 0)", opacity: 0 };
const OPEN = { clipPath: "inset(0 0 0 0)", opacity: 1 };

/** Uncovers something from the top down, as fast as what stands below makes room for it. */
export function unroll(el: Element) {
  if (!still()) el.animate([COVERED, OPEN], { duration: SETTLE_MS, easing: settle() });
}

interface Timing {
  duration: number;
  easing: string;
}
interface Place {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** What would let the page find the picture instead of the real thing, or let it take the choice of a real radio button. */
const NAMES = ["id", "name", "data-testid"];

const partsOf = (el: Element) => [el, ...el.querySelectorAll("*")];
const scrollsOf = (el: Element) => partsOf(el).map((part) => part.scrollTop);

/** Puts a picture of something that goes into its place, for as long as it takes to fade. */
function leave(el: HTMLElement, host: Element, place: Place, frames: Keyframe[], timing: Timing, scrolls = scrollsOf(el)) {
  const ghost = el.cloneNode(true) as HTMLElement;
  const parts = partsOf(ghost);
  for (const part of parts) for (const name of NAMES) part.removeAttribute(name);
  ghost.removeAttribute("role");
  ghost.classList.add("ghost");
  ghost.inert = true;
  ghost.ariaHidden = "true";
  for (const [side, px] of Object.entries(place)) ghost.style.setProperty(side, `${px}px`);
  if (host.matches(".app, body")) ghost.dataset.over = "";
  host.append(ghost);
  scrolls.forEach((top, i) => {
    if (top) parts[i].scrollTop = top;
  });
  ghost.animate(frames, { ...timing, fill: "forwards" });
  // A window that is not drawn never comes to the end of an animation.
  setTimeout(() => ghost.remove(), timing.duration);
}

function goAs(el: HTMLElement, host: Element | null, frames: Keyframe[], timing: Timing) {
  if (!host || !el.isConnected || still()) return;
  leave(el, host, { top: el.offsetTop, left: el.offsetLeft, width: el.offsetWidth, height: el.offsetHeight }, frames, timing);
}

export const fadeAway = (el: HTMLElement, host: Element | null, up = 0) =>
  goAs(el, host, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${-up}px)` }], { duration: 160, easing: "ease-out" });

/** The way back from `unroll`. */
export const rollUp = (el: HTMLElement, host: Element | null) => goAs(el, host, [OPEN, COVERED], { duration: SETTLE_MS, easing: settle() });

/** A ref for what lies over something else, like a menu or a page. It is gone at once, and with it its hold on the keys. */
export const fadesOut = (el: HTMLElement | null) => () => {
  if (!el?.isConnected || still()) return;
  const { top, left, width, height } = el.getBoundingClientRect();
  const scrolls = scrollsOf(el);
  // The colour of the machine comes from there.
  const host = el.closest(".app") ?? document.body;
  // It may stay and only get another ref.
  queueMicrotask(() => {
    if (!el.isConnected) leave(el, host, { top, left, width, height }, [{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: "ease-out" }, scrolls);
  });
};
