import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import type { LineColour } from "../../types";
import { AgentContext } from "../../contexts/AgentContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines, useSessionNames } from "../../contexts/MachineContext";
import { PastThread } from "../../features/agent/components/PastThread";
import { saidIn } from "../../features/agent/threadModel";
import { useRealMove } from "../../hooks/useRealMove";
import { returnFocus } from "../../services/keys";
import { isSshOnly } from "../../services/mode";
import { findConversations, findProjects, lookInside, type Agent, type Past, type Project } from "../../services/pastConversations";
import { readAllLines } from "../../services/terminalBuffer";
import { ago } from "../../utils/ago";
import { fuzzyFilter } from "../../utils/fuzzy";
import { leaves } from "../../utils/machines";
import { overlay, slideDown } from "../../utils/motion";
import { placeOfFolder } from "../../utils/folderPath";
import { extractFilename, isTouchDevice } from "../../utils/platform";
import { extractContextSnippet, lastLineWith, searchable, type Searchable } from "../../utils/tabSwitcher";

/** What it is open for: everything, only sessions, only past conversations with agents, or a project to start one in. */
export type Looking = "all" | "sessions" | "conversations" | "projects";
const HINT: Record<Looking, { whole: string; short: string; testId: string }> = {
  all: { whole: "Find a session or a command, or ask something", short: "Find something, or ask", testId: "command-palette" },
  sessions: { whole: "Find a session by name or by what it printed", short: "Find a session", testId: "tab-search" },
  conversations: { whole: "Find a conversation by its name or by what was said", short: "Find a conversation", testId: "conversations" },
  projects: { whole: "Start an agent in which project?", short: "In which project?", testId: "projects" },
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
  /** Its keys. */
  hint?: string;
  /** The machine it is on, or who takes it. A touch screen has no room for this, nor for keys. */
  whose?: string;
  when?: string;
  detail?: ReactNode;
  /** The detail is what somebody said, and nothing that a program printed. */
  isSaid?: boolean;
  line?: LineColour;
  /** It leads to something else in here. */
  isInside?: boolean;
  /** It takes a moment to find. As long as not everything is there, others may still come in above it. */
  isLate?: boolean;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  looking: Looking;
  initialQuery?: string;
  actions: PaletteAction[];
  onAsk: (text: string) => void;
  /** Starts this agent in a folder that somebody still has to choose. */
  onElsewhere: (agent: Agent) => void;
  onClose: () => void;
}

const MIN_CONTENT_QUERY = 3;
/** So many past conversations stand among everything else, or projects. */
const FEW = 5;
/** For whoever types on, and before the files of all conversations are read. */
const PAUSE = 120;
const LONG_PAUSE = 300;
/** So long Enter waits for past conversations. Nobody has to wait for them who only wants to ask something. */
const PATIENCE = 1_000;
/** Whoever tries again sees that it is tried, also when it fails at once. */
const SEEN = 400;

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

/** Past conversations with these words, and the words that they belong to. */
function usePast(search: string, isWanted: boolean, tries: number) {
  const [past, setPast] = useState<{ search: string; found: Past[]; isFailed: boolean; now: number } | null>(null);
  useEffect(() => {
    if (!isWanted) return;
    let isOver = false;
    const timer = setTimeout(async () => {
      const found = await findConversations(search).catch(() => null);
      if (!isOver) setPast({ search, found: found ?? [], isFailed: !found, now: Date.now() });
    }, search ? PAUSE : 0);
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
  }, [search, isWanted, tries]);
  return past;
}

/** Where somebody has worked with an agent. Null until it is known. */
function useProjects(isWanted: boolean, tries: number) {
  const [projects, setProjects] = useState<{ all: Project[]; tries: number; isFailed: boolean; now: number } | null>(null);
  useEffect(() => {
    if (!isWanted || projects?.tries === tries) return;
    let isOver = false;
    void findProjects().catch(() => null).then((all) => !isOver && setProjects({ all: all ?? [], tries, isFailed: !all, now: Date.now() }));
    return () => {
      isOver = true;
    };
  }, [isWanted, projects, tries]);
  return projects;
}
/** The agents that somebody uses, the last one first. */
const agentsOf = (projects: Project[]) => [...new Set<Agent>(projects.flatMap(({ agents }) => agents))];

