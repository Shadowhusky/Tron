import { useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown, Star } from "lucide-react";
import { useRealMove } from "../../../hooks/useRealMove";
import { isTouchDevice } from "../../../utils/platform";
import { fadesOut } from "../../../utils/glide";

const MOST = 100;

interface ModelMenuProps {
  /** Whose models these are, read out with the menu. */
  provider: string;
  value: string;
  models: string[];
  favourites: string[];
  /** Said when there is nothing to choose from. */
  empty: string;
  testIds: { trigger: string; input: string };
  nameOf?: (model: string) => string;
  onOpen?: () => void;
  onChoose: (model: string) => void;
  onFavourite: (model: string) => void;
}

/** Every model a provider has, with a field that finds one or takes a name that is not listed. */
export function ModelMenu(props: ModelMenuProps) {
  const { provider, value, testIds, nameOf = (m) => m, onOpen } = props;
  const [open, setOpen] = useState(false);
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) onOpen?.();
      }}
    >
      <Popover.Trigger asChild>
        <button type="button" className="select model-select" aria-label={`Model: ${value ? nameOf(value) : "none"}`} data-testid={testIds.trigger}>
          <span>{value ? nameOf(value) : "Choose a model"}</span>
          <ChevronDown aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={fadesOut}
          role="dialog"
          aria-label={`Models of ${provider}`}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="menu model-menu tron-pop"
          onOpenAutoFocus={(e) => isTouchDevice() && e.preventDefault()}
        >
          <Models {...props} onChoose={(model) => {
            setOpen(false);
            if (model !== value) props.onChoose(model);
          }} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function Models({ value, models, favourites, empty, testIds, nameOf = (m) => m, onChoose, onFavourite }: ModelMenuProps) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const moved = useRealMove();
  const [query, setQuery] = useState("");
  // Starring one must not send it to the top while somebody is pointing at it.
  const [starred] = useState(favourites);
  const typed = query.trim();

  const listed = value && !models.includes(value) ? [value, ...models] : models;
  const rows = listed
    .filter((m) => `${m} ${nameOf(m)}`.toLowerCase().includes(typed.toLowerCase()))
    .sort((a, b) => Number(starred.includes(b)) - Number(starred.includes(a)))
    .slice(0, MOST);
  const unlisted = typed && !listed.includes(typed);

  const [at, setAt] = useState(() => Math.max(0, rows.indexOf(value)));
  const count = rows.length + (unlisted ? 1 : 0);
  const current = Math.min(at, count - 1);
  const choose = (i: number) => {
    const model = rows[i] ?? (unlisted ? typed : undefined);
    if (model) onChoose(model);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
    if (step && count) {
      e.preventDefault();
      const next = (current + step + count) % count;
      setAt(next);
      list.current?.querySelector(`[data-at="${next}"]`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter" && e.target instanceof HTMLInputElement) {
      e.preventDefault();
      choose(current);
    }
  };

  return (
    <div onKeyDown={onKeyDown}>
      <input
        value={query}
        role="combobox"
        aria-expanded
        aria-controls={id}
        aria-activedescendant={count ? `${id}-${current}` : undefined}
        aria-label="Find or type a model"
        placeholder="Find or type a model"
        data-testid={testIds.input}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        onChange={(e) => {
          setQuery(e.target.value);
          setAt(0);
        }}
      />
      <div
        ref={list}
        id={id}
        role="listbox"
        aria-label="Models"
        className="model-rows"
        // The height comes from the whole list, so filtering it moves nothing.
        style={{ "--rows": Math.min(8, Math.max(listed.length, 3)) } as CSSProperties}
      >
        {rows.map((model, i) => (
          <div key={model} className="model-row" data-at={i} data-current={i === current || undefined} onPointerMove={(e) => moved(e) && setAt(i)}>
            <button
              type="button"
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={model === value}
              data-testid={`model-item-${model}`}
              title={model}
              onClick={() => choose(i)}
            >
              <Check aria-hidden />
              <span>{nameOf(model)}</span>
            </button>
            <button
              type="button"
              className="model-star"
              tabIndex={i === current ? 0 : -1}
              aria-label={`Keep ${nameOf(model)} at the top`}
              aria-pressed={favourites.includes(model)}
              title={favourites.includes(model) ? "Do not keep at the top" : "Keep at the top"}
              onClick={() => onFavourite(model)}
            >
              <Star aria-hidden />
            </button>
          </div>
        ))}
        {unlisted && (
          <div className="model-row" data-at={rows.length} data-current={current === rows.length || undefined} onPointerMove={(e) => moved(e) && setAt(rows.length)}>
            <button type="button" id={`${id}-${rows.length}`} role="option" aria-selected={false} tabIndex={-1} onClick={() => choose(rows.length)}>
              <Check aria-hidden />
              <span>Use “{typed}”</span>
            </button>
          </div>
        )}
        {!count && <p className="menu-note">{empty}</p>}
      </div>
    </div>
  );
}
