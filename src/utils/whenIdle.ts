/** Runs it in the next quiet moment, or soon in Safari, which does not tell. Gives back how to call it off. */
export function whenIdle(then: () => void) {
  if (!("requestIdleCallback" in window)) {
    const timer = setTimeout(then, 60);
    return () => clearTimeout(timer);
  }
  const wait = requestIdleCallback(then, { timeout: 4000 });
  return () => cancelIdleCallback(wait);
}
