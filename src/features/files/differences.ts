export interface Difference {
  from: number;
  to: number;
  insert: string;
}

/** Where each line begins, and where the last one ends. */
function starts(lines: string[]) {
  const at = [0];
  for (const line of lines) at.push(at.at(-1)! + line.length);
  return at;
}

/** Lines that both parts hold exactly once, in an order they share. */
function sameLines(a: string[], b: string[], [a0, a1, b0, b1]: number[]): [number, number][] {
  const place = (lines: string[], from: number, to: number) => {
    const at = new Map<string, number>();
    for (let i = from; i < to; i++) at.set(lines[i], at.has(lines[i]) ? -1 : i);
    return at;
  };
  const inB = place(b, b0, b1);
  const pairs = [...place(a, a0, a1)].map(([line, i]) => [i, inB.get(line) ?? -1] as [number, number]).filter(([i, j]) => i >= 0 && j >= 0).sort(([i], [j]) => i - j);
  // The longest run of them that also rises in the second text.
  const ends: number[] = [];
  const before = pairs.map(() => -1);
  pairs.forEach(([, j], n) => {
    let low = 0;
    for (let high = ends.length; low < high; ) {
      const middle = (low + high) >> 1;
      if (pairs[ends[middle]][1] < j) low = middle + 1;
      else high = middle;
    }
    if (low) before[n] = ends[low - 1];
    ends[low] = n;
  });
  const found: [number, number][] = [];
  for (let n = ends.at(-1) ?? -1; n >= 0; n = before[n]) found.push(pairs[n]);
  return found.reverse();
}

/** Only the letters that differ, so that a cursor in the line keeps its place too. */
function trimmed(from: number, old: string, now: string): Difference {
  const most = Math.min(old.length, now.length);
  let start = 0;
  while (start < most && old[start] === now[start]) start++;
  let end = 0;
  while (end < most - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return { from: from + start, to: from + old.length - end, insert: now.slice(start, now.length - end) };
}

/** What turns one text into the other. Whatever stays the same keeps the cursor and the lines on screen where they are. */
export function differences(before: string, after: string): Difference[] {
  if (before === after) return [];
  const a = before.split(/(?<=\n)/);
  const b = after.split(/(?<=\n)/);
  const at = starts(a);
  const to = starts(b);
  const found: Difference[] = [];
  const parts = [[0, a.length, 0, b.length]];
  for (let part = parts.pop(); part; part = parts.pop()) {
    let [a0, a1, b0, b1] = part;
    for (; a0 < a1 && b0 < b1 && a[a0] === b[b0]; b0++) a0++;
    for (; a0 < a1 && b0 < b1 && a[a1 - 1] === b[b1 - 1]; b1--) a1--;
    if (a0 === a1 && b0 === b1) continue;
    const same = a0 < a1 && b0 < b1 ? sameLines(a, b, [a0, a1, b0, b1]) : [];
    if (!same.length) {
      found.push(trimmed(at[a0], before.slice(at[a0], at[a1]), after.slice(to[b0], to[b1])));
      continue;
    }
    for (const [i, j] of [...same, [a1, b1]]) {
      parts.push([a0, i, b0, j]);
      [a0, b0] = [i + 1, j + 1];
    }
  }
  return found.sort((x, y) => x.from - y.from);
}
