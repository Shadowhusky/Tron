import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeft } from "lucide-react";
import { SessionsButton } from "../../components/layout/PaneHead";
import { useMachines } from "../../contexts/MachineContext";
import { isFromApp, isGatewayMode, isSshOnly } from "../../services/mode";
import { getRemoteHostName } from "../../services/remote-bridge";
import { assignColours, isProduction } from "../../utils/machines";
import { isTouchDevice } from "../../utils/platform";
import type { Ways } from "./attempt";
import { draftOf, tronOrigin, type Draft } from "./draft";
import { explain, missingFor } from "./explain";
import { searchMachines, typedMachine, type Listed, type Source } from "./machineList";
import { MachineRow } from "./MachineRow";
import { noteFor } from "./note";
import { parseTarget } from "./target";
import { TroubleCard } from "./TroubleCard";
import { useAccount } from "./useAccount";
import { keyOf, useConnect } from "./useConnect";
import { useLatency } from "./useLatency";
import { useMachineList, type Why } from "./useMachineList";
import { usePointed } from "./usePointed";
import { WaysCard } from "./WaysCard";
import { useFloating } from "../../hooks/useFloating";
import type { LineColour } from "../../types";

/** A saved machine to open the page on: to change it, to press Connect there, or to sign in again after `error`. */
export interface Wanted {
  ssh?: string;
  remote?: string;
  connect?: boolean;
  resume?: boolean;
  error?: string;
}

interface ConnectPageProps extends Ways {
  machine?: Wanted;
  /** Leave out when the page is a pane of its own. */
  onClose?: () => void;
}

interface Section {
  label: string;
  machines: Listed[];
  /** Trouble with where they come from. */
  why?: Why & { source: Source };
}

const LABELS: Record<Source, string> = {
  tailscale: "On your Tailscale network",
  openssh: "From your SSH config",
  saved: "Saved",
};

