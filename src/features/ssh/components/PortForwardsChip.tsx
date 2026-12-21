import { useEffect, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowLeftRight, Check, Copy, ExternalLink, X } from "lucide-react";
import { useMachines } from "../../../contexts/MachineContext";
import type { ResolvedTheme } from "../../../contexts/ThemeContext";
import { openUrlExternally, removePortForward } from "../../../services/portForwards";
import type { PortForward } from "../../../types";
import { isTouchDevice } from "../../../utils/platform";
import { describeForward, forwardLocalAddress } from "../../../utils/portForward";
import { cleanConnectError } from "../../../utils/reconnect";
import { PortForwardForm } from "./PortForwardForm";

interface PortForwardsChipProps {
  sessionId: string;
  resolvedTheme?: ResolvedTheme;
  forwards: PortForward[];
  /** Whether a loopback listener on the backend is reachable from this window. */
  canOpenLocally: boolean;
  className?: string;
}

/** The number of forwarded ports of an SSH pane. Opens the list, also on `tron:openPortForwards`. */
export function PortForwardsChip({ sessionId, forwards, canOpenLocally, className = "" }: PortForwardsChipProps) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState("");
  const machine = useMachines().machineOf(sessionId);
  const content = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOpen = (e: Event) => {
      if ((e as CustomEvent<{ sessionId?: string }>).detail?.sessionId === sessionId) setOpen(true);
    };
    window.addEventListener("tron:openPortForwards", onOpen);
    return () => window.removeEventListener("tron:openPortForwards", onOpen);
  }, [sessionId]);

  const stop = async (forward: PortForward) => {
    setProblem("");
    try {
      await removePortForward(sessionId, forward.id);
      content.current?.focus();
    } catch (e) {
      setProblem(`Could not stop it. ${cleanConnectError((e as Error).message)}`);
    }
  };

  const count = forwards.length;
  const failed = forwards.some((f) => f.status === "error");
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setProblem("");
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          hidden={!count && !open}
          className={`head-button ${className}`}
          data-failed={failed || undefined}
          title="Forwarded ports"
          aria-label={`Forwarded ports: ${count}${failed ? ", one is not working" : ""}`}
          data-testid="port-forwards-chip"
        >
          <ArrowLeftRight aria-hidden />
          {count}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={content}
          tabIndex={-1}
          side="bottom"
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label="Forwarded ports"
          data-testid="port-forwards-popover"
          data-line={machine.colour}
          className="menu ports tron-pop"
          // React sends this on to the pane, which would take the focus and so close the list.
          onMouseDown={(e) => e.stopPropagation()}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (isTouchDevice()) return;
            (count ? content.current : content.current?.querySelector<HTMLElement>("[data-first]"))?.focus();
          }}
        >
          {count > 0 && (
            <>
              <b>Forwarded ports</b>
              <ul>
                {forwards.map((f) => (
                  <ForwardRow key={f.id} forward={f} machine={machine.name} canOpenLocally={canOpenLocally} onStop={() => void stop(f)} />
                ))}
              </ul>
              {!canOpenLocally && <p>These addresses only work on the computer that runs Tron.</p>}
              {problem && <p data-failed>{problem}</p>}
            </>
          )}
          <PortForwardForm sessionId={sessionId} machine={machine.name} openInside={count > 0} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface ForwardRowProps {
  forward: PortForward;
  machine: string;
  canOpenLocally: boolean;
  onStop: () => void;
}

function ForwardRow({ forward, machine, canOpenLocally, onStop }: ForwardRowProps) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1400);
    return () => clearTimeout(timer);
  }, [copied]);

  const { name, detail } = describeForward(forward, machine);
  const address = forwardLocalAddress(forward);
  const broken = forward.status === "error";
  return (
    <li>
      <span>
        <b className="font-mono">{name}</b>
        <small data-failed={broken || undefined} title={broken ? forward.error : undefined}>
          {broken ? forward.error || "Not working" : detail}
        </small>
      </span>
      {forward.type === "local" && !broken && canOpenLocally && (
        <button type="button" className="icon-button" title="Open in browser" aria-label={`Open ${name} in browser`} onClick={() => openUrlExternally(address)}>
          <ExternalLink />
        </button>
      )}
      {forward.type !== "remote" && (
        <button
          type="button"
          className="icon-button"
          title="Copy address"
          aria-label={`Copy ${name}`}
          onClick={() => navigator.clipboard?.writeText(address).then(() => setCopied(true), () => {})}
        >
          {copied ? <Check /> : <Copy />}
        </button>
      )}
      <button type="button" className="icon-button" title="Stop forwarding" aria-label={`Stop forwarding ${name}`} onClick={onStop}>
        <X />
      </button>
    </li>
  );
}
