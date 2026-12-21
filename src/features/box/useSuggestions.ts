import { useEffect, useRef, useState } from "react";
import { useHistory } from "../../contexts/HistoryContext";
import { getCommandCompletions } from "../../utils/commandClassifier";
import { isTouchDevice } from "../../utils/platform";
import { shellHistory } from "./programs";
import { fromHistory, searchHistory, stillFitting, withCompletions, type Suggestion } from "./suggest";

interface State {
  items: Suggestion[];
  /** The list is open: the row that is picked, if any, and what was typed before a search began. */
  open: { at: number; search?: { before: string } } | null;
}

const NONE: State = { items: [], open: null };
const PAUSE = isTouchDevice() ? 400 : 80;

/** Offers whole lines for what is being typed, and looks through everything typed before. */
export function useSuggestions(sessionId: string, text: string) {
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
  const items = search ? state.items : stillFitting(text, state.items);
  const at = state.open ? Math.min(state.open.at, items.length - 1) : -1;
  const open = !!search || (!!state.open && items.length > 0);
  const first = items[0];
  // Names of programs turn up while a question is being typed too, so those only show in the list.
  const ghost = !search && at < 0 && first && (first.from !== "program" || text.includes(" ")) ? first.line.slice(text.length) : "";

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

  const typed = (value: string, command: boolean) => {
    settle();
    if (search) return find(value, search.before);
    const earlier = fromHistory(value, history, shell.current);
    const slash = value.startsWith("/") && earlier.some((s) => s.note);
    setState((was) => ({ items: earlier.length ? earlier : stillFitting(value, was.items), open: slash ? { at: -1 } : null }));

    const alone = !/\S\s/.test(value);
    const complete = window.electron?.ipcRenderer?.getCompletions;
    if (slash || !complete || !value.trim() || /\n|\s$/.test(value) || (!alone && !command)) return;
    const mine = turn.current;
    timer.current = window.setTimeout(async () => {
      const found = await complete(value.trimStart(), undefined, sessionId).catch(() => []);
      if (mine !== turn.current) return;
      const names = alone ? getCommandCompletions(value.trim(), 8) : [];
      const all = withCompletions(value, earlier, [...names, ...found], alone ? "program" : "shell");
      setState((was) => (was.open ? was : { items: all, open: null }));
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
    move,
    find,
    clear,
    close: () => setState((was) => ({ ...was, open: null })),
  };
}
