import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { DEFAULT_HOTKEYS } from "../../../constants/hotkeys";
import { useConfig } from "../../../contexts/ConfigContext";
import { useSummonTaken } from "../../../services/summon";
import { isElectronApp, isMacOS } from "../../../utils/platform";
import { clashOf, keptByBrowser, type Shortcut } from "../shortcuts";
import { Keys, Recorder } from "./Recorder";
import { useFloating } from "../../../hooks/useFloating";

const inBrowserTab = () => !isElectronApp() && !matchMedia("(display-mode: standalone)").matches;

export function ShortcutRow({ shortcut }: { shortcut: Shortcut }) {
  const { hotkeys, updateHotkey } = useConfig();
  const [open, setOpen] = useState(false);
  const [panel, hold] = useFloating();
  const { id, label, desktop } = shortcut;
  const combo = hotkeys[id];
  const clash = clashOf(id, combo, hotkeys);
  const taken = useSummonTaken() && id === "summon" && !!combo;

  const note =
    clash ? `Also used by “${clash.label}”`
    : desktop && !isElectronApp() ? "Only in the desktop app"
    : taken ? "Another app has these keys"
    : inBrowserTab() && keptByBrowser(combo, isMacOS()) ? "Your browser keeps these keys for itself"
    : "";

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button type="button" className="shortcut" data-testid={`hotkey-${id}`}>
          <span className="shortcut-name">{label}</span>
          {note && (
            <small>
              {(clash || taken) && <i className="problem" aria-hidden />}
              {note}
            </small>
          )}
          <Popover.Anchor asChild>
            <span className="keys">
              {combo ? <Keys combo={combo} /> : <span>None</span>}
            </span>
          </Popover.Anchor>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          ref={hold}
          aria-label={`New keys for ${label}`}
          align="end"
          sideOffset={6}
          collisionPadding={8}
          className="menu tron-pop"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            panel.current?.focus({ preventScroll: true });
          }}
        >
          <Recorder
            combo={combo}
            original={DEFAULT_HOTKEYS[id]}
            clashOf={(next) => clashOf(id, next, hotkeys)}
            onChoose={(next, swap) => {
              updateHotkey(id, next);
              if (swap) updateHotkey(swap.id, combo);
              setOpen(false);
            }}
            onCancel={() => setOpen(false)}
          />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
