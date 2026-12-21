import { lazy, Suspense, useState, type ComponentType, type ReactNode } from "react";

type Module<P> = { default: ComponentType<P> };

const waiting: (() => Promise<unknown>)[] = [];

/**
 * A part of the page that is loaded the first time it is shown, or before that while the page has nothing to do.
 * Once it is here it shows without a gap.
 */
export function onDemand<P extends object>(load: () => Promise<Module<P>>) {
  let loaded: Module<P> | undefined;
  let loading: Promise<Module<P>> | undefined;
  const fetch = () =>
    (loading ??= load().then(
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

const idle = (then: () => void) =>
  "requestIdleCallback" in window ? requestIdleCallback(then, { timeout: 4000 }) : setTimeout(then, 300);

/** Loads the parts that wait, one after the other, whenever the page is idle. */
export function loadWhenIdle() {
  const next = () => {
    const fetch = waiting.shift();
    if (fetch) idle(() => void fetch().catch(() => {}).then(next));
  };
  next();
}

/** Shows what it holds from the first time `when` is true, and keeps it so that it can close with its animation. */
export function Once({ when, children }: { when: boolean; children: ReactNode }) {
  const [seen, setSeen] = useState(when);
  if (when && !seen) setSeen(true);
  return seen ? <Suspense fallback={null}>{children}</Suspense> : null;
}
