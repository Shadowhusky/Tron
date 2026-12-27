import { useMemo, type KeyboardEvent, type ReactNode } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Check, type LucideIcon } from "lucide-react";
import { useFloating } from "../../hooks/useFloating";
import { useFocusReturn } from "../../hooks/useFocusReturn";
import { isTouchDevice } from "../../utils/platform";

export interface MenuPoint {
  x: number;
  y: number;
}

interface MenuProps {
  label: string;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where a context menu was asked for. Leave out when there is a trigger. */
  point?: MenuPoint | null;
  trigger?: ReactNode;
  side?: "top" | "bottom";
  align?: "start" | "end";
  /** Moves the menu along its side, to line its items up with the trigger. */
  alignOffset?: number;
  children: ReactNode;
}

function moveFocus(e: KeyboardEvent<HTMLElement>) {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>("[role^=menuitem]:not(:disabled)")];
  const at = items.indexOf(document.activeElement as HTMLElement);
  const next =
    e.key === "ArrowDown" ? (at + 1) % items.length
    : e.key === "ArrowUp" ? (at <= 0 ? items.length : at) - 1
    : e.key === "Home" ? 0
    : e.key === "End" ? items.length - 1
    : null;
  if (next === null) return;
  e.preventDefault();
  items[next]?.focus();
}

export function Menu({ label, open, onOpenChange, point, trigger, side = "bottom", align = "start", alignOffset, children }: MenuProps) {
  const [content, hold] = useFloating();
  const focus = useFocusReturn((e) => {
    e.preventDefault();
    // Taking focus on a phone would close the keyboard and resize the terminal.
    if (!isTouchDevice()) content.current?.focus();
  }, !trigger);
  const anchor = useMemo(
    () => ({ current: { getBoundingClientRect: () => new DOMRect(point?.x ?? 0, point?.y ?? 0, 0, 0) } }),
    [point?.x, point?.y],
  );
  if (!trigger && !point) return null;
  return (
    <Popover.Root open={trigger ? open : !!point} onOpenChange={onOpenChange}>
      {trigger ? <Popover.Trigger asChild>{trigger}</Popover.Trigger> : <Popover.Anchor virtualRef={anchor} />}
      <Popover.Portal>
        <Popover.Content
          ref={hold}
          role="menu"
          aria-label={label}
          tabIndex={-1}
          side={side}
          align={align}
          alignOffset={alignOffset}
          sideOffset={6}
          collisionPadding={8}
          className="menu tron-pop"
          onKeyDown={moveFocus}
          onContextMenu={(e) => e.preventDefault()}
          {...focus}
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface MenuItemProps {
  icon?: LucideIcon;
  /** Stands in the place of the icon. */
  sign?: ReactNode;
  hint?: string;
  /** Makes it one of several to choose from. */
  checked?: boolean;
  /** Turned on and off by a press, with the menu still open. */
  isOn?: boolean;
  danger?: boolean;
  disabled?: boolean;
  testId?: string;
  onSelect: () => void;
  children: ReactNode;
}

export function MenuItem({ icon: Icon, sign, hint, checked, isOn, danger, disabled, testId, onSelect, children }: MenuItemProps) {
  const item = (
    <button
      type="button"
      role={isOn !== undefined ? "menuitemcheckbox" : checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={isOn ?? checked}
      className="menu-item"
      data-danger={danger || undefined}
      data-testid={testId}
      disabled={disabled}
      onClick={onSelect}
    >
      {checked !== undefined && <Check aria-hidden />}
      {sign}
      {Icon && <Icon aria-hidden />}
      <span>{children}</span>
      {hint && <kbd>{hint}</kbd>}
      {isOn !== undefined && <i className="switch" aria-hidden />}
    </button>
  );
  return isOn === undefined ? <Popover.Close asChild>{item}</Popover.Close> : item;
}

export const MenuRule = () => <div className="menu-rule" role="separator" />;

export const MenuNote = ({ children }: { children: ReactNode }) => <p className="menu-note">{children}</p>;
