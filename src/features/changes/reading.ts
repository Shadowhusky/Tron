import { useRef, useState } from "react";
import type changes from "../../../shared/changes.cjs";
import { ask, ChangesError } from "./ask";
import { useLookAgain } from "./look";
import { gapKey, type GapRow } from "./rows";
import type { Scope } from "./sheet";

interface Read {
  reading: changes.Reading | null;
  why: changes.Why | null;
  busy: boolean;
}

const keyOf = (scope: Scope) => `${scope.against}\0${scope.id ?? ""}`;

/** What the sheet shows, read again whenever the files may have changed while it is on screen. */
export function useReading(sessionId: string, scope: Scope, live: boolean) {
  const [read, setRead] = useState<Read>({ reading: null, why: null, busy: true });
  const [shown, setShown] = useState(() => new Map<string, string[]>());
  /** Files somebody asked to see in full, which a reading of everything leaves out. */
  const whole = useRef({ at: keyOf(scope), names: new Set<string>() });
  const [at, setAt] = useState(keyOf(scope));
  const round = useRef(0);

  if (at !== keyOf(scope)) {
    setAt(keyOf(scope));
    setRead({ reading: null, why: null, busy: true });
    setShown(new Map());
  }
  const wanted = () => {
    if (whole.current.at !== keyOf(scope)) whole.current = { at: keyOf(scope), names: new Set() };
    return whole.current.names;
  };

  const fill = async (reading: changes.Reading) => {
    const files = [...reading.files];
    const names = wanted();
    for (const [i, file] of files.entries()) {
      if (file.hunks || !names.has(file.path)) continue;
      const one = await ask(sessionId, "read", { ...scope, names: [file.path] }).catch(() => null);
      const found = one?.files.find((other) => other.path === file.path);
      if (found) files[i] = found;
    }
    return { ...reading, files };
  };

  const load = async () => {
    const mine = ++round.current;
    try {
      const reading = await fill(await ask(sessionId, "read", { against: scope.against, id: scope.id }));
      if (mine === round.current) setRead({ reading, why: null, busy: false });
    } catch (error) {
      if (mine !== round.current) return;
      // A lost connection keeps what is on screen.
      if (error instanceof ChangesError) setRead({ reading: null, why: error.why, busy: false });
      else setRead((was) => ({ ...was, busy: false, why: was.reading ? null : "failed" }));
    }
  };
  useLookAgain(sessionId, live, load, at);

  return {
    ...read,
    shown,
    /** Shows the lines that did not change between two that did. */
    open: async (gap: GapRow) => {
      const lines = await ask(sessionId, "lines", { path: gap.path, start: gap.start, count: gap.count, ...scope }).catch(() => null);
      if (lines?.length) setShown((was) => new Map(was).set(gapKey(gap.path, gap.start), lines));
    },
    /** Reads one file that was too much to send with the others. */
    whole: async (path: string) => {
      wanted().add(path);
      await load();
    },
  };
}
