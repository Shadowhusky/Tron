import { useId, type ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { Slider, type SliderProps } from "./Slider";

interface SliderRowProps extends SliderProps {
  note?: ReactNode;
  /** Set when the value is somebody's choice and can be given back. */
  onReset?: () => void;
  resetLabel: string;
}

/** A setting on a scale. The button that takes it back always has its place. */
export function SliderRow({ note, onReset, resetLabel, ...slider }: SliderRowProps) {
  const id = useId();
  return (
    <div className="setting setting-scale">
      <span className="setting-text">
        <b>{slider.label}</b>
        {note && <small id={id}>{note}</small>}
      </span>
      <div className="setting-slider">
        <button type="button" className="icon-button" data-hidden={!onReset || undefined} aria-label={resetLabel} title={resetLabel} onClick={onReset}>
          <RotateCcw aria-hidden />
        </button>
        <Slider {...slider} describedBy={note ? id : undefined} />
      </div>
    </div>
  );
}
