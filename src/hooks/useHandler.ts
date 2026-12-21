import { useCallback, useLayoutEffect, useRef } from "react";

/** A callback that keeps its identity and always runs the newest version. */
export function useHandler<A extends unknown[], R>(run: (...args: A) => R) {
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  return useCallback((...args: A) => latest.current(...args), []);
}
