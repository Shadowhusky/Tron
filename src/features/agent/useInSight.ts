import { useState } from "react";
import type { ThreadItem } from "./threadModel";

/** So many rows are in sight of a request that goes on for hours. */
const LATEST = 60;
const MANY = 2 * LATEST;
/** So many more come at once when somebody wants to see what was before. */
const PAGE = 300;

const nameAt = (items: ThreadItem[], at: number) => items.slice(Math.max(0, at)).find(({ kind }) => kind !== "plan")?.key ?? null;
/** The first row in sight as long as nobody wants to see more. All of them are when there are not that many. */
const lastOnes = (items: ThreadItem[]) => (items.length > MANY ? nameAt(items, items.length - LATEST) : null);

interface Options {
  /** Its steps are folded into one row until somebody opens it. */
  isFolded: boolean;
  /** Only its last rows are in sight when it has many, and one row above them holds the others. */
  isShortened: boolean;
  /** Grows when somebody was at the end, where rows further up can go without a change on the screen. */
  rested: number;
}

/** From which row on a request is in sight, and what a press on the row that holds the others does. */
export function useInSight(items: ThreadItem[], { isFolded, isShortened, rested }: Options) {
  const top = nameAt(items, 0);
  const [first, setFirst] = useState(() => (isShortened ? lastOnes(items) : null));
  const [isOpen, setOpen] = useState(false);
  const [was, setWas] = useState({ top, rested });
  const indexOf = (name: string | null) => Math.max(0, items.findIndex(({ key }) => key === name));

  if (was.top !== top || was.rested !== rested) {
    setWas({ top, rested });
    if (was.top && was.top !== top) {
      // Something came in above. Whoever wanted to see more goes on scrolling, and nobody else is shown more than fills the sheet.
      const before = indexOf(first ?? was.top);
      const from = !isOpen ? Math.min(before, items.length - LATEST) : first ? before : before - PAGE;
      setFirst(from > 0 && items.length > MANY ? nameAt(items, from) : null);
    } else if (isShortened && !isFolded && rested > was.rested && items.length - indexOf(first) > MANY) {
      setFirst(lastOnes(items));
      setOpen(false);
    }
  }

  const from = isFolded && !isOpen ? items.length : indexOf(first);
  const press = () => {
    const more = from > PAGE ? nameAt(items, from - PAGE) : null;
    setFirst(from ? more : isShortened && !isFolded ? lastOnes(items) : null);
    setOpen(from > 0);
  };
  return { from, isOpen, press };
}
