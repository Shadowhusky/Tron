import { useId } from "react";
import { useTheme } from "../../../contexts/ThemeContext";
import { LOOKS, type Picture } from "../looks";

/** Tron itself, very small, in the real colours of a look. */
function Miniature({ look }: { look: Picture }) {
  return (
    <span className="look-window" data-look={look}>
      <span className="look-side">
        <span><i className="dot" /><i /></span>
        <span data-here><i /></span>
        <span><i /></span>
        <span><i /></span>
      </span>
      <span className="look-sheet">
        <i />
        <i />
        <i />
        <span className="look-box"><i /><b /></span>
      </span>
    </span>
  );
}

export function Looks() {
  const { theme, setTheme } = useTheme();
  const name = useId();
  return (
    <div className="looks" role="radiogroup" aria-label="How Tron looks">
      {LOOKS.map(({ theme: value, label, pictures }) => (
        <label key={value} className="look" data-testid={`theme-${value}`}>
          <span className="look-picture">
            <input type="radio" name={name} checked={theme === value} onChange={() => setTheme(value)} />
            {pictures.map((look) => <Miniature key={look} look={look} />)}
          </span>
          <span className="look-name">{label}</span>
        </label>
      ))}
    </div>
  );
}
