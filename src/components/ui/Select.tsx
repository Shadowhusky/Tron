import { useState, type KeyboardEvent } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, ChevronDown } from "lucide-react";
import { useFloating } from "../../hooks/useFloating";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  note?: string;
}

interface SelectProps<T extends string> {
  label: string;
  value: T;
  options: SelectOption<T>[];
  testId?: string;
  onChange: (value: T) => void;
}

/** Moves between the options of an open list with the arrows, Home, End or a first letter. */
function moveBetween(e: KeyboardEvent<HTMLElement>) {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const options = [...e.currentTarget.querySelectorAll<HTMLElement>("[role=option]")];
  const at = options.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "ArrowDown" ? Math.min(at + 1, options.length - 1)
    : e.key === "ArrowUp" ? Math.max(at - 1, 0)
    : e.key === "Home" ? 0
    : e.key === "End" ? options.length - 1
    : /^\S$/.test(e.key)
      ? [...options.slice(at + 1), ...options.slice(0, at + 1)]
          .map((o) => options.indexOf(o))
          .find((i) => options[i].textContent?.toLowerCase().startsWith(e.key.toLowerCase()))
    : undefined;
  if (next === undefined) return;
  e.preventDefault();
  options[next]?.focus();
}

export function Select<T extends string>({ label, value, options, testId, onChange }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [list, hold] = useFloating();
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          role="combobox"
          className="select"
          data-testid={testId}
          aria-label={label}
          aria-haspopup="listbox"
          aria-expanded={open}
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            setOpen(true);
          }}
        >
          <span className="select-value">
            {options.map((o) => (
              <span key={o.value} data-shown={o.value === value || undefined} aria-hidden={o.value !== value}>
                {o.label}
              </span>
            ))}
          </span>
          <ChevronDown aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={hold}
          role="listbox"
          aria-label={label}
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className="menu tron-pop"
          onKeyDown={moveBetween}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            list.current?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
          }}
        >
          {options.map((o) => (
            <Popover.Close asChild key={o.value}>
              <button
                type="button"
                role="option"
                className="menu-item"
                aria-selected={o.value === value}
                onClick={() => o.value !== value && onChange(o.value)}
              >
                <span>
                  {o.label}
                  {o.note && <small>{o.note}</small>}
                </span>
                <Check aria-hidden />
              </button>
            </Popover.Close>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
