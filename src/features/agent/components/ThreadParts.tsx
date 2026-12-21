import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { writeClipboardText } from "../../../utils/clipboard";
import type { StepState } from "../threadModel";
import { formatTime } from "../stepText";

/** The 14 px slot at the start of every row. */
export function Mark({ state }: { state: StepState | "" }) {
  return (
    <span className="step-mark" data-state={state} aria-hidden>
      {state === "running" ? <i className="spinner" /> : state === "done" ? <Check /> : null}
    </span>
  );
}

function useTick(on: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [on]);
  return now;
}

/** Counts from when the step began, or from when it was first shown. */
export function Elapsed({ since }: { since?: number }) {
  const [shown] = useState(() => Date.now());
  const seconds = Math.floor((useTick(true) - (since ?? shown)) / 1000);
  return seconds > 0 ? <>{seconds < 10 ? `${seconds} s` : formatTime(seconds * 1000)}</> : null;
}

export function Countdown({ ms }: { ms: number }) {
  const [until] = useState(() => Date.now() + ms);
  const seconds = Math.ceil((until - useTick(true)) / 1000);
  return seconds > 0 ? <>next in {seconds} s</> : null;
}

function useCopied(text: () => string): [boolean, () => void] {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  return [copied, () => {
    writeClipboardText(text());
    setCopied(true);
  }];
}

export function CopyIcon({ text }: { text: () => string }) {
  const [copied, copy] = useCopied(text);
  return (
    <button type="button" className="icon-button" aria-label={copied ? "Copied" : "Copy"} title="Copy" onClick={copy}>
      {copied ? <Check /> : <Copy />}
    </button>
  );
}

export function CopyText({ text }: { text: () => string }) {
  const [copied, copy] = useCopied(text);
  return (
    <button type="button" className="quiet-button" onClick={copy}>
      <span className="swap" data-on={copied || undefined}>
        <span aria-hidden={copied}>Copy</span>
        <span aria-hidden={!copied}>Copied</span>
      </span>
    </button>
  );
}

/** Code or output on a field of its own. */
export function Field({ tools, children, end }: { tools?: ReactNode; children: ReactNode; end?: boolean }) {
  return (
    <div className="code-field">
      <pre
        ref={end ? (el) => { if (el) el.scrollTop = el.scrollHeight; } : undefined}
      >
        {children}
      </pre>
      {tools && <span className="code-tools">{tools}</span>}
    </div>
  );
}
