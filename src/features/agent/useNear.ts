import { useEffect, type RefObject } from "react";
import { useHandler } from "../../hooks/useHandler";

/** So far before it comes in sight the next piece is asked for already. */
const AHEAD = { above: "1200px 0px 0px", below: "0px 0px 1200px" };

/** Brings the next piece of a conversation each time this edge of it is nearly in sight, for as long as there is one. */
export function useNear(edge: RefObject<HTMLElement | null>, side: keyof typeof AHEAD, isOn: boolean, onNear?: () => Promise<void>) {
  const near = useHandler(() => onNear?.());
  useEffect(() => {
    if (!isOn) return;
    let isAsking = false;
    let isNear = false;
    const ask = async () => {
      if (isAsking || !isNear) return;
      isAsking = true;
      await near();
      isAsking = false;
      // What came may have been short, and then this is still near.
      requestAnimationFrame(() => requestAnimationFrame(ask));
    };
    const watch = new IntersectionObserver((entries) => {
      isNear = entries.at(-1)!.isIntersecting;
      void ask();
    }, { root: edge.current!.closest(".thread-scroll"), rootMargin: AHEAD[side] });
    watch.observe(edge.current!);
    return () => watch.disconnect();
  }, [edge, side, isOn, near]);
}
