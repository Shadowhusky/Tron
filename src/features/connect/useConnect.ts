import { useEffect, useRef, useState } from "react";
import { machineKey } from "../../utils/machines";
import { sayError } from "../../utils/sayError";
import { attempt, type Attempt, type Goal, type Ways } from "./attempt";
import { change, defaultName, problemWith, toProfile, tronOrigin, type Draft, type Need } from "./draft";
import { explain, type Failure } from "./explain";
import { forgetKey, readSsh, removeSsh, removeTron, saveSsh, saveTron } from "./profiles";

/** The one machine in the list that something is happening to. */
export interface Active {
  key: string;
  draft: Draft;
  /** Its form is shown. */
  open: boolean;
  /** So are the fields that rarely matter. */
  more: boolean;
  attempt: Attempt | null;
}

const UNDER_MORE: (Need | undefined)[] = ["host", "port"];

/** Its form is shown, and says what to do in it. */
const refused = (form: Omit<Active, "attempt">, { changes, ...failure }: Failure): Active => ({
  ...form,
  draft: { ...form.draft, ...changes },
  open: true,
  more: form.more || UNDER_MORE.includes(failure.need),
  attempt: { step: "failed", ...failure },
});

/** The key the machine's sessions and colour go by. */
export const keyOf = (draft: Draft) =>
  machineKey(draft.via === "tron" ? { remoteUrl: tronOrigin(draft) ?? draft.url } : { sshProfileId: draft.id });

export type Connect = ReturnType<typeof useConnect>;

export function useConnect(ways: Ways, onConnected: (key: string, draft: Draft) => void) {
  const [active, setActive] = useState<Active | null>(null);
  const running = useRef<AbortController | null>(null);
  const connected = useRef(onConnected);
  useEffect(() => {
    connected.current = onConnected;
  });
  useEffect(() => () => running.current?.abort(), []);

  const busy = active?.attempt?.step === "busy";
  const show = (key: string, draft: Draft, more: boolean, failure?: Failure) => {
    const form = { key, draft, open: true, more };
    setActive(failure ? refused(form, failure) : { ...form, attempt: null });
  };
  const report = (next: Attempt) => setActive((now) => now && { ...now, attempt: next });
  const fail = (failure: Failure) => setActive((now) => now && refused(now, failure));

  const run = async (next: Omit<Active, "attempt">, goal: Goal, pin?: string) => {
    running.current?.abort();
    const controller = (running.current = new AbortController());
    const { signal } = controller;
    const problem = problemWith(next.draft);
    setActive({ ...next, attempt: null });
    if (problem) return fail(problem);
    const say = (text: string) => signal.aborted || report({ step: "busy", goal, text, pin });
    try {
      const result = await attempt({ draft: next.draft, goal, ways, signal, say });
      if (result) {
        if (!signal.aborted) report(result);
        return;
      }
      setActive(null);
      connected.current(next.key, next.draft);
    } catch (e) {
      if (!signal.aborted) fail(explain(e, next.draft));
    }
  };

  const stop = () => {
    running.current?.abort();
    setActive(null);
  };

  return {
    active,
    busy,
    /** Shows a machine's form. Safe while rendering. */
    show,
    open: (...form: Parameters<typeof show>) => {
      running.current?.abort();
      show(...form);
    },
    start: (key: string, draft: Draft) => void run({ key, draft, open: false, more: false }, "connect"),
    submit: (goal: Goal) => active && !busy && void run(active, goal),
    edit: (changes: Partial<Draft>) =>
      !busy && setActive((now) => now && { ...now, open: true, draft: change(now.draft, changes), attempt: null }),
    toggleMore: () => setActive((now) => now && { ...now, more: !now.more }),
    /** Back to the form, or to the closed row when that is where it began. */
    cancel: () => {
      running.current?.abort();
      setActive((now) => (now?.open ? { ...now, attempt: null } : null));
    },
    stop,
    trust: () => {
      if (active?.attempt?.step !== "key" || active.attempt.was) return;
      const { pin, goal } = active.attempt;
      void run({ ...active, draft: { ...active.draft, fingerprint: pin } }, goal, pin);
    },
    /** Only drops the old key. The new one still has to be compared. */
    forget: async () => {
      if (active?.attempt?.step !== "key") return;
      const { pin, goal } = active.attempt;
      const draft = { ...active.draft, fingerprint: undefined };
      try {
        await forgetKey({ host: draft.host.trim(), port: Number(draft.port) });
        setActive({ ...active, draft, attempt: { step: "key", goal, pin } });
      } catch (e) {
        fail({ text: sayError(e) });
      }
    },
    save: async (): Promise<Draft | null> => {
      if (!active || busy) return null;
      const { draft } = active;
      const problem = problemWith(draft);
      if (problem) {
        fail(problem);
        return null;
      }
      try {
        const url = tronOrigin(draft)!;
        if (draft.via === "tron") await saveTron({ id: draft.id, name: draft.name.trim() || defaultName(draft), url });
        else await saveSsh(toProfile(draft, await readSsh()));
        setActive(null);
        return draft;
      } catch (e) {
        fail({ text: sayError(e) });
        return null;
      }
    },
    remove: async (): Promise<boolean> => {
      if (!active) return false;
      try {
        await (active.draft.via === "tron" ? removeTron : removeSsh)(active.draft.id);
        setActive(null);
        return true;
      } catch (e) {
        fail({ text: sayError(e) });
        return false;
      }
    },
  };
}
