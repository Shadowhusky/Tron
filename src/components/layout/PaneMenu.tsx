import { ArrowLeftRight, ClipboardCopy, ClipboardPaste, Columns2, Copy, Maximize2, MessageCircleQuestion, Minimize2, Rows2, Search, SquareSplitHorizontal, TextCursorInput, TextSelect, X } from "lucide-react";
import { hasCommandKey } from "../../constants/hotkeys";
import { useConfig } from "../../contexts/ConfigContext";
import { useLayout } from "../../contexts/LayoutContext";
import { useMachines } from "../../contexts/MachineContext";
import { formatHotkey } from "../../hooks/useHotkey";
import { outputOf } from "../../features/terminal/commandLines";
import type { Block } from "../../services/blocks";
import { isSshOnly } from "../../services/mode";
import { readScreenBuffer } from "../../services/terminalBuffer";
import { writeClipboardText } from "../../utils/clipboard";
import { isFailure } from "../../utils/commandMarks";
import { countLeaves, subtreeContainsSession } from "../../utils/paneNav";
import { pasteInto } from "../../services/keys";
import { atShell } from "../../utils/droppedFiles";
import { readClipboard } from "../../utils/pasteToTerminal";
import { isTouchDevice } from "../../utils/platform";
import { Menu, MenuItem, MenuNote, MenuRule, type MenuPoint } from "../ui/Menu";

interface PaneMenuProps {
  sessionId: string;
  /** Where it was asked for, and what was selected at that moment. */
  asked: { at: MenuPoint; selection: string; command: Block | null } | null;
  onClose: () => void;
  onSelectText: () => void;
}

const COPIED_LINES = 200;

/** What a right click or a long press on a pane offers. */
export function PaneMenu({ sessionId, asked, onClose, onSelectText }: PaneMenuProps) {
  const { tabs, sessions, focusSession, splitUserAction, closePane, toggleMaximizePane } = useLayout();
  const { hotkeys } = useConfig();
  const { machineOf } = useMachines();
  const tab = tabs.find((t) => subtreeContainsSession(t.root, sessionId));
  const split = !!tab && countLeaves(tab.root) > 1;
  const full = tab?.maximizedSessionId === sessionId;
  const selection = asked?.selection ?? "";
  const command = asked?.command;
  const output = command ? outputOf(sessionId, command.id) : "";
  const send = (event: string, detail: object = {}) => window.dispatchEvent(new CustomEvent(event, { detail: { sessionId, ...detail } }));
  const here = (act: () => void) => () => {
    focusSession(sessionId);
    act();
  };

  return (
    <Menu label="Terminal" point={asked?.at ?? null} onOpenChange={(open) => !open && onClose()}>
      <MenuItem icon={Copy} disabled={!selection.trim()} hint={formatHotkey(hasCommandKey ? "meta+c" : "ctrl+shift+c")} onSelect={() => writeClipboardText(selection)}>Copy</MenuItem>
      <MenuItem icon={ClipboardPaste} hint={formatHotkey(hasCommandKey ? "meta+v" : "ctrl+v")} onSelect={() => void readClipboard(atShell(sessionId, machineOf(sessionId))).then((text) => text && pasteInto(sessionId, text))}>Paste</MenuItem>
      <MenuItem icon={Search} hint={formatHotkey(hotkeys.find)} onSelect={() => send("tron:terminalSearch")}>Find</MenuItem>
      {isTouchDevice() && (
        <>
          <MenuItem icon={Copy} onSelect={() => writeClipboardText(readScreenBuffer(sessionId, COPIED_LINES) ?? "")}>Copy what is on screen</MenuItem>
          <MenuItem icon={TextSelect} onSelect={onSelectText}>Select text</MenuItem>
        </>
      )}
      {!command && !!selection.trim() && (
        <>
          <MenuRule />
          <MenuItem icon={MessageCircleQuestion} onSelect={() => send("tron:assist", { action: "explain", selection })}>Explain this</MenuItem>
          <MenuItem icon={TextCursorInput} onSelect={() => send("tron:addToInput", { text: selection })}>Put it in the box</MenuItem>
        </>
      )}
      {command && output.trim() && (
        <>
          <MenuRule />
          <MenuNote><code>{command.command.split("\n")[0]}</code></MenuNote>
          <MenuItem icon={ClipboardCopy} onSelect={() => writeClipboardText(output)}>Copy what it printed</MenuItem>
          <MenuItem icon={MessageCircleQuestion} onSelect={() => send("tron:assist", { action: isFailure(command.exitCode) ? "diagnose" : "explain", command })}>
            {isFailure(command.exitCode) ? "Ask why it failed" : "Ask about it"}
          </MenuItem>
        </>
      )}
      <MenuRule />
      <MenuItem icon={Columns2} hint={formatHotkey(hotkeys.splitHorizontal)} onSelect={here(() => splitUserAction("horizontal"))}>Split to the right</MenuItem>
      <MenuItem icon={Rows2} hint={formatHotkey(hotkeys.splitVertical)} onSelect={here(() => splitUserAction("vertical"))}>Split below</MenuItem>
      <MenuItem icon={SquareSplitHorizontal} onSelect={here(() => send("tron:openCommandPalette", { query: "split with" }))}>Split with a session</MenuItem>
      {split && (
        <MenuItem icon={full ? Minimize2 : Maximize2} hint={formatHotkey(hotkeys.maximizePane)} onSelect={here(() => toggleMaximizePane(sessionId))}>
          {full ? "Show all panes" : "Fill the window"}
        </MenuItem>
      )}
      {!!sessions.get(sessionId)?.sshProfileId && !isSshOnly() && (
        <MenuItem icon={ArrowLeftRight} onSelect={() => requestAnimationFrame(() => send("tron:openPortForwards"))}>Forward a port</MenuItem>
      )}
      <MenuRule />
      <MenuItem icon={X} danger hint={formatHotkey(hotkeys.closeTab)} onSelect={() => void closePane(sessionId)}>{split ? "Close this pane" : "Close"}</MenuItem>
    </Menu>
  );
}
