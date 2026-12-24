import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { isTouchDevice } from "../../utils/platform";

/** Which match is shown, counted from 1, or 0 when there are too many to tell. */
export interface Matches {
  at: number;
  of: number;
}

/** Where a search begins. Every opening is a new `round`. */
export interface Finding {
  /** What was selected when it opened, or looked for before. */
  query: string;
  /** Somebody came for this one: the last of them is shown, and on a phone no keyboard covers it. */
  isGiven?: boolean;
  round: number;
}

interface FindBarProps {
  finding: Finding;
  /** What is searched: "the terminal" or "the conversation". */
  place: string;
  matches: Matches | null;
  /** Answers where on screen the match is. */
  onFind: (query: string, back?: boolean) => DOMRect | null;
  onClose: () => void;
}

/** So much stays free between the bar and what was found. */
const FREE = 6;

const counted = ({ at, of }: Matches) => (!of ? "None" : at ? `${at} of ${of}` : `Over ${of}`);

export function FindBar({ finding, place, matches, onFind, onClose }: FindBarProps) {
  const [query, setQuery] = useState(finding.query);
  const [lower, setLower] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLElement>(null);

  /** What stands in the first rows cannot be scrolled out from under the bar, so the bar makes room. */
  const find = (text: string, back?: boolean) => {
    const at = onFind(text, back);
    const { offsetTop, offsetHeight, offsetParent } = bar.current!;
    const { left, right } = bar.current!.getBoundingClientRect();
    const top = offsetParent!.getBoundingClientRect().top + offsetTop;
    const isCovered = at && at.right > left - FREE && at.left < right + FREE && at.top < top + offsetHeight + FREE && at.bottom > top - FREE;
    setLower(isCovered ? at.bottom + FREE - top : 0);
  };
  useEffect(() => {
    if (!finding.isGiven || !isTouchDevice()) {
      input.current?.focus();
      input.current?.select();
    }
    if (finding.query) find(finding.query, finding.isGiven);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <search ref={bar} className="find" data-testid="find" style={{ translate: `0 ${lower}px` }}>
      <input
        ref={input}
        type="text"
        aria-label={`Find in ${place}`}
        placeholder="Find"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          find(e.target.value);
        }}
        onKeyDown={(e) => {
          const again = e.key === "Enter" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g");
          if (!again && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (again) find(query, e.shiftKey);
          else onClose();
        }}
      />
      <output className="find-count">{query && matches ? counted(matches) : ""}</output>
      <button type="button" className="icon-button" aria-label="Previous match" title="Previous (⇧⏎)" onClick={() => find(query, true)}><ChevronUp /></button>
      <button type="button" className="icon-button" aria-label="Next match" title="Next (⏎)" onClick={() => find(query)}><ChevronDown /></button>
      <button type="button" className="icon-button" aria-label="Close find" title="Close (Esc)" onClick={onClose}><X /></button>
    </search>
  );
}