export function ConnectPage({ machine, onSsh, onRemote, onClose }: ConnectPageProps) {
  const straight = machine?.ssh || machine?.remote ? machine : undefined;
  const { groups, ready, fresh, looking, lookAgain } = useMachineList();
  const { groups: opened, setColour, given, here: { name: computer } } = useMachines();
  const account = useAccount();
  const [page, hold] = useFloating<HTMLElement>();
  const field = useRef<HTMLInputElement>(null);

  const [text, setText] = useState("");
  const [refused, setRefused] = useState(false);
  const { pointed, setPointed, follow } = usePointed();

  const all = useMemo(() => groups.flatMap((g) => g.machines), [groups]);
  const latency = useLatency(all);
  const target = useMemo(() => parseTarget(text), [text]);
  const typed = useMemo(() => typedMachine(target, all), [target, all]);
  const sections = useMemo<Section[]>(() => {
    // A computer without Tailscale is no trouble, only one more thing to say on an empty page.
    if (!text.trim())
      return groups
        .map(({ source, machines, why }) => ({ label: LABELS[source], machines, ...(why && why.trouble !== "missing" && { why: { ...why, source } }) }))
        .filter((s) => s.machines.length || s.why);
    const matches = searchMachines(all, text).filter((m) => m.key !== typed?.key);
    if (typed && typed.source !== "typed") return [{ label: "Matches", machines: [typed, ...matches] }];
    return [
      { label: "New machine", machines: typed ? [typed] : [] },
      { label: "Matches", machines: matches },
    ].filter((s) => s.machines.length);
  }, [text, groups, all, typed]);
  const rows = sections.flatMap((s) => s.machines);
  const here = rows.find((m) => m.key === pointed) ?? (text.trim() ? rows[0] : undefined);

  const colours = useMemo(() => {
    const listed = [...all, ...(typed ? [typed] : [])];
    return assignColours(
      listed.map(({ key, name, tronUrl }) => ({ key, name, kind: tronUrl ? "remote" : "ssh" })),
      { ...given, ...Object.fromEntries(opened.map((g) => [g.key, g.colour])) },
    );
  }, [all, typed, opened, given]);
  /** The app gives its machines their colours itself. */
  const keepColour = (draft: Draft, colour: LineColour) => (draft.via === "tron" || !isFromApp()) && setColour(keyOf(draft), colour);

  const connect = useConnect({ onSsh, onRemote }, (key, draft) => {
    // Its own name is only known now, and production has to stand out from the start.
    const name = draft.name.trim() || (draft.via === "tron" ? getRemoteHostName(tronOrigin(draft) ?? "") : draft.host);
    keepColour(draft, !given[key] && isProduction(name) ? "red" : colours[key]);
    setText("");
  });
  const { active, busy } = connect;

  const runsTron = (m: Listed) => m.source === "tailscale" && !!latency(m)?.tron && location.protocol !== "https:";
  const draftFor = (m: Listed) => draftOf(m, account, runsTron(m));
  const rowOf = (key: string) =>
    [...page.current!.querySelectorAll<HTMLElement>("[data-key]")].find((el) => el.dataset.key === key);
  const focusRow = (key: string) => rowOf(key)?.querySelector<HTMLElement>(".connect-pick")?.focus();

  const pick = (m: Listed) => {
    if (active?.key === m.key) {
      if (!busy) connect.stop();
      return;
    }
    const missing = missingFor(m);
    if (missing) connect.open(m.key, draftFor(m), false, missing);
    else connect.start(m.key, draftFor(m));
  };
  const options = (m: Listed) => (active?.key === m.key ? connect.stop() : connect.open(m.key, draftFor(m), true));

  const save = async (m: Listed) => {
    const draft = await connect.save();
    if (!draft) return;
    keepColour(draft, colours[m.key]);
    setText("");
    setTimeout(() => focusRow(keyOf(draft)), 60);
  };

  const remove = async () => {
    if (await connect.remove()) (isTouchDevice() ? page : field).current?.focus({ preventScroll: true });
  };

  const [wanted, setWanted] = useState(straight);
  const [knock, setKnock] = useState<Listed>();
  if (wanted && ready && fresh) {
    setWanted(undefined);
    const row = all.find(
      ({ saved, tronUrl }) => saved && ("ssh" in saved ? saved.ssh.id === wanted.ssh : saved.tron.id === wanted.remote || tronUrl === wanted.remote),
    );
    // Another Tron says best what it wants to see now.
    if (row && (wanted.connect || (row.tronUrl && wanted.resume))) setKnock(row);
    else if (row) {
      const draft = draftFor(row);
      const why = missingFor(row) ?? (wanted.error ? explain(new Error(wanted.error), draft) : undefined);
      connect.show(row.key, draft, !wanted.resume, wanted.resume ? why : undefined);
    } else if (wanted.remote?.includes("://")) setText(wanted.remote);
  }
  useEffect(() => {
    if (knock) pick(knock);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for the machine that was asked for
  }, [knock]);

  const type = (value: string) => {
    setText(value);
    setRefused(false);
    setPointed(null);
    connect.stop();
  };

  // Touch opens no keyboard by itself, but a real one should still work.
  useEffect(() => {
    if (isTouchDevice()) page.current?.focus({ preventScroll: true });
  }, [page]);

  const back = () => {
    if (!active) return onClose?.();
    const { key } = active;
    connect.cancel();
    if (!active.attempt || active.attempt.step === "passed" || active.attempt.step === "failed") connect.stop();
    requestAnimationFrame(() => focusRow(key));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const at = e.target as HTMLElement;
    if (!e.currentTarget.contains(at) || e.nativeEvent.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      return back();
    }
    if (at.closest(".connect-body") || e.metaKey || e.ctrlKey || e.altKey) return;
    const picks = [...e.currentTarget.querySelectorAll<HTMLElement>(".connect-pick")];
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step) {
      e.preventDefault();
      const next = picks.findIndex((el) => el.closest<HTMLElement>("[data-key]")!.dataset.key === here?.key) + step;
      if (next < 0) field.current?.focus();
      else picks[next]?.focus();
    } else if (e.key.length === 1 && e.key !== " " && at !== field.current) field.current?.focus();
  };

  const tailscale = groups.find((g) => g.source === "tailscale")?.why?.trouble;
  const empty = ready && !looking && !text.trim() && !all.length;

  const note = noteFor(target, { refused, nothing: !!text.trim() && ready && !rows.length });

  return (
    <section
      ref={hold}
      className="pane connect"
      tabIndex={-1}
      data-testid="connect-page"
      aria-labelledby="connect-title"
      onKeyDown={onKeyDown}
    >
      <header className="pane-head drag-region">
        {onClose ? (
          <button type="button" className="icon-button connect-leave" aria-label="Back" title="Back (Esc)" onClick={onClose}>
            <ArrowLeft />
          </button>
        ) : (
          <SessionsButton />
        )}
      </header>
      <div className="connect-scroll">
        <div className="connect-column">
          <h1 id="connect-title">Connect a machine</h1>
          <form
            className="connect-ask"
            data-line={here && colours[here.key]}
            onSubmit={(e) => {
              e.preventDefault();
              if (here) pick(here);
              else setRefused(true);
            }}
          >
            <input
              ref={field}
              className="connect-address"
              data-testid="remote-address"
              aria-label="Machine"
              aria-describedby="connect-note"
              aria-invalid={note.failed || undefined}
              placeholder="user@host, a name, or a link"
              inputMode="email"
              enterKeyHint="go"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              autoFocus={!isTouchDevice() && !straight}
              value={text}
              onChange={(e) => type(e.target.value)}
            />
            <p id="connect-note" className="connect-note" role="status" data-failed={note.failed || undefined}>{note.text}</p>
          </form>
          <div {...follow}>
            {sections.map(({ label, machines, why }) => (
              <section key={label} className="connect-group" aria-label={label}>
                <h2>{label}</h2>
                {why && <TroubleCard {...why} computer={computer} onLookAgain={() => void lookAgain(why.source)} />}
                <ul>
                  {machines.map((m) => (
                    <MachineRow
                      key={m.key}
                      machine={m}
                      colour={colours[m.key]}
                      health={latency(m)}
                      here={here?.key === m.key}
                      active={active?.key === m.key ? active : null}
                      connect={connect}
                      onPick={() => pick(m)}
                      onOptions={() => options(m)}
                      onBack={back}
                      onSave={() => void save(m)}
                      onRemove={() => void remove()}
                    />
                  ))}
                </ul>
              </section>
            ))}
            {empty && <WaysCard tailscale={isSshOnly() || isGatewayMode() ? "unknown" : (tailscale ?? "alone")} computer={computer} />}
          </div>
          {looking && !text.trim() && (
            <p className="connect-quiet"><i className="spinner" aria-hidden />Looking for more machines</p>
          )}
          {ready && !empty && (
            <p className="connect-foot">
              To connect to Tron on another computer, open Remote access in its Settings and press Add a device there.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
