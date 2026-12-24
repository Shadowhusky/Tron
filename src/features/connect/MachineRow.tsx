import type { MouseEvent } from "react";
import { Ellipsis, X } from "lucide-react";
import type { LineColour } from "../../types";
import { HostKey } from "./HostKey";
import { MachineForm } from "./MachineForm";
import { Missing } from "./missing";
import type { Listed } from "./machineList";
import type { Active, Connect } from "./useConnect";
import { useGrow } from "./useGrow";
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
  onPick: () => void;
  onOptions: () => void;
  onBack: () => void;
  onSave: () => void;
  onRemove: () => void;
}

/**
 * The second half of a double click would undo the first: it takes the focus from the form, closes it, or hits Cancel,
 * which stands where Connect was.
 */
const once = (act: () => void) => ({
  onMouseDown: (e: MouseEvent) => {
    if (e.detail > 1) e.preventDefault();
  },
  onClick: (e: MouseEvent) => {
    if (e.detail < 2) act();
  },
});

export function MachineRow({ machine, colour, health, here, active, connect, onPick, onOptions, onBack, onSave, onRemove }: MachineRowProps) {
  const { key, name, address, source, saved, ssh, expired } = machine;
  const attempt = active?.attempt ?? null;
  const asking = attempt?.step === "key" || (attempt?.step === "busy" && !!attempt.pin);
  const open = !!active?.open || asking;
  const busy = attempt?.step === "busy" ? attempt : null;
  const off = health ? health.ms === null : source === "typed";
  const result = expired ? "Signed out" : !health ? "" : health.ms === null ? "Offline" : `${health.ms} ms`;
  const typed = source === "typed" || (busy && !open);
  const row = useGrow(open, [open, active?.more, active?.draft.via, active?.draft.useKey, attempt?.step].join(" "));

  return (
    <li
      ref={row}
      className="connect-row"
      data-key={key}
      data-line={colour}
      data-here={(here && !open && !busy) || undefined}
      data-open={open || undefined}
    >
      <i className="connect-back" aria-hidden />
      <div className="connect-bar">
        <span className="state-slot" aria-hidden>
          {busy ? <i className="spinner" /> : <i className="dot" data-off={off || undefined} />}
        </span>
        <button type="button" className="connect-pick" aria-expanded={open || undefined} {...once(onPick)}>
          <b>{name}</b>
          <small className={typed ? undefined : "font-mono"}>{busy && !open ? busy.text : address}</small>
        </button>
        {busy && !open ? (
          <button type="button" className="button connect-cancel" {...once(onBack)}>Cancel</button>
        ) : (
          <>
            <button
              type="button"
              className="icon-button connect-options"
              aria-label={open ? `Close ${name}` : `Options for ${name}`}
              title={open ? "Close (Esc)" : "Options"}
              onClick={onOptions}
            >
              {open ? <X /> : <Ellipsis />}
            </button>
            <span className="connect-slot" title={expired ? "It has to sign in to Tailscale again" : undefined}>
              <span>{result}</span>
              <i className="button" data-kind="primary" aria-hidden>Connect</i>
            </span>
          </>
        )}
      </div>
      {active && open && (
        <div className="connect-body">
          {attempt && asking ? (
            <HostKey
              host={name === active.draft.host ? name : `${name} (${active.draft.host})`}
              attempt={attempt}
              onTrust={connect.trust}
              onForget={() => void connect.forget()}
              onCancel={onBack}
            />
          ) : (
            <Missing value={attempt?.step === "failed" ? attempt.need : undefined}>
              <MachineForm
                key={active.draft.via}
                active={active}
                saved={!!saved}
                eitherWay={!saved && !!ssh && !ssh.username}
                onEdit={connect.edit}
                onMore={connect.toggleMore}
                onSubmit={connect.submit}
                onSave={onSave}
                onRemove={onRemove}
                onCancel={connect.cancel}
              />
            </Missing>
          )}
        </div>
      )}
    </li>
  );
}
