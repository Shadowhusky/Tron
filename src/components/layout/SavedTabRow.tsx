import { useRef, useState } from "react";
import { Pencil, X } from "lucide-react";
import type { LineColour, SyncTab } from "../../types";
import { leaves } from "../../utils/machines";
import { ago } from "../../utils/ago";
import { whenDrawn } from "../../utils/whenDrawn";

interface SavedTabRowProps {
  saved: SyncTab;
  machine: { name: string; colour: LineColour };
  now: number;
  here: boolean;
  opening: boolean;
  removed: boolean;
  onOpen: () => void;
  onRename: (name: string) => void;
  onRemove: () => Promise<void>;
  onUndo: () => Promise<void>;
}

function contents({ tab, agentState }: SyncTab): string {
  const panes = leaves(tab.root).length;
  const talk = Object.values(agentState).some((s) => s.agentThread.length > 0);
  return `${panes > 1 ? `, ${panes} panes` : ""}${talk ? ", with its conversation" : ""}`;
}

export function SavedTabRow({ saved, machine, now, here, opening, removed, onOpen, onRename, onRemove, onUndo }: SavedTabRowProps) {
  const [draft, setDraft] = useState<string | null>(null);
  const row = useRef<HTMLLIElement>(null);
  const when = ago(saved.savedAt, now);

  const focusLater = (selector: string) => whenDrawn(() => row.current?.querySelector<HTMLElement>(selector), (it) => it.focus());

  const finish = (keep: boolean, refocus: boolean) => {
    const name = draft?.trim();
    setDraft(null);
    if (keep && name && name !== saved.name) onRename(name);
    if (refocus) focusLater(".connect-pick");
  };

  return (
    <li
      ref={row}
      className="connect-row saved-row"
      data-key={saved.id}
      data-line={machine.colour}
      data-here={(here && draft === null && !opening && !removed) || undefined}
    >
      <i className="connect-back" aria-hidden />
      <div className="connect-bar">
        <span className="state-slot" aria-hidden>
          {opening ? <i className="spinner" /> : <i className="dot" data-off={removed || undefined} />}
        </span>
        {removed ? (
          <>
            <span className="saved-gone">Removed {saved.name}</span>
            <button type="button" className="button saved-undo" data-kind="ghost" onClick={() => void onUndo().then(() => focusLater(".connect-pick"))}>
              Undo
            </button>
          </>
        ) : draft !== null ? (
          <input
            autoFocus
            className="saved-rename"
            aria-label="Session name"
            value={draft}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => finish(true, false)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" && e.key !== "Escape") return;
              e.stopPropagation();
              finish(e.key === "Enter", true);
            }}
          />
        ) : (
          <>
            <button type="button" className="connect-pick" data-testid={`saved-tab-load-${saved.id}`} onClick={onOpen}>
              <b>{saved.name}</b>
              <small>
                {machine.name}
                <span className="saved-when">, {when}</span>
                {contents(saved)}
              </small>
            </button>
            <button type="button" className="icon-button connect-options" aria-label={`Rename ${saved.name}`} title="Rename" onClick={() => setDraft(saved.name)}>
              <Pencil />
            </button>
            <button
              type="button"
              className="icon-button connect-options"
              aria-label={`Remove ${saved.name}`}
              title="Remove"
              onClick={() => void onRemove().then(() => focusLater(".saved-undo"))}
            >
              <X />
            </button>
            <span className="connect-slot">
              <span>{when}</span>
              <i className="button" data-kind="primary" aria-hidden>Open</i>
            </span>
          </>
        )}
      </div>
    </li>
  );
}
