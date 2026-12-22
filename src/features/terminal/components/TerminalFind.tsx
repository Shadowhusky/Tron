import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

/** Which match is shown, counted from 1, or 0 when there are too many to tell. */
export interface Matches {
  at: number;
  of: number;
}

interface TerminalFindProps {
  /** What was selected when it opened, or looked for before. */
  initial: string;
  matches: Matches | null;
  onFind: (query: string, back?: boolean) => void;
  onClose: () => void;
}

const counted = ({ at, of }: Matches) => (!of ? "None" : at ? `${at} of ${of}` : `Over ${of}`);

export function TerminalFind({ initial, matches, onFind, onClose }: TerminalFindProps) {
  const [query, setQuery] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.select();
    if (initial) onFind(initial);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <search className="find" data-testid="terminal-find">
      <input
        ref={input}
        autoFocus
        type="text"
        aria-label="Find in the terminal"
        placeholder="Find"
        spellCheck={false}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          onFind(e.target.value);
        }}
        onKeyDown={(e) => {
          const again = e.key === "Enter" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "g");
          if (!again && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (again) onFind(query, e.shiftKey);
          else onClose();
        }}
      />
      <output className="find-count">{query && matches ? counted(matches) : ""}</output>
      <button type="button" className="icon-button" aria-label="Previous match" title="Previous (⇧⏎)" onClick={() => onFind(query, true)}><ChevronUp /></button>
      <button type="button" className="icon-button" aria-label="Next match" title="Next (⏎)" onClick={() => onFind(query)}><ChevronDown /></button>
      <button type="button" className="icon-button" aria-label="Close find" title="Close (Esc)" onClick={onClose}><X /></button>
    </search>
  );
}
