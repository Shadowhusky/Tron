import { lazy, type ComponentType } from "react";
import { whenIdle } from "./whenIdle";

type Module<P> = { default: ComponentType<P> };

const waiting: (() => Promise<unknown>)[] = [];

/** On a train a part may not arrive at once. React would remember for good that it has failed. */
const AGAIN_MS = [300, 1_000, 3_000];
async function patiently<T>(load: () => Promise<T>): Promise<T> {
  for (const wait of AGAIN_MS) {
    try {
      return await load();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return load();
}

/**
 * A part of the page that is loaded the first time it is shown, or before that while the page has nothing to do.
 * Once it is here it shows without a gap. What somebody types into right after calling it, like the palette, belongs
 * to the page itself: until it is there, the first letters would go elsewhere.
 */
export function onDemand<P extends object>(load: () => Promise<Module<P>>) {
  let loaded: Module<P> | undefined;
  let loading: Promise<Module<P>> | undefined;
  const fetch = () =>
    (loading ??= patiently(load).then(
      (module) => (loaded = module),
      (error) => {
        loading = undefined;
        throw error;
      },
    ));
  waiting.push(fetch);
  // React takes a thenable that answers at once without waiting for the next turn.
  const ready = (module: Module<P>) => ({ then: (take: (module: Module<P>) => void) => take(module) }) as unknown as Promise<Module<P>>;
  return lazy(() => (loaded ? ready(loaded) : fetch()));
}

/** Loads the parts that wait, one after the other, whenever the page is idle. */
export function loadWhenIdle() {
  const next = () => {
    const fetch = waiting.shift();
    if (fetch) whenIdle(() => void fetch().catch(() => {}).then(next));
  };
  next();
}
