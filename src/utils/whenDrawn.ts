const PATIENCE_MS = 1_000;

/** Does something with an element that is only about to be drawn. On a busy computer that takes more than a frame. */
export function whenDrawn<T extends Element>(find: () => T | null | undefined, act: (element: T) => void) {
  const until = performance.now() + PATIENCE_MS;
  const look = () => {
    const element = find();
    if (element) act(element);
    else if (performance.now() < until) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
}
