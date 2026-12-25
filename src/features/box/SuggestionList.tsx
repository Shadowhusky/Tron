import { useEffect, useRef } from "react";
import { keepFocus } from "./Key";
import type { Suggestion } from "./suggest";

interface SuggestionListProps {
  id: string;
  items: Suggestion[];
  at: number;
  searching: boolean;
  onPick: (item: Suggestion) => void;
}

/** Whole lines to choose from. The picked one shows in the text row below. */
export function SuggestionList({ id, items, at, searching, onPick }: SuggestionListProps) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.children[at]?.scrollIntoView({ block: "nearest" });
  }, [at, items]);

  return (
    <div ref={list} id={id} className="suggestions" role="listbox" aria-label={searching ? "Earlier commands" : "Suggestions"} data-testid="suggestions">
      {items.map((item, i) => (
        <button
          key={item.shown ? `${item.note}${item.shown}` : item.line}
          type="button"
          id={`${id}-${i}`}
          role="option"
          tabIndex={-1}
          aria-selected={i === at}
          onPointerDown={keepFocus}
          onClick={() => onPick(item)}
          data-kind={item.kind}
          title={item.kind && `${item.shown} ${item.hint ?? ""}\n${item.note}`}
        >
          <code>{item.shown ?? item.line}{item.hint && <span> {item.hint}</span>}</code>
          {item.note && <small>{item.note}</small>}
        </button>
      ))}
      {!items.length && <p>Nothing typed before matches.</p>}
    </div>
  );
}
