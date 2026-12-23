/** A piece of output. `at` counts everything the shell has printed up to its end, see shared/sessionOutput.cjs. */
export interface Output {
  data: string;
  at?: number;
}

/**
 * Takes in the output of a terminal in its order. After a connection was gone for long, its server sends only the last
 * part of all output. What a terminal has missed is asked for then, and drawn before anything that came later.
 */
export function createIntake(take: (data: string, at?: number) => void, ask: (at: number | null) => Promise<{ data: string; at: number } | null>, onHole: () => void) {
  let upTo: number | null = null;
  let held: Output[] | null = null;
  const pass = ({ data, at }: Output) => {
    if (at !== undefined) upTo = at;
    if (data) take(data, at);
  };
  return {
    take: (output: Output) => void (held ? held.push(output) : pass(output)),
    /** All that was printed until now is here. Call it once the history is drawn. */
    async begin() {
      const now = await ask(null).catch(() => null);
      upTo ??= now?.at ?? null;
    },
    async fill() {
      if (held) return;
      held = [];
      const missed = upTo === null ? null : await ask(upTo).catch(() => null);
      const came = held;
      held = null;
      if (missed) pass(missed);
      else onHole();
      for (const output of came) if (!missed || (output.at ?? Infinity) > missed.at) pass(output);
    },
  };
}
