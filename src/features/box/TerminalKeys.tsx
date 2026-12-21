import { useEffect } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import type { ReactNode } from "react";
import { IPC } from "../../constants/ipc";
import { applyCtrl, holdCtrl, useCtrlHeld } from "../terminal/ctrlKey";
import { ReturnSign } from "./Key";

interface TerminalKey {
  name: string;
  sends: string;
  sign?: ReactNode;
}

const FIRST: TerminalKey[] = [
  { name: "esc", sends: "\x1b" },
  { name: "tab", sends: "\t" },
];
const ARROWS: TerminalKey[] = [
  { name: "Left", sends: "\x1b[D", sign: <ArrowLeft aria-hidden /> },
  { name: "Up", sends: "\x1b[A", sign: <ArrowUp aria-hidden /> },
  { name: "Down", sends: "\x1b[B", sign: <ArrowDown aria-hidden /> },
  { name: "Right", sends: "\x1b[C", sign: <ArrowRight aria-hidden /> },
];
const WITH_CTRL: TerminalKey[] = ["C", "D", "R", "Z"].map((name) => ({ name, sends: name.toLowerCase() }));
const RETURN: TerminalKey = { name: "Return", sends: "\r", sign: <ReturnSign /> };

/** The keys a phone keyboard does not have, for programs in the terminal. */
export function TerminalKeys({ sessionId }: { sessionId: string }) {
  const ctrl = useCtrlHeld(sessionId);
  useEffect(() => () => holdCtrl(null), []);

  const key = ({ name, sends, sign }: TerminalKey) => (
    <button
      key={name}
      type="button"
      aria-label={name}
      onPointerDown={(e) => {
        e.preventDefault();
        window.electron?.ipcRenderer.send(IPC.TERMINAL_WRITE, { id: sessionId, data: applyCtrl(sessionId, sends) });
      }}
    >
      {sign ?? name}
    </button>
  );

  return (
    <div className="terminal-keys" role="toolbar" aria-label="Terminal keys" data-testid="terminal-keys">
      {FIRST.map(key)}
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
      {(ctrl ? WITH_CTRL : ARROWS).map(key)}
      {key(RETURN)}
    </div>
  );
}