interface Inside {
  search: string;
  found: Past[];
  isAll: boolean;
  isFailed: boolean;
  now: number;
}
/** Conversations in which these words were said, as far as they have been read until now. */
function useInside(search: string, isWanted: boolean, tries: number) {
  const [inside, setInside] = useState<Inside | null>(null);
  useEffect(() => {
    if (!isWanted) return;
    let stop: (() => void) | undefined;
    const timer = setTimeout(() => {
      stop = lookInside(search, (found, isAll, isFailed) => setInside({ search, found, isAll, isFailed, now: Date.now() }));
    }, LONG_PAUSE);
    return () => {
      clearTimeout(timer);
      stop?.();
    };
  }, [search, isWanted, tries]);
  return isWanted ? inside : null;
}

const includes = (text: string | undefined, words: string) => !!text?.toLowerCase().includes(words.toLowerCase());
/** The words as they stand in a text: together, or each for itself. */
const wordsIn = (text: string | undefined, search: string) => (includes(text, search) ? [search] : search.split(/\s+/));

function Panel({ looking: opened, initialQuery = "", actions, onAsk, onElsewhere, onClose }: Omit<CommandPaletteProps, "open">) {
  const [looking, setLooking] = useState(opened);
  const [reading, setReading] = useState<{ past: Past; when: string; words: string[]; over: string | null } | null>(null);
  const sessionsOnly = looking === "sessions";
  const { sessions, activeSessionId, revealSession, goOnWith, startAgent } = useLayout();
  const agents = useContext(AgentContext);
  const { groups } = useMachines();
  const names = useSessionNames();
  const [query, setQuery] = useState(initialQuery);
  const search = query.trim();
  const [at, setAt] = useState(0);
  // Somebody went to a row themselves. Otherwise Enter means the first hit for the words, also when that is still to come.
  const [isChosen, setChosen] = useState(false);
  const [waits, setWaits] = useState<false | number>(false);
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
  useEffect(() => {
    if (!reading) input.current?.focus();
  }, [reading]);
  // A file that is named there can be opened. Then this is in the way.
  useEffect(() => {
    if (reading && reading.over !== activeSessionId) onClose();
  }, [reading, activeSessionId, onClose]);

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

  const isPast = looking === "conversations";
  const isStart = looking === "projects";
  const texts = useTexts(places, !!search && !isPast && !isStart);
  const [tries, setTries] = useState(0);
  const past = usePast(search, isPast || (looking === "all" && search.length >= MIN_CONTENT_QUERY), tries);
  const inside = useInside(search, isPast && !!search, tries);
  const projects = useProjects(isStart || (looking === "all" && !isSshOnly() && search.length >= MIN_CONTENT_QUERY), tries);
  const [isTrying, setTrying] = useState(false);
  useEffect(() => {
    if (!isTrying) return;
    const timer = setTimeout(setTrying, SEEN, false);
    return () => clearTimeout(timer);
  }, [isTrying]);
  const again = useCallback(() => {
    setTries((n) => n + 1);
    setTrying(true);
  }, []);
  const rows = useMemo<Row[]>(() => {
    const session = (p: (typeof places)[number], detail?: ReactNode): Row => ({
      id: p.id,
      section: "Sessions",
      label: p.name,
      whose: p.machine,
      detail,
      line: p.colour,
      run: () => revealSession(p.id),
    });
    const conversation = (one: Past, now: number): Row => {
      const hit = one.said && extractContextSnippet(one.said, wordsIn(one.said, search).find((word) => includes(one.said, word)) ?? search, { window: 84 });
      const when = one.openIn ? "Open now" : ago(one.at, now);
      return {
        id: `${one.agent} ${one.id}`,
        section: "Past conversations",
        label: one.title,
        when,
        isSaid: true,
        isLate: true,
        detail: hit ? <>{hit.prefix}<b>{hit.match}</b>{hit.suffix}</> : `${one.agent} in ${extractFilename(one.folder) || one.folder}${one.isElsewhere ? ", open in another program. This makes a copy" : ""}`,
        run: () => void goOnWith(one),
        // Whoever looks for something that was said wants to read it first.
        ...(one.place !== undefined && { section: "In what was said", isInside: true, run: () => setReading({ past: one, when, words: wordsIn(one.said, search), over: activeSessionId }) }),
      };
    };
    const unread = (section: string): Row => ({ id: "again", section, label: isTrying ? "Trying again" : "Try again", isInside: true, isLate: true, run: again });
    // What was found for the words before stays until there is something for the new ones.
    const talks = past ? past.found.map((one) => conversation(one, past.now)) : [];
    const trouble = past?.isFailed || (isPast && inside?.isFailed) ? [unread("The past conversations could not be read")] : projects?.isFailed ? [unread("Your projects could not be read")] : [];
    if (isPast) return [...talks, ...(inside?.found.map((one) => conversation(one, inside.now)) ?? []), ...trouble];

    // The agent that was there last is meant, unless somebody asks for the other one.
    const used = agentsOf(projects?.all ?? []);
    const starts = (projects?.all ?? []).flatMap((one) => {
      const others = search ? used.filter((agent) => !one.agents.includes(agent)) : [];
      return (search ? [...one.agents, ...others] : one.agents.slice(0, 1)).map((agent) => ({ one, agent, name: extractFilename(one.folder) || one.folder }));
    });
    const start = ({ one: { folder, at }, agent, name }: (typeof starts)[number]): Row => ({
      id: `${agent} ${folder}`,
      section: isStart ? "Projects" : "Start an agent",
      label: name,
      when: ago(at, projects!.now),
      isSaid: true,
      isLate: true,
      detail: `${agent} in ${placeOfFolder(folder)}`,
      run: () => void startAgent(folder, agent),
    });
    if (isStart) {
      if (!projects) return [];
      const elsewhere = (used.length ? used : ["Claude Code" as const]).map((agent): Row => ({ id: `another ${agent}`, section: "More", label: "Another folder", isSaid: true, detail: `${agent} in a folder that you choose`, run: () => onElsewhere(agent) }));
      return [...fuzzyFilter(search, starts, ({ name, agent }) => `${name} ${agent}`).map(start), ...trouble, ...elsewhere];
    }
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
          found.push({ ...session(p, <>{hit.prefix}<b>{hit.match}</b>{hit.suffix}</>), section, run, isSaid: kind === "said", isLate: true });
        }
      };
      inside("Printed in", "printed", "terminal");
      inside("Said in", "said", "thread");
    }
    if (!sessionsOnly && search.length >= MIN_CONTENT_QUERY) {
      found.push(...fuzzyFilter(search, starts, ({ name, agent }) => `${name} ${agent}`).slice(0, FEW).map(start), ...talks.slice(0, FEW), ...trouble);
    }
    if (!sessionsOnly && search && (search.includes(" ") || found.length === 0)) {
      found.push({ id: "ask", section: "Ask", label: search, whose: "Ask Tron", isLate: true, run: () => onAsk(search) });
    }
    if (!sessionsOnly && !isSshOnly() && search.length >= MIN_CONTENT_QUERY) {
      found.push({ id: "inside", section: "More", label: <>Look for “{search}” in all past conversations</>, isInside: true, isLate: true, run: () => (setLooking("conversations"), setAt(0), setChosen(false)) });
    }
    return found;
  }, [places, texts, past, inside, projects, search, sessionsOnly, isPast, isStart, activeSessionId, actions, revealSession, goOnWith, startAgent, onElsewhere, onAsk, again, isTrying]);

  const current = Math.min(at, rows.length - 1);
  useEffect(() => {
    list.current?.querySelector(`[data-at="${current}"]`)?.scrollIntoView({ block: "nearest" });
  }, [current, reading]);
  const isUpToDate = past?.search === search;
  const isSettled = isPast ? isUpToDate : isStart ? !!projects : search.length < MIN_CONTENT_QUERY || (!!texts && (sessionsOnly || (isUpToDate && (isSshOnly() || !!projects))));
  // More may come, but only below what is there already.
  const isLooking = isPast && !!search && !(inside?.search === search && inside.isAll);

  const run = (row: Row | undefined) => {
    if (!row) return;
    if (row.isInside) return row.run();
    // Closing hands the focus back at once, and an action that moves it wins. What is typed next belongs to that.
    flushSync(onClose);
    row.run();
  };
  const choose = (i: number) => {
    setAt(i);
    setChosen(true);
    setWaits(false);
  };
  useEffect(() => {
    if (!waits) return;
    const isThere = isSettled && (rows.length > 0 || !isLooking);
    if (isPast && !isThere) return;
    const timer = setTimeout(() => {
      setWaits(false);
      // Those that are still shown for the words before are not meant.
      run(isThere ? rows[0] : rows.find(({ section }) => section !== "Past conversations"));
    }, isThere ? 0 : waits + PATIENCE - Date.now());
    return () => clearTimeout(timer);
  });

  const dialog = { variants: slideDown, className: "palette", role: "dialog", inert: !present, "aria-modal": true, "aria-label": reading?.past.title ?? "Search", "data-testid": sessionsOnly ? "tab-search-palette" : HINT[looking].testId };
  if (reading) {
    const { past, when, words } = reading;
    const goOn = () => {
      flushSync(onClose);
      void goOnWith(past);
    };
    return (
      <motion.div {...dialog} data-reads>
        <PastThread past={past} when={when} words={words} onBack={() => setReading(null)} onGoOn={goOn} />
      </motion.div>
    );
  }
  return (
    <motion.div {...dialog}>
      <input
        ref={input}
        value={query}
        role="combobox"
        aria-expanded
        aria-controls="palette-rows"
        aria-activedescendant={rows[current] ? `palette-${current}` : undefined}
        placeholder={HINT[looking][isTouchDevice() ? "short" : "whole"]}
        spellCheck={false}
        autoComplete="off"
        data-testid={`${HINT[looking].testId}-input`}
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
          setChosen(false);
          setWaits(false);
        }}
        onKeyDown={(e) => {
          const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (step) {
            e.preventDefault();
            choose((current + step + rows.length) % Math.max(1, rows.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            const row = rows[current];
            if (!isChosen && (row ? row.isLate && !isSettled : !isSettled || isLooking)) setWaits(Date.now());
            else run(row);
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
      />
      <div ref={list} id="palette-rows" role="listbox" className="palette-rows" data-testid="tab-search-results">
        {rows.length === 0 && !isLooking && !isStart && (isPast ? past?.search === search : texts || search.length < MIN_CONTENT_QUERY) && (
          <p className="palette-none">{search ? `Nothing matches “${search}”.` : "What you talk about with Claude Code or Codex in a terminal can be found here again, and gone on with."}</p>
        )}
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
              onPointerMove={(e) => moved(e) && choose(i)}
              onClick={() => run(row)}
            >
              {row.line && <i className="dot" aria-hidden />}
              <span>
                {row.label}
                {row.detail && <small data-said={row.isSaid || undefined}>{row.detail}</small>}
              </span>
              {row.hint && <kbd>{row.hint}</kbd>}
              {row.whose && <em>{row.whose}</em>}
              {row.when && <time>{row.when}</time>}
            </button>
          </div>
        ))}
        {isLooking && past?.search === search && <p className="palette-more" role="status">{rows.length ? "Still looking through older ones" : "Looking through what was said"}</p>}
        {(isPast ? !past : isStart && !projects) && <p className="palette-more" role="status">{isPast ? "Looking for past conversations" : "Looking for your projects"}</p>}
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
