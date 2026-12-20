import { useEffect, useRef } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Ellipsis, X } from "lucide-react";
import type { LineColour } from "../../types";
import { spring } from "../../utils/motion";
import { HostKey } from "./HostKey";
import { MachineForm } from "./MachineForm";
import type { Listed } from "./machineList";
import type { Active, Connect } from "./useConnect";
import type { Health } from "./useLatency";

interface MachineRowProps {
  machine: Listed;
  colour: LineColour;
  health?: Health;
  /** Highlighted: the one Enter connects to. */
  here: boolean;
  /** Set on the row something is happening to. */
  active: Active | null;
  connect: Connect;
  /** Changes when a row opens or closes. Only then do rows glide to their new place. */
  moved: string;
  onPick: () => void;
  onOptions: () => void;
  onBack: () => void;
  onSave: () => void;
}

const ROOM = 16;

/** Scrolls no further than it takes to show the whole row. Offsets, because boxes still glide at this point. */
function reveal(row: HTMLElement, behavior: ScrollBehavior) {
  const scroller = row.closest<HTMLElement>(".connect-scroll")!;
  let top = -ROOM;
  for (let el: HTMLElement | null = row; el && el !== scroller; el = el.offsetParent as HTMLElement | null) top += el.offsetTop;
  const end = top + row.offsetHeight + 2 * ROOM - scroller.clientHeight;
  const { scrollTop } = scroller;
  if (top < scrollTop) scroller.scrollTo({ top, behavior });
  else if (end > scrollTop) scroller.scrollTo({ top: Math.min(top, end), behavior });
}

export function MachineRow({ machine, colour, health, here, active, connect, moved, onPick, onOptions, onBack, onSave }: MachineRowProps) {
  const { key, name, address, source, saved, ssh } = machine;
  const attempt = active?.attempt ?? null;
  const asking = attempt?.step === "key" || (attempt?.step === "busy" && !!attempt.pin);
  const open = !!active?.open || asking;
  const busy = attempt?.step === "busy" ? attempt : null;
  const off = source === "typed" || health?.ms === null;
  const result = source !== "typed" && off ? "Offline" : health?.ms ? `${health.ms} ms` : "";
  const glide = { layoutDependency: moved, transition: spring };

  const row = useRef<HTMLLIElement>(null);
  const still = useReducedMotion();
  useEffect(() => {
    if (open) reveal(row.current!, still ? "auto" : "smooth");
  }, [open, moved, still]);

  return (
    <motion.li
      ref={row}
      layout="position"
      {...glide}
      className="connect-row"
      data-key={key}
      data-line={colour}
      data-here={(here && !open && !busy) || undefined}
      data-open={open || undefined}
    >
      <motion.i layout {...glide} className="connect-back" style={{ borderRadius: 8 }} aria-hidden />
      <div className="connect-bar">
        <span className="connect-state" aria-hidden>
          {busy ? <i className="spinner" /> : <i className="dot" data-off={off || undefined} />}
        </span>
        <button type="button" className="connect-pick" aria-expanded={open || undefined} onClick={onPick}>
          <b>{name}</b>
          <small className={busy && !open ? undefined : "font-mono"}>{busy && !open ? busy.text : address}</small>
        </button>
        {busy && !open ? (
          <button type="button" className="button connect-cancel" data-kind="ghost" onClick={connect.cancel}>Cancel</button>
        ) : (
          <button
            type="button"
            className="icon-button connect-options"
            aria-label={open ? `Close ${name}` : `Options for ${name}`}
            title={open ? "Close (Esc)" : "Options"}
            onClick={onOptions}
          >
            {open ? <X /> : <Ellipsis />}
          </button>
        )}
        <span className="connect-slot">
          <span>{busy && !open ? "Connecting" : result}</span>
          <i className="button" data-kind="primary" aria-hidden>Connect</i>
        </span>
      </div>
      {active && open && (
        <motion.div className="connect-body" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18, delay: 0.06 }}>
          {attempt && asking ? (
            <HostKey
              host={active.draft.host}
              attempt={attempt}
              onTrust={connect.trust}
              onForget={() => void connect.forget()}
              onCancel={onBack}
            />
          ) : (
            <MachineForm
              key={active.draft.via}
              active={active}
              saved={!!saved}
              eitherWay={!saved && !!ssh && !ssh.username}
              onEdit={connect.edit}
              onMore={connect.toggleMore}
              onSubmit={connect.submit}
              onSave={onSave}
              onRemove={() => void connect.remove()}
              onCancel={connect.cancel}
            />
          )}
        </motion.div>
      )}
    </motion.li>
  );
}
