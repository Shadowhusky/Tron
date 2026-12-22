import { useCallback, useEffect, useMemo, useReducer } from "react";
import { IPC } from "../../constants/ipc";
import { isGatewayMode, isSshOnly } from "../../services/mode";
import { listMachines, type Found, type Listed, type Source, type Sources } from "./machineList";
import { readSsh, readTron } from "./profiles";
import type { Trouble } from "./troubles";

const ORDER: Source[] = ["tailscale", "openssh", "saved"];
/** Sources that answer later than this are added at the end, so nothing on screen moves. */
const SETTLE_MS = 600;

type Rows = Partial<Sources>;

/** Why there is nothing, and the program to open about it. */
export interface Why {
  trouble: Trouble;
  app?: string;
}

interface State {
  rows: Rows;
  whys: Partial<Record<Source, Why>>;
  /** Empty until the list is first drawn. */
  shown: Source[];
  known: Source[];
  /** The saved machines were read again since the page opened. */
  fresh: boolean;
}

type Action = { source: Source; rows?: Rows; why?: Why } | "settle";

const nothing: State = { rows: {}, whys: {}, shown: [], known: [], fresh: false };

/** What the page knew when it was last open. It shows that until it knows better. */
let last: Pick<State, "rows" | "whys"> = nothing;

const start = (): State => (last.rows.ssh ? { ...nothing, ...last, shown: ORDER, known: ORDER } : nothing);

function reduce(state: State, action: Action): State {
  if (action === "settle") return state.shown.length ? state : { ...state, shown: ORDER.filter((s) => state.known.includes(s)) };
  const { source, rows, why } = action;
  const next = { ...state, whys: { ...state.whys, [source]: why }, known: [...new Set([...state.known, source])], fresh: state.fresh || source === "saved" };
  if (rows) next.rows = { ...state.rows, ...rows };
  last = { rows: next.rows, whys: next.whys };
  if (state.shown.length) next.shown = [...new Set([...state.shown, source])];
  else if (next.known.length === ORDER.length) next.shown = ORDER;
  return next;
}

async function discover(source: "tailscale" | "openssh", refresh: boolean): Promise<{ machines: Found[]; trouble?: Trouble; app?: string }> {
  if (isSshOnly() || isGatewayMode()) return { machines: [] };
  return window.electron.ipcRenderer.invoke(IPC.CONNECTIONS_DISCOVER, { source, refresh });
}

export interface MachineGroupOf {
  source: Source;
  machines: Listed[];
  why?: Why;
}

/** Every machine Tron knows about, grouped by where it was found. */
export function useMachineList() {
  const [state, dispatch] = useReducer(reduce, undefined, start);

  const load = useCallback(async (source: Source, refresh = false) => {
    try {
      if (source === "saved") {
        const [ssh, tron] = await Promise.all([readSsh(), readTron()]);
        dispatch({ source, rows: { ssh, tron } });
      } else {
        const { machines, trouble, app } = await discover(source, refresh);
        dispatch({ source, rows: { [source]: machines }, why: trouble && { trouble, app } });
      }
    } catch {
      // What was there a moment ago stays.
      dispatch({ source, why: { trouble: source === "tailscale" ? "silent" : "unreadable" } });
    }
  }, []);

  useEffect(() => {
    const all = () => ORDER.forEach((source) => void load(source));
    const saved = () => void load("saved");
    const timer = setTimeout(() => dispatch("settle"), SETTLE_MS);
    all();
    window.addEventListener("focus", all);
    window.addEventListener("tron:ssh-profiles-changed", saved);
    window.addEventListener("tron:remote-profiles-changed", saved);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", all);
      window.removeEventListener("tron:ssh-profiles-changed", saved);
      window.removeEventListener("tron:remote-profiles-changed", saved);
    };
  }, [load]);

  const { rows, shown, known, whys, fresh } = state;
  const groups = useMemo<MachineGroupOf[]>(() => {
    const found = listMachines({ tailscale: [], openssh: [], ssh: [], tron: [], ...rows });
    return shown.map((source) => ({ source, machines: found[source], why: whys[source] }));
  }, [rows, shown, whys]);

  return {
    groups,
    profiles: rows.ssh ?? [],
    /** Drawn at least once: before that there is nothing to say about what is missing. */
    ready: shown.length > 0,
    fresh,
    looking: shown.length > 0 && known.length < ORDER.length,
    lookAgain: (source: Source) => load(source, true),
  };
}
