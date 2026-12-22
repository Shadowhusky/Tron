import { useEffect, useEffectEvent, useState } from "react";
import { eventToCombo, formatHotkey, keyNames, pauseHotkeys } from "../../../hooks/useHotkey";
import { unusable, type Shortcut } from "../shortcuts";

const MODIFIERS = ["meta", "ctrl", "shift", "alt"] as const;
const held = (e: KeyboardEvent) => MODIFIERS.filter((m) => e[`${m}Key`]).join("+");

export function Keys({ combo }: { combo: string }) {
  return keyNames(combo).map((name, i) => <kbd key={i}>{name}</kbd>);
}

interface RecorderProps {
  /** The keys it has now, and the ones it came with. */
  combo: string;
  original: string;
  clashOf: (combo: string) => Shortcut | undefined;
  /** With `swap`, the other action gets the keys this one had. */
  onChoose: (combo: string, swap?: Shortcut) => void;
  onCancel: () => void;
}

/** Listens for the new keys of one action. Nothing else in the app reacts to them meanwhile. */
export function Recorder({ combo, original, clashOf, onChoose, onCancel }: RecorderProps) {
  const [pressed, setPressed] = useState("");
  const [refused, setRefused] = useState("");
  const [clash, setClash] = useState<Shortcut>();

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const bare = !e.metaKey && !e.ctrlKey && !e.altKey;
    // The way out, and the way to the buttons.
    if (bare && (e.key === "Escape" || e.key === "Tab")) return;
    if (bare && (e.key === "Enter" || e.key === " ") && e.target instanceof HTMLButtonElement) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat) return;

    const next = eventToCombo(e);
    setPressed(next ?? held(e));
    if (!next) {
      setRefused("");
      return setClash(undefined);
    }
    const problem = unusable(next);
    const other = problem ? undefined : clashOf(next);
    setRefused(problem);
    setClash(other);
    if (problem || other) return;
    if (next === combo) onCancel();
    else onChoose(next);
  });
  const onKeyUp = useEffectEvent((e: KeyboardEvent) => {
    if (!refused && !clash) setPressed(held(e));
  });

  const goBack = () => {
    const other = clashOf(original);
    if (!other) return onChoose(original);
    setPressed(original);
    setClash(other);
  };

  useEffect(() => {
    const resume = pauseHotkeys();
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      resume();
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, []);

  return (
    <div className="recorder">
      <p className="keys">{pressed ? <Keys combo={pressed} /> : <span>Press the new keys</span>}</p>
      <p className="recorder-note" role="status" data-failed={!!(refused || clash) || undefined}>
        {refused || (clash ? `Already used by “${clash.label}”.` : combo ? `Esc keeps ${formatHotkey(combo)}.` : "Esc leaves it without keys.")}
      </p>
      <div className="recorder-end">
        {clash ? (
          <button type="button" className="button" data-testid="swap-keys" onClick={() => onChoose(pressed, clash)}>
            Swap keys
          </button>
        ) : (
          combo !== original && (
            <button type="button" className="button" data-kind="ghost" onClick={goBack}>
              {original ? `Back to ${formatHotkey(original)}` : "No keys"}
            </button>
          )
        )}
        <button type="button" className="button" data-kind="ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
