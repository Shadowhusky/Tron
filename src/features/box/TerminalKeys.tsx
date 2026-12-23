import { useEffect } from "react";
import { ArrowDown, ArrowLeft, ArrowLeftToLine, ArrowRight, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { pressKeys } from "../../services/keys";
import { applyCtrl, holdCtrl, useCtrlHeld } from "../terminal/ctrlKey";
import { ReturnSign } from "./Key";

interface TerminalKey {
  name: string;
  sends: string;
  sign?: ReactNode;
}

const ESCAPE: TerminalKey = { name: "esc", sends: "\x1b" };
const TAB: TerminalKey = { name: "tab", sends: "\t" };
const BACK_TAB: TerminalKey = { name: "Shift Tab", sends: "\x1b[Z", sign: <ArrowLeftToLine aria-hidden /> };
const ARROWS: TerminalKey[] = [
  { name: "Left", sends: "\x1b[D", sign: <ArrowLeft aria-hidden /> },
  { name: "Up", sends: "\x1b[A", sign: <ArrowUp aria-hidden /> },
  { name: "Down", sends: "\x1b[B", sign: <ArrowDown aria-hidden /> },
  { name: "Right", sends: "\x1b[C", sign: <ArrowRight aria-hidden /> },
];
const letters = (names: string): TerminalKey[] => [...names].map((name) => ({ name, sends: name.toLowerCase() }));
const FOR_SHELLS = letters("CDRZ");
/** Claude Code and Codex name these on the screen: everything that was printed, the tasks, and go on in the background. */
const FOR_AGENTS = letters("COTB");
const RETURN: TerminalKey = { name: "Return", sends: "\r", sign: <ReturnSign /> };

/** The keys a phone keyboard does not have, for programs in the terminal. */
export function TerminalKeys({ sessionId, forAgent }: { sessionId: string; forAgent: boolean }) {
  const ctrl = useCtrlHeld(sessionId);
  useEffect(() => () => holdCtrl(null), []);

  const key = ({ name, sends, sign }: TerminalKey) => (
    <button
      key={name}
      type="button"
      aria-label={name}
      onPointerDown={(e) => {
        e.preventDefault();
        pressKeys(sessionId, applyCtrl(sessionId, sends));
      }}
    >
      {sign ?? name}
    </button>
  );

  return (
    <div className="terminal-keys" role="toolbar" aria-label="Terminal keys" data-testid="terminal-keys">
      {key(ESCAPE)}
      {key(ctrl ? BACK_TAB : TAB)}
      <button
        type="button"
        aria-pressed={ctrl}
        onPointerDown={(e) => {
          e.preventDefault();
          holdCtrl(ctrl ? null : sessionId);
        }}
      >
        ctrl
      </button>
      {(!ctrl ? ARROWS : forAgent ? FOR_AGENTS : FOR_SHELLS).map(key)}
      {key(RETURN)}
    </div>
  );
}
