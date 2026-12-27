import { memo } from "react";
import { ChevronDown, Repeat, Square } from "lucide-react";
import { Menu, MenuItem, MenuRule } from "../../components/ui/Menu";
import { useConfig } from "../../contexts/ConfigContext";
import { formatHotkey } from "../../hooks/useHotkey";
import type { Act, KeyState } from "./keyState";

export const ReturnSign = () => (
  <svg className="return-sign" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M13 3v4.5a2 2 0 0 1-2 2H3m3-3-3 3 3 3" />
  </svg>
);

/** Pressing a button must not take the caret out of the text, or a phone would close its keyboard. */
export const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault();

const CHOICES: { act: Act | null; label: string }[] = [
  { act: null, label: "Decide for me" },
  { act: "run", label: "Run as a command" },
  { act: "agent", label: "Ask the agent" },
  { act: "ask", label: "Answer only, change nothing" },
  { act: "plan", label: "Make a plan first" },
  { act: "suggest", label: "Suggest a command" },
  { act: "two", label: "Let two agents try it" },
];

interface KeyProps {
  state: KeyState;
  choice: Act | null;
  /** The program that gets a line instead of the shell. */
  to: string | null;
  /** Two agents can try something here. */
  two: boolean;
  filled: boolean;
  working: boolean;
  onPress: () => void;
  onChoose: (act: Act | null) => void;
  onSteer: () => void;
  onStop: () => void;
  onAway: () => void;
  onKeepFixing?: () => void;
}

/** Says what happens next and does it. The small key beside it changes what that is. */
export const Key = memo(function Key({ state, choice, to, two, filled, working, onPress, onChoose, onSteer, onStop, onAway, onKeepFixing }: KeyProps) {
  const { hotkeys } = useConfig();
  const hints: Partial<Record<Act, string>> = {
    run: formatHotkey(hotkeys.forceCommand),
    agent: formatHotkey(hotkeys.forceAgent),
  };
  const stop = state.does === "stop";
  const label = stop ? "Stop" : state.word || "Send";

  return (
    <span className="key" data-tutorial="key" data-strong={state.strong || undefined} data-quiet={state.does === "focus" || undefined}>
      <button
        type="button"
        className="key-main"
        data-testid="key"
        aria-label={label}
        title={stop ? `Stop (${formatHotkey(hotkeys.stopAgent)})` : undefined}
        onPointerDown={keepFocus}
        onClick={onPress}
      >
        {state.word && <span key={state.word}>{state.word}</span>}
        {stop ? <Square className="stop-sign" aria-hidden /> : <ReturnSign />}
      </button>
      {!state.plain && <Menu
        label="What the key does"
        side="top"
        align="end"
        trigger={
          <button type="button" className="key-more" data-testid="key-menu" aria-label="Change what the key does" title="Change what the key does" onPointerDown={keepFocus}>
            <ChevronDown aria-hidden />
          </button>
        }
      >
        {onKeepFixing && (
          <>
            <MenuItem icon={Repeat} testId="key-option-keep" onSelect={onKeepFixing}>Fix and push until they pass</MenuItem>
            <MenuRule />
          </>
        )}
        {working ? (
          <>
            <MenuItem disabled={!filled} hint={formatHotkey("enter")} testId="key-option-queue" onSelect={onPress}>Do it when this is done</MenuItem>
            <MenuItem disabled={!filled} hint={formatHotkey("alt+enter")} testId="key-option-steer" onSelect={onSteer}>Tell the agent now</MenuItem>
            <MenuRule />
            <MenuItem hint={formatHotkey(hotkeys.stopAgent)} testId="key-option-stop" onSelect={onStop}>Stop</MenuItem>
          </>
        ) : (
          CHOICES.filter(({ act }) => two || act !== "two").map(({ act, label }) => (
            <MenuItem key={label} checked={choice === act} hint={act ? hints[act] : undefined} testId={`key-option-${act ?? "auto"}`} onSelect={() => onChoose(act)}>
              {act === "run" && to ? `Send it to ${to}` : label}
            </MenuItem>
          ))
        )}
        {!working && (
          <>
            <MenuRule />
            <MenuItem hint={formatHotkey(hotkeys.togglePanelChrome)} testId="put-box-away" onSelect={onAway}>Put the box away</MenuItem>
          </>
        )}
      </Menu>}
    </span>
  );
});
