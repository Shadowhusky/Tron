import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import type { LineColour } from "../../types";
import { AgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { saidIn } from "../../features/agent/threadModel";
import { useRealMove } from "../../hooks/useRealMove";
import { returnFocus } from "../../services/keys";
import { readAllLines } from "../../services/terminalBuffer";
import { fuzzyFilter } from "../../utils/fuzzy";
import { leaves } from "../../utils/machines";
import { overlay, slideDown } from "../../utils/motion";
import { isTouchDevice } from "../../utils/platform";
import { extractContextSnippet, lastLineWith, searchable, type Searchable } from "../../utils/tabSwitcher";

/** For finding a session, and for everything. */
const HINT = {
  whole: ["Find a session by name or by what it printed", "Find a session or a command, or ask something"],
  short: ["Find a session", "Find something, or ask"],
};

export interface PaletteAction {
  id: string;
  label: string;
  hint?: string;
  section: string;
  run: () => void;
}

interface Row {
  id: string;
  section: string;
  label: ReactNode;
  hint?: string;
  detail?: ReactNode;
  line?: LineColour;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  /** Only sessions, for jumping between them. */
  sessionsOnly?: boolean;
  initialQuery?: string;
  actions: PaletteAction[];
  onAsk: (text: string) => void;
  onClose: () => void;
}

const MIN_CONTENT_QUERY = 3;

interface Place {
  id: string;
  name: string;
  machine: string;
  colour: LineColour;
  /** The requests of its conversation, and the answers. */
  said: string[];
}

/** What each session shows and what was said there. It is read one session at a time, so that typing stays quick. */
function useTexts(places: Place[], isWanted: boolean) {
  const [texts, setTexts] = useState<Map<string, { printed: Searchable; said: Searchable }> | null>(null);
  useEffect(() => {
    if (!isWanted) return;
    let isOver = false;
    void (async () => {
      const read = new Map<string, { printed: Searchable; said: Searchable }>();
      for (const { id, said } of places) {
        await new Promise((resolve) => setTimeout(resolve));
        if (isOver) return;
        read.set(id, { printed: searchable(readAllLines(id)), said: searchable(said) });
      }
      setTexts(read);
    })();
    return () => {
      isOver = true;
    };
  }, [places, isWanted]);
  return texts;
}

function Panel({ sessionsOnly, initialQuery = "", actions, onAsk, onClose }: Omit<CommandPaletteProps, "open">) {
  const { sessions, activeSessionId, revealSession } = useLayout();
  const agents = useContext(AgentContext);
  const { groups } = useMachines();
  const names = useSessionNames();
  const [query, setQuery] = useState(initialQuery);
  const search = query.trim();
  const [at, setAt] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const moved = useRealMove();

  // While it fades out, the keys belong to what was there before, or to what was chosen.
  const present = useIsPresent();
  useEffect(() => {
    if (!present) return;
    const before = document.activeElement;
    input.current?.focus();
    input.current?.select();
    return () => returnFocus(before);
  }, [present]);

  const places = useMemo<Place[]>(
    () =>
      groups.flatMap((g) =>
        g.tabs.flatMap((tab) =>
          leaves(tab.root).map((pane) => ({
            id: pane.sessionId,
            name: names.get(pane.sessionId) ?? tab.title,
            machine: g.name,
            colour: g.colour,
            said: (sessions.get(pane.sessionId)?.interactions?.map(({ content }) => content) ?? saidIn(agents?.getSessionSnapshot(pane.sessionId).agentThread ?? [])).flatMap((text) => text.split("\n")),
          })),
        ),
      ),
    // Nothing may move under the hand while the palette is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const texts = useTexts(places, !!search);
  const rows = useMemo<Row[]>(() => {
    const session = (p: (typeof places)[number], detail?: ReactNode): Row => ({
      id: p.id,
      section: "Sessions",
      label: p.name,
      hint: p.machine,
      detail,
      line: p.colour,
      run: () => revealSession(p.id),
    });
    const others = places.filter((p) => search || sessionsOnly || p.id !== activeSessionId);
    const named = fuzzyFilter(search, others, (p) => `${p.name} ${p.machine}`);
    const found: Row[] = named.map((p) => session(p));
    if (!sessionsOnly) {
      for (const a of fuzzyFilter(search, actions, (a) => a.label)) {
        found.push({ ...a });
      }
    }
    if (search.length >= MIN_CONTENT_QUERY && texts) {
      const inside = (section: string, kind: "printed" | "said", place: "terminal" | "thread") => {
        for (const p of others) {
          const line = lastLineWith(texts.get(p.id)![kind], search);
          const hit = line && extractContextSnippet(line, search, { window: 84 });
          if (!hit) continue;
          const run = () => {
            revealSession(p.id);
            window.dispatchEvent(new CustomEvent("tron:find", { detail: { sessionId: p.id, place, query: search } }));
          };
          found.push({ ...session(p, <>{hit.prefix}<b>{hit.match}</b>{hit.suffix}</>), section, run });
        }
      };
      inside("Printed in", "printed", "terminal");
      inside("Said in", "said", "thread");
    }
    if (!sessionsOnly && search && (search.includes(" ") || found.length === 0)) {
      found.push({ id: "ask", section: "Ask", label: search, hint: "Ask Tron", run: () => onAsk(search) });
    }
    return found;
  }, [places, texts, search, sessionsOnly, activeSessionId, actions, revealSession, onAsk]);

  const current = Math.min(at, rows.length - 1);
  useEffect(() => {
    list.current?.querySelector(`[data-at="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const run = (row: Row | undefined) => {
    if (!row) return;
    // Closing hands the focus back at once, and an action that moves it wins. What is typed next belongs to that.
    flushSync(onClose);
    row.run();
  };

  return (
    <motion.div
      variants={slideDown}
      className="palette"
      role="dialog"
      inert={!present}
      aria-modal
      aria-label="Search"
      data-testid={sessionsOnly ? "tab-search-palette" : "command-palette"}
    >
      <input
        ref={input}
        value={query}
        role="combobox"
        aria-expanded
        aria-controls="palette-rows"
        aria-activedescendant={rows[current] ? `palette-${current}` : undefined}
        placeholder={HINT[isTouchDevice() ? "short" : "whole"][sessionsOnly ? 0 : 1]}
        spellCheck={false}
        autoComplete="off"
        data-testid={sessionsOnly ? "tab-search-input" : "command-palette-input"}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
        onKeyDown={(e) => {
          const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (step) {
            e.preventDefault();
            setAt((current + step + rows.length) % Math.max(1, rows.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            run(rows[current]);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <div ref={list} id="palette-rows" role="listbox" className="palette-rows" data-testid="tab-search-results">
        {rows.length === 0 && (texts || search.length < MIN_CONTENT_QUERY) && <p className="palette-none">Nothing matches “{search}”.</p>}
        {rows.map((row, i) => (
          <div key={`${row.section}-${row.id}`} role="presentation">
            {row.section !== rows[i - 1]?.section && <h4>{row.section}</h4>}
            <button
              type="button"
              id={`palette-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === current}
              data-at={i}
              data-line={row.line}
              onPointerMove={(e) => moved(e) && setAt(i)}
              onClick={() => run(row)}
            >
              {row.line && <i className="dot" aria-hidden />}
              <span>
                {row.label}
                {row.detail && <small>{row.detail}</small>}
              </span>
              {row.hint && <kbd>{row.hint}</kbd>}
            </button>
          </div>
        ))}
      </div>
    </motion.div>
  );
}

/** One place to look: sessions, actions, what sessions printed, and a question when nothing else fits. */
const CommandPalette = ({ open, ...panel }: CommandPaletteProps) =>
  createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          variants={overlay}
          initial="hidden"
          animate="visible"
          exit="exit"
          className="palette-scrim"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) panel.onClose();
          }}
        >
          <Panel {...panel} />
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );

export default CommandPalette;
