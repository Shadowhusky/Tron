import { useEffect, useState } from "react";

/** True once something has been busy long enough to be worth mentioning. */
export function useSlow(busy: boolean, ms = 300) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), ms);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [busy, ms]);
  return busy && slow;
}
