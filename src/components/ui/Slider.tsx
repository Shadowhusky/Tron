import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from "react";

export interface SliderProps {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  /** What a position means, in words. Read out and shown beside the slider. */
  format: (value: number) => string;
  testId?: string;
  describedBy?: string;
  /** Called when the thumb is let go, or after a key press. */
  onCommit: (value: number) => void;
}

export function Slider({ label, min, max, step = 1, value, format, testId, describedBy, onCommit }: SliderProps) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const shown = draft ?? value;

  // React reports every step of a drag as a change. The browser's own event fires once, at the end.
  const commit = useEffectEvent(() => {
    const next = Number(input.current!.value);
    setDraft(null);
    if (next !== value) onCommit(next);
  });
  useEffect(() => {
    const el = input.current!;
    el.addEventListener("change", commit);
    return () => el.removeEventListener("change", commit);
  }, []);

  return (
    <div className="slider">
      <input
        ref={input}
        type="range"
        aria-label={label}
        aria-valuetext={format(shown)}
        aria-describedby={describedBy}
        data-testid={testId}
        min={min}
        max={max}
        step={step}
        value={shown}
        style={{ "--at": (shown - min) / (max - min) } as CSSProperties}
        onChange={(e) => setDraft(Number(e.target.value))}
      />
      <output>{format(shown)}</output>
    </div>
  );
}
