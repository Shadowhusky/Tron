import { useState } from "react";
import { Reorder, useDragControls } from "framer-motion";
import { CornerDownRight, GripVertical, ImageIcon, X } from "lucide-react";
import type { AttachedImage } from "../../types";
import type { AssistantMode, Attachment } from "../agent/assistant";
import { headingOf } from "../changes/rows";
import { keepFocus } from "./Key";

/** Something to do once the agent is free. */
export interface QueueItem {
  id: string;
  type: "command" | "agent";
  content: string;
  images?: AttachedImage[];
  mode?: AssistantMode;
  attachment?: Attachment | null;
}

export interface QueueActions {
  reorder: (items: QueueItem[]) => void;
  /** The item being edited, so it does not start meanwhile. */
  hold: (id: string | null) => void;
  change: (id: string, content: string) => void;
  remove: (id: string) => void;
  tellNow: (id: string) => void;
  resume: () => void;
  clear: () => void;
}

interface RowProps {
  item: QueueItem;
  working: boolean;
  actions: QueueActions;
}

function Row({ item, working, actions }: RowProps) {
  const grip = useDragControls();
  const [editing, setEditing] = useState(false);
  const edit = (on: boolean) => {
    setEditing(on);
    actions.hold(on ? item.id : null);
  };
  const save = (content: string) => {
    if (!editing) return;
    edit(false);
    if (content.trim() || item.images?.length) actions.change(item.id, content.trim());
    else actions.remove(item.id);
  };

  return (
    <Reorder.Item value={item} dragListener={false} dragControls={grip} className="queue-row" data-testid="queued">
      <span className="queue-grip" title="Drag to change the order" onPointerDown={(e) => { e.preventDefault(); grip.start(e); }}>
        <GripVertical aria-hidden />
      </span>
      {editing ? (
        <input
          autoFocus
          aria-label="Change this"
          defaultValue={item.content}
          data-mono={item.type === "command" || undefined}
          onBlur={(e) => save(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter") save(e.currentTarget.value);
            if (e.key === "Escape") edit(false);
          }}
        />
      ) : (
        <button type="button" className="queue-text" data-mono={item.type === "command" || undefined} title="Change this" onClick={() => edit(true)}>
          {headingOf(item.content) || "Look at the images"}
        </button>
      )}
      {!!item.images?.length && <span className="queue-count"><ImageIcon aria-hidden />{item.images.length}</span>}
      {working && item.type === "agent" && !item.images?.length && (
        <button type="button" className="icon-button" aria-label="Tell the agent now" title="Tell the agent now" onPointerDown={keepFocus} onClick={() => actions.tellNow(item.id)}>
          <CornerDownRight />
        </button>
      )}
      <button type="button" className="icon-button" aria-label="Remove" title="Remove" onPointerDown={keepFocus} onClick={() => actions.remove(item.id)}>
        <X />
      </button>
    </Reorder.Item>
  );
}

interface QueueProps {
  items: QueueItem[];
  paused: boolean;
  working: boolean;
  actions: QueueActions;
}

/** What comes next, in order. */
export function Queue({ items, paused, working, actions }: QueueProps) {
  return (
    <div className="queue" data-testid="queue">
      <div className="queue-head">
        <span>{paused ? "Paused" : "Next"}</span>
        {paused && <button type="button" className="text-button" onPointerDown={keepFocus} onClick={actions.resume}>Resume</button>}
        <button type="button" className="text-button" onPointerDown={keepFocus} onClick={actions.clear}>Clear</button>
      </div>
      <Reorder.Group axis="y" values={items} onReorder={actions.reorder} className="queue-rows" layoutScroll>
        {items.map((item) => <Row key={item.id} item={item} working={working} actions={actions} />)}
      </Reorder.Group>
    </div>
  );
}
