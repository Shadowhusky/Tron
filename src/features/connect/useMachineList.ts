import { useCallback, useEffect, useMemo, useReducer } from "react";
import { IPC } from "../../constants/ipc";
import { isGatewayMode, isSshOnly } from "../../services/mode";
import { cleanConnectError } from "../../utils/reconnect";
import { listMachines, type Found, type Listed, type Source, type Sources } from "./machineList";
import { readSsh, readTron } from "./profiles";

const ORDER: Source[] = ["tailscale", "openssh", "saved"];
/** Sources that answer later than this are added at the end, so nothing on screen moves. */
const SETTLE_MS = 600;

type Rows = Partial<Sources>;

interface State {
  rows: Rows;
  problems: Partial<Record<Source, string>>;
  /** Empty until the list is first drawn. */
  shown: Source[];
  known: Source[];
  /** The saved machines were read again since the page opened. */
  fresh: boolean;
}

type Action = { source: Source; rows: Rows } | { source: Source; problem: string } | "settle";

let cached: Rows = {};

const nothing: State = { rows: {}, problems: {}, shown: [], known: [], fresh: false };
const start = (): State => (cached.ssh ? { ...nothing, rows: cached, shown: ORDER, known: ORDER } : nothing);

function reduce(state: State, action: Action): State {
  if (action === "settle") return state.shown.length ? state : { ...state, shown: ORDER.filter((s) => state.known.includes(s)) };
  const { source } = action;
  const next = { ...state, problems: { ...state.problems }, known: [...new Set([...state.known, source])], fresh: state.fresh || source === "saved" };
  delete next.problems[source];
  if ("problem" in action) next.problems[source] = action.problem;
  else next.rows = cached = { ...state.rows, ...action.rows };
  if (state.shown.length) next.shown = [...new Set([...state.shown, source])];
  else if (next.known.length === ORDER.length) next.shown = ORDER;
  return next;
}

async function discover(source: "tailscale" | "openssh", refresh: boolean): Promise<Found[]> {
  if (isSshOnly() || isGatewayMode()) return [];
  const found = await window.electron.ipcRenderer.invoke(IPC.CONNECTIONS_DISCOVER, { source, refresh });
  return Array.isArray(found) ? found : [];
}

export interface MachineGroupOf {
  source: Source;
  machines: Listed[];
}

/** Every machine Tron knows about, grouped by where it was found. */
export function useMachineList() {
  const [state, dispatch] = useReducer(reduce, undefined, start);

  const load = useCallback(async (source: Source, refresh = false) => {
    try {
      if (source === "saved") {
        const [ssh, tron] = await Promise.all([readSsh(), readTron()]);
        dispatch({ source, rows: { ssh, tron } });
      } else dispatch({ source, rows: { [source]: await discover(source, refresh) } });
    } catch (e) {
      const problem = source === "saved" ? "Could not read your saved machines." : cleanConnectError((e as Error).message);
      dispatch({ source, problem });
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

  const { rows, shown, known, problems, fresh } = state;
  const groups = useMemo<MachineGroupOf[]>(() => {
    const found = listMachines({ tailscale: [], openssh: [], ssh: [], tron: [], ...rows });
    return shown.map((source) => ({ source, machines: found[source] })).filter((g) => g.machines.length);
  }, [rows, shown]);

  return {
    groups,
    profiles: rows.ssh ?? [],
    /** Drawn at least once: before that there is nothing to say about what is missing. */
    ready: shown.length > 0,
    fresh,
    looking: shown.length > 0 && known.length < ORDER.length,
    problems,
    lookAgain: (source: Source) => load(source, true),
  };
}
