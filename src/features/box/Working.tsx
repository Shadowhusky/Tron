import { useEffect, useState } from "react";
import { keepFocus } from "./Key";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** The agent is busy, and for how long. */
export function Working({ onShow }: { onShow: () => void }) {
  const [started] = useState(Date.now);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - started) / 1000)), 500);
    return () => clearInterval(timer);
  }, [started]);
  return (
    <button type="button" className="box-working" data-testid="box-working" title="Show what it is doing" onPointerDown={keepFocus} onClick={onShow}>
      <i className="spinner" />
      <time>{clock(seconds)}</time>
    </button>
  );
}
