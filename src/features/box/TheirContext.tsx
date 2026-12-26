import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import type { Holds } from "../../../shared/transcript.cjs";
import { useFocusReturn } from "../../hooks/useFocusReturn";
import { fadesOut } from "../../utils/glide";
import { whenIs } from "../limits/words";
import { keepFocus } from "./Key";

/** 96400 is 96K, and 1200000 is 1.2M. */
const inShort = (tokens: number) => (tokens < 1000 ? String(tokens) : tokens < 999_500 ? `${Math.round(tokens / 1000)}K` : `${(tokens / 1e6).toFixed(1).replace(/\.0$/, "")}M`);
const spanOf = (minutes: number) => (minutes === 10_080 ? "This week" : minutes % 1440 === 0 ? `${minutes / 1440} days` : `${Math.round(minutes / 60)} hours`);

interface TheirContextProps {
  /** Whose it is: Claude Code or Codex. */
  agent: string;
  holds: Holds;
  /** Its name stands beside this already. */
  isNamed?: boolean;
  /** It takes requests now. */
  isFree: boolean;
  onShorten: () => void;
}

/** The agent in the terminal, with how much its model has to take in for each answer, and how much of the plan is used. */
export function TheirContext({ agent, holds: { used = 0, of, limits = [] }, isNamed, isFree, onShorten }: TheirContextProps) {
  const [open, setOpen] = useState(false);
  const focus = useFocusReturn();
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className={isNamed ? "thread-who" : "box-model"} data-testid="their-context" title={`What ${agent} can see`} onPointerDown={isNamed ? undefined : keepFocus}>
          {!isNamed && <span>{agent}</span>}
          <small>{inShort(used)}</small>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content ref={fadesOut} side={isNamed ? "bottom" : "top"} align="end" sideOffset={8} collisionPadding={8} className="menu context-sheet tron-pop" aria-label={`What ${agent} can see`} data-testid="context-sheet" {...focus}>
          <header>
            <b>What {agent} can see</b>
            {of && <span>{Math.min(100, Math.round((used / of) * 100))}%</span>}
          </header>
          <p>{of ? `${inShort(used)} of ${inShort(of)} tokens` : `${used.toLocaleString("en-US")} tokens`}, read again for every answer. A long conversation costs more of your plan.</p>
          {limits.length > 0 && (
            <dl className="plan">
              {limits.map((limit) => (
                <div key={limit.minutes}>
                  <dt>{spanOf(limit.minutes)}</dt>
                  <dd>{Math.round(limit.used)}% used, resets {whenIs(limit.until)}</dd>
                </div>
              ))}
            </dl>
          )}
          <button type="button" className="menu-item" disabled={!isFree} onClick={() => (setOpen(false), onShorten())}>
            <span>Shorten it now</span>
            <kbd>/compact</kbd>
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
