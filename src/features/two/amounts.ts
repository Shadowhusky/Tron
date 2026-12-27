import { useEffect, useState } from "react";
import type changes from "../../../shared/changes.cjs";
import { ask } from "../changes/ask";
import { sayAmount, sayFiles } from "../changes/madeText";
import type { Tries } from "./tries";

const MINUTE = 60_000;

/** "4 min", and "1 h 5 min". Nothing in the first minute. */
export function sayTime(ms: number) {
  const minutes = Math.floor(ms / MINUTE);
  if (minutes < 60) return minutes > 0 ? `${minutes} min` : "";
  return `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

export const sayDone = ({ files = 0, added = 0, removed = 0 }: Partial<changes.Amount>) => (files ? `${sayFiles(files)} ${sayAmount({ added, removed })}`.trim() : "Nothing changed");

/** How much each copy differs, by its folder, once its agent is through. */
export function useAmounts(sessionId: string, { sides }: Tries) {
  const [amounts, setAmounts] = useState(new Map<string, Partial<changes.Amount>>());
  const through = sides.map(({ attempt }) => attempt?.doneAt ?? 0).join();
  useEffect(() => {
    if (!/[1-9]/.test(through)) return;
    let isHere = true;
    void ask(sessionId, "copies").then((copies) => isHere && setAmounts(new Map(copies.map((copy) => [copy.path, copy]))), () => {});
    return () => void (isHere = false);
  }, [sessionId, through]);
  return amounts;
}
