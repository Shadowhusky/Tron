/**
 * A piece of output. `at` counts everything the shell has printed up to its end, and `cols` and `rows` are the size that
 * it was printed for, see shared/sessionOutput.cjs. A shell that only this page shows does not say it.
 */
export interface Output {
  data: string;
  at?: number;
  cols?: number;
  rows?: number;
}

/**
 * Takes in the output of a terminal in its order. It holds back what comes until the terminal is drawn. After a
 * connection was gone for long, its server sends only the last part of all output: then the rest is asked for, and
 * drawn before anything that came later. `onHole` draws the whole terminal anew and says up to where that goes. It gets
 * whether something is missing for sure.
 */
export function createIntake(
  take: (output: Output) => void,
  ask: (at: number) => Promise<(Output & { at: number }) | null>,
  onHole: (isSure: boolean) => Promise<number | null>,
) {
  let upTo: number | null = null;
  let held: Output[] | null = [];
  const pass = (output: Output) => {
    if (output.at !== undefined) upTo = output.at;
    if (output.data) take(output);
  };
  /** Everything up to `at` is drawn. */
  const goOn = (at: number | null) => {
    const came = held ?? [];
    held = null;
    if (at !== null) upTo = at;
    for (const output of came) if (at === null || (output.at ?? Infinity) > at) pass(output);
  };
  return {
    take: (output: Output) => void (held ? held.push(output) : pass(output)),
    goOn,
    /** An older Tron does not say how far its history goes. What came meanwhile can be at the end of it already. */
    goOnBehind(history: string) {
      const came = (held ?? []).map(({ data }) => data).join("");
      const at = held?.at(-1)?.at;
      held = null;
      pass({ data: history.endsWith(came) ? "" : came, at });
    },
    /** `anew`: what was drawn until now does not count any more. */
    async fill(anew = false) {
      if (held) return;
      held = [];
      const missed = upTo === null || anew ? null : await ask(upTo).catch(() => null);
      if (missed) pass(missed);
      goOn(missed ? missed.at : await onHole(upTo !== null && !anew));
    },
  };
}
