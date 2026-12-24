import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { Matches } from "../../components/ui/FindBar";
import { findText } from "./findText";

/** Marks text without touching the page, so nothing moves and React keeps what it has drawn. Older browsers only scroll. */
const marks = typeof Highlight === "undefined" ? null : { all: new Highlight(), now: new Highlight() };
if (marks) {
  marks.now.priority = 1;
  CSS.highlights.set("found", marks.all);
  CSS.highlights.set("found-now", marks.now);
}

/** An answer that grows is searched again after so long. */
const AGAIN = 150;
/** So much stays free above and below what was found. The heading and the bar cover the first rows. */
const ABOVE = 96;
const BELOW = 32;

interface Options {
  scroller: RefObject<HTMLElement | null>;
  content: RefObject<HTMLElement | null>;
  /** Keeps the view where it is while more is written. */
  hold: () => void;
}

/** Finds words in what the conversation shows. */
export function useFindText({ scroller, content, hold }: Options) {
  const [matches, setMatches] = useState<Matches | null>(null);
  const [isOn, setIsOn] = useState(false);
  const found = useRef<{ query: string; ranges: Range[]; at: number }>({ query: "", ranges: [], at: -1 });

  const mark = useCallback((query: string, ranges: Range[], at: number) => {
    for (const range of found.current.ranges) {
      marks?.all.delete(range);
      marks?.now.delete(range);
    }
    for (const range of ranges) marks?.all.add(range);
    if (ranges[at]) marks?.now.add(ranges[at]);
    found.current = { query, ranges, at };
    setMatches(query ? { at: at + 1, of: ranges.length } : null);
    setIsOn(!!query);
  }, []);

  const show = useCallback((range: Range | undefined) => {
    const el = scroller.current;
    if (!el || !range) return;
    hold();
    const [view, place] = [el.getBoundingClientRect(), range.getBoundingClientRect()];
    if (place.top < view.top + ABOVE || place.bottom > view.bottom - BELOW) el.scrollTop += (place.top + place.bottom - view.top - view.bottom) / 2;
    const wide = range.startContainer.parentElement?.closest("pre");
    if (!wide) return;
    const box = wide.getBoundingClientRect();
    if (place.left < box.left || place.right > box.right) wide.scrollLeft += place.left - box.left - box.width / 3;
  }, [scroller, hold]);

  /** The same words again go on to the next one, or `back`. New ones begin at what can be seen, or `back` from the end. */
  const find = useCallback((query: string, back = false) => {
    const { current: was } = found;
    const ranges = content.current && query ? findText(content.current, query) : [];
    const count = ranges.length;
    let at = back ? count - 1 : ranges.findIndex((range) => range.getBoundingClientRect().bottom > (scroller.current?.getBoundingClientRect().top ?? 0));
    if (query === was.query && was.at >= 0 && count) at = (Math.min(was.at, count - 1) + (back ? -1 : 1) + count) % count;
    else if (at < 0 && count) at = 0;
    mark(query, ranges, at);
    show(ranges[at]);
    return ranges[at]?.getBoundingClientRect() ?? null;
  }, [content, scroller, mark, show]);

  const stop = useCallback(() => mark("", [], -1), [mark]);

  useEffect(() => {
    const el = content.current;
    if (!isOn || !el) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const watch = new MutationObserver(() => {
      timer ??= setTimeout(() => {
        timer = undefined;
        const { query, at } = found.current;
        const ranges = findText(el, query);
        mark(query, ranges, Math.min(Math.max(at, 0), ranges.length - 1));
      }, AGAIN);
    });
    watch.observe(el, { childList: true, characterData: true, subtree: true });
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [isOn, content, mark]);
  useEffect(() => stop, [stop]);

  return { matches, find, stop };
}
