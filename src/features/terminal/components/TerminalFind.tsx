import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";

interface TerminalFindProps {
  /** What was selected when it opened. */
  initial: string;
  onFind: (query: string, back?: boolean) => void;
  onClose: () => void;
}

export function TerminalFind({ initial, onFind, onClose }: TerminalFindProps) {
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
          if (e.key !== "Enter" && e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === "Enter") onFind(query, e.shiftKey);
          else onClose();
        }}
      />
      <button type="button" className="icon-button" aria-label="Previous match" title="Previous (⇧⏎)" onClick={() => onFind(query, true)}><ChevronUp /></button>
      <button type="button" className="icon-button" aria-label="Next match" title="Next (⏎)" onClick={() => onFind(query)}><ChevronDown /></button>
      <button type="button" className="icon-button" aria-label="Close find" title="Close (Esc)" onClick={onClose}><X /></button>
    </search>
  );
}
