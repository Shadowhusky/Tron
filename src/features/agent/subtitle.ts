// What a model thinks arrives faster than anybody reads. Like in a film, one sentence is shown until it could be read,
// and then the newest one takes its place. Whoever wants every word opens the row.

export interface Sentence {
  text: string;
  /** Where it begins in the thought. */
  from: number;
  /** It will not grow any more. */
  whole: boolean;
}

/** Models that sum up what they think put a headline above each part. */
const HEADLINE = /^[ \t]*\*\*([^*\n]{2,90})\*\*[ \t]*$/;
const FENCE = /^\s*(?:```|~~~)/;
const LIST_MARK = /^\s*(?:[-*+•]|\d+[.)]|#{1,6}|>)\s+/;
const ENDED = /[.!?…。！？]["'”’)\]*]*\s+$|[。！？]$/;

const segmenter = new Intl.Segmenter(undefined, { granularity: "sentence" });

const plain = (text: string) => text.replace(LIST_MARK, "").replace(/\*\*|__/g, "").replace(/\s+/g, " ").trim();

/** The sentences of a thought from `from` on, without headlines, code blocks and the marks of lists. */
export function sentencesIn(thought: string, from = 0): Sentence[] {
  const found: Sentence[] = [];
  let at = from;
  let fenced = false;
  for (const line of thought.slice(from).split(/(?<=\n)/)) {
    const start = at;
    at += line.length;
    if (FENCE.test(line)) fenced = !fenced;
    else if (!fenced && !HEADLINE.test(line.trimEnd()))
      for (const { segment, index } of segmenter.segment(line)) {
        const text = plain(segment);
        const last = index + segment.length === line.length && !line.endsWith("\n");
        if (/\p{L}/u.test(text)) found.push({ text, from: start + index, whole: !last || ENDED.test(segment) });
      }
  }
  return found;
}

/** What the model says it is doing, in its own few words. */
export function headlineOf(thought: string): string {
  const lines = thought.split("\n");
  // The last line may still grow.
  for (let i = lines.length - (thought.endsWith("\n") ? 1 : 2); i >= 0; i--) {
    const headline = HEADLINE.exec(lines[i])?.[1].trim();
    if (headline) return headline.replaceAll("`", "");
  }
  return "";
}

const WIDE = /[\u2E80-\uFFFF]/g;
const [QUICK, LONG] = [1200, 3600];
/** In milliseconds. A letter of Chinese, Japanese or Korean says as much as four others. */
export function timeToRead(text: string): number {
  const wide = text.match(WIDE)?.length ?? 0;
  return Math.min(LONG, Math.max(QUICK, (text.length - wide + wide * 4) * 26));
}
/** A sentence that still grows is worth showing once it has a few words. */
const begun = (text: string) => text.length + 3 * (text.match(WIDE)?.length ?? 0) >= 16;

export interface Shown extends Sentence {
  since: number;
  /** So many of its words have been on screen. */
  known: number;
}
export const NOTHING_YET: Shown = { text: "", from: 0, whole: false, since: 0, known: 0 };

export interface Word {
  text: string;
  code: boolean;
}
/** The words of a sentence. What stands between backticks is code, also while the second one is missing. */
export const wordsOf = (sentence: string): Word[] =>
  sentence.split("`").flatMap((part, i) => (part.match(/[\u2E80-\uFFFF]{1,2}|[^\s\u2E80-\uFFFF]+\s*|\s+/g) ?? []).map((text) => ({ text, code: i % 2 === 1 })));

/** The sentence to show now. */
export function nextShown(thought: string, shown: Shown, now: number): Shown {
  const again = shown.text && thought.length >= shown.from + shown.text.length;
  const [current, ...later] = sentencesIn(thought, again ? shown.from : 0);
  const start = (sentence: Sentence): Shown => ({ ...sentence, since: now, known: 0 });
  if (!current) return again ? shown : NOTHING_YET;
  if (!again) return begun(current.text) || current.whole ? start(current) : NOTHING_YET;
  if (current.whole && now - shown.since >= timeToRead(current.text)) {
    const newest = later.filter(({ whole }) => whole).at(-1) ?? later.at(-1);
    if (newest && (newest.whole || begun(newest.text))) return start(newest);
  }
  if (current.text === shown.text && current.whole === shown.whole) return shown;
  return { ...shown, ...current, known: wordsOf(shown.text).length };
}
