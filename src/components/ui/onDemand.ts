import { createElement, lazy, useSyncExternalStore, type ComponentType } from "react";
import { isOutdated, renew } from "../../services/program";
import { whenIdle } from "../../utils/whenIdle";
import { NotThere, type NotThereProps } from "./NotThere";

type Module<P> = { default: ComponentType<P> };

const waiting: (() => Promise<unknown>)[] = [];

/** On a train a part may not arrive at once. */
const AGAIN_MS = [300, 1_000, 3_000];
async function patiently<T>(load: () => Promise<T>): Promise<T> {
  for (const wait of AGAIN_MS) {
    try {
      return await load();
    } catch {
      // After an update of Tron the parts of the old page are gone for good.
      if (isOutdated()) renew();
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
  return load();
}

/**
 * A part of the page that is loaded the first time it is shown, or before that while the page has nothing to do, unless
 * it `isLarge`. Once it is here it shows without a gap. What somebody types into right after calling it, like the
 * palette, belongs to the page itself: until it is there, the first letters would go elsewhere.
 */
export function onDemand<P extends object>(load: () => Promise<Module<P>>, isLarge = false) {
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
  if (!isLarge) waiting.push(fetch);

  const watchers = new Set<() => void>();
  const watch = (then: () => void) => {
    watchers.add(then);
    return () => void watchers.delete(then);
  };
  // React remembers for good what has come of a part, so another try is another part.
  const again = () => {
    part = create();
    watchers.forEach((then) => then());
  };
  const missing: Module<P> = { default: (props) => createElement(NotThere, { ...(props as Partial<NotThereProps>), onGone: again }) };
  // React takes a thenable that answers at once without waiting for the next turn.
  const ready = (module: Module<P>) => ({ then: (take: (module: Module<P>) => void) => take(module) }) as unknown as Promise<Module<P>>;
  const create = () => lazy(() => (loaded ? ready(loaded) : fetch().catch(() => missing)));
  let part = create();
  return function OnDemand(props: P) {
    return createElement(useSyncExternalStore(watch, () => part) as ComponentType<P>, props);
  };
}

/** Loads the parts that wait, one after the other, whenever the page is idle. */
export function loadWhenIdle() {
  const next = () => {
    const fetch = waiting.shift();
    if (fetch) whenIdle(() => void fetch().catch(() => {}).then(next));
  };
  next();
}
