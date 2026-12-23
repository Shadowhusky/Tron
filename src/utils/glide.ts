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

const COVERED = { clipPath: "inset(0 0 100% 0)", opacity: 0 };
const OPEN = { clipPath: "inset(0 0 0 0)", opacity: 1 };

/** Uncovers something from the top down, as fast as what stands below makes room for it. */
export function unroll(el: Element) {
  if (!still()) el.animate([COVERED, OPEN], { duration: SETTLE_MS, easing: settle() });
}

/** Leaves a picture of something that is about to be taken away, in its place, until it has gone. */
function goAs(el: HTMLElement, host: Element | null, frames: Keyframe[], timing: KeyframeAnimationOptions) {
  if (!host || !el.isConnected || still()) return;
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.add("ghost");
  ghost.inert = true;
  Object.assign(ghost.style, { top: `${el.offsetTop}px`, left: `${el.offsetLeft}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` });
  host.append(ghost);
  const end = () => ghost.remove();
  ghost.animate(frames, { ...timing, fill: "forwards" }).finished.then(end, end);
}

export const fadeAway = (el: HTMLElement, host: Element | null, up = 0) =>
  goAs(el, host, [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${-up}px)` }], { duration: 160, easing: "ease-out" });

/** The way back from `unroll`. */
export const rollUp = (el: HTMLElement, host: Element | null) => goAs(el, host, [OPEN, COVERED], { duration: SETTLE_MS, easing: settle() });

/** A ref for what floats above everything, like a menu. The menu itself is gone at once, and with it its hold on the keys. */
export const fadesOut = (el: HTMLElement | null) => () => {
  if (!el?.isConnected || still()) return;
  const { top, left, width, height } = el.getBoundingClientRect();
  const ghost = el.cloneNode(true) as HTMLElement;
  ghost.classList.add("ghost");
  ghost.inert = true;
  ghost.removeAttribute("role");
  Object.assign(ghost.style, { top: `${top}px`, left: `${left}px`, width: `${width}px`, height: `${height}px`, maxHeight: "none" });
  ghost.style.setProperty("position", "fixed", "important");
  document.body.append(ghost);
  const end = () => ghost.remove();
  ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 110, easing: "ease-out", fill: "forwards" }).finished.then(end, end);
};
