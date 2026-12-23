// Text that arrives comes in faint and takes its ink word by word, spread over the time until more arrives. So it flows,
// however unevenly it was sent.

/** Longer than this at once was there before somebody looked, or came in one piece. */
const MOST = 500;
/** The time between two updates, and how long a word takes (see --ink-time in tokens.css). */
const [LOT, FADE] = [100, 260];
const WORD = /[\u2E80-\uFFFF]{1,2}|[^\s\u2E80-\uFFFF]+\s*|\s+/g;

interface Lot {
  from: number;
  at: number;
}
const known = new WeakMap<Element, { length: number; lots: Lot[] }>();

/** Call it each time the element has got its new text. */
export function inkIn(el: HTMLElement, now = performance.now()) {
  const length = el.textContent?.length ?? 0;
  const before = known.get(el) ?? { length: 0, lots: [] };
  const lots = before.lots.filter(({ at, from }) => now - at < LOT + FADE && from < length);
  if (length > before.length && length - before.length <= MOST) lots.push({ from: before.length, at: now });
  known.set(el, { length, lots });
  if (!lots.length) return;

  const texts: { node: Text; from: number }[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let from = 0;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (from + node.length > lots[0].from) texts.push({ node, from });
    from += node.length;
  }
  const counts = lots.map(() => 0);
  const inked: { el: HTMLElement; lot: number; n: number }[] = [];
  const ink = (el: HTMLElement, lot: number) => {
    el.classList.add("ink");
    inked.push({ el, lot, n: counts[lot]++ });
  };
  const lotAt = (at: number) => lots.filter((lot) => lot.from <= at).length - 1;
  for (const { node, from } of texts) {
    const inside = node.parentElement!;
    // Code has a field of its own, which comes with its words.
    if (inside.localName === "code" && inside !== el && lotAt(from) >= 0) {
      ink(inside, lotAt(from));
      continue;
    }
    const pieces = document.createDocumentFragment();
    let at = from;
    for (const [word] of node.data.matchAll(WORD)) {
      const lot = lotAt(at);
      if (lot < 0) pieces.append(word);
      else {
        const span = Object.assign(document.createElement("span"), { textContent: word });
        ink(span, lot);
        pieces.append(span);
      }
      at += word.length;
    }
    node.replaceWith(pieces);
  }
  for (const { el, lot, n } of inked) el.style.animationDelay = `${Math.round((n / counts[lot]) * LOT - (now - lots[lot].at))}ms`;
}
