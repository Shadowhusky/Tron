import { useEffect, useRef, useState } from "react";
import { useHistory } from "../../contexts/HistoryContext";
import { getCommandCompletions, onMachine } from "../../utils/commandClassifier";
import { isTouchDevice } from "../../utils/platform";
import { shellHistory } from "./programs";
import { fromHistory, searchHistory, stillFitting, withCompletions, type Suggestion } from "./suggest";

interface State {
  items: Suggestion[];
  /** The list is open: the row that is picked, if any, and what was typed before a search began. */
  open: { at: number; search?: { before: string } } | null;
  /** From elsewhere, and all of them fit. */
  isGiven?: boolean;
}

const NONE: State = { items: [], open: null };
const PAUSE = isTouchDevice() ? 400 : 80;

/** Offers whole lines for what is being typed, and looks through everything typed before. */
export function useSuggestions(sessionId: string, machine: string, text: string) {
  const { history } = useHistory();
  const [state, setState] = useState(NONE);
  const shell = useRef<string[]>([]);
  const turn = useRef(0);
  const timer = useRef(0);

  useEffect(() => {
    void shellHistory().then((lines) => {
      shell.current = lines;
    });
    return () => clearTimeout(timer.current);
  }, []);

  const search = state.open?.search;
  const items = search || state.isGiven ? state.items : stillFitting(text, state.items);
  const at = state.open ? Math.min(state.open.at, items.length - 1) : -1;
  const open = !!search || (!!state.open && items.length > 0);
  const first = items[0];
  // Names of programs turn up while a question is being typed too, so those only show in the list.
  const ghost = !search && at < 0 && first && (first.from !== "program" || text.includes(" ")) && (!state.isGiven || (text.length > 1 && first.line.startsWith(text))) ? first.line.slice(text.length) : "";

  const settle = () => {
    turn.current++;
    clearTimeout(timer.current);
  };
  const clear = () => {
    settle();
    setState((was) => (was === NONE ? was : NONE));
  };
  const find = (query: string, before: string) =>
    setState({ items: searchHistory(query, history, shell.current), open: { at: 0, search: { before } } });

  /** Earlier lines, and what the shell makes of this one. */
  const look = async (value: string, earlier: Suggestion[]) => {
    const alone = !/\S\s/.test(value);
    const found = (await window.electron?.ipcRenderer?.getCompletions?.(value.trimStart(), undefined, sessionId).catch(() => [])) ?? [];
    const names = alone ? onMachine(machine, () => getCommandCompletions(value.trim(), 8)) : [];
    return withCompletions(value, earlier, [...names, ...found], alone ? "program" : "shell");
  };

  /** For a Tab that comes before the list does: the best line, or behind a space the list of all that is there. */
  const complete = async (value: string): Promise<string | null> => {
    settle();
    const mine = turn.current;
    const all = await look(value, []);
    if (mine !== turn.current || !all.length) return null;
    if (!/\s$/.test(value)) return all[0].line;
    setState({ items: all, open: { at: 0 } });
    return null;
  };

  const typed = (value: string, command: boolean) => {
    settle();
    if (search) return find(value, search.before);
    const earlier = fromHistory(value, history, shell.current);
    const slash = value.startsWith("/") && earlier.some((s) => s.note);
    setState((was) => ({ items: earlier.length ? earlier : stillFitting(value, was.items), open: slash ? { at: -1 } : null }));

    if (slash || !value.trim() || /\n|\s$/.test(value) || (!command && /\S\s/.test(value))) return;
    const mine = turn.current;
    timer.current = window.setTimeout(async () => {
      const all = await look(value, earlier);
      if (mine === turn.current) setState((was) => (was.open ? was : { items: all, open: null }));
    }, PAUSE);
  };

  const move = (step: 1 | -1) => {
    if (!open) return setState((was) => ({ ...was, open: { at: 0 } }));
    const next = at + step;
    if (next < 0 && !search) return setState((was) => ({ ...was, open: null }));
    setState((was) => ({ ...was, open: was.open && { ...was.open, at: Math.max(0, Math.min(items.length - 1, next)) } }));
  };

  return {
    items,
    open,
    at,
    search,
    ghost,
    picked: open ? items[at] : undefined,
    typed,
    complete,
    move,
    find,
    clear,
    /** Shows these, and nothing else. */
    offer: (given: Suggestion[]) => {
      settle();
      setState(given.length ? { items: given, open: { at: -1 }, isGiven: true } : NONE);
    },
    isGiven: !!state.isGiven,
    close: () => setState((was) => (was.isGiven ? NONE : { ...was, open: null })),
  };
}
