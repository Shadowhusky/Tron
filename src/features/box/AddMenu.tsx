import { memo, useState } from "react";
import { AtSign, History, ImageIcon, Plus, SquareSlash, SquareTerminal, TextSelect, Terminal } from "lucide-react";
import { Menu, MenuItem, MenuRule } from "../../components/ui/Menu";
import { formatHotkey } from "../../hooks/useHotkey";
import { getRecentCompletedBlocks } from "../../services/blocks";
import { getTerminalSelection, readViewportText } from "../../services/terminalBuffer";
import { commandSnapshot, snapshot, type Attachment } from "../agent/assistant";
import { keepFocus } from "./Key";

interface AddMenuProps {
  sessionId: string;
  /** The agent in the terminal whose commands can be called now. */
  calls: string | null;
  onImages: () => void;
  onText: (attachment: Attachment) => void;
  /** Begins the name of a command or a file. None where a program takes what is typed. */
  onSign?: (sign: "/" | "@") => void;
  onHistory?: () => void;
}

/** Things to send along: pictures, files, what the terminal shows, or a line from before. */
export const AddMenu = memo(function AddMenu({ sessionId, calls, onImages, onText, onSign, onHistory }: AddMenuProps) {
  const [found, setFound] = useState<Record<"selection" | "screen" | "last", Attachment | null> | null>(null);
  // Opening the menu clears the selection in some browsers, so it is read first.
  const look = () => {
    const last = getRecentCompletedBlocks(sessionId, 1)[0];
    setFound({
      selection: snapshot("Selected text", getTerminalSelection(sessionId)),
      screen: snapshot("Screen", readViewportText(sessionId)),
      last: last ? commandSnapshot(last) : null,
    });
  };
  const add = (attachment?: Attachment | null) => attachment && onText(attachment);

  return (
    <Menu
      label="Add"
      side="top"
      trigger={
        <button type="button" className="icon-button box-add" data-testid="box-add" aria-label="Add something" title="Add something" onPointerDown={(e) => { look(); keepFocus(e); }} onKeyDown={look}>
          <Plus />
        </button>
      }
    >
      {calls && onSign && <MenuItem icon={SquareSlash} hint="/" onSelect={() => onSign("/")}>A command of {calls}</MenuItem>}
      <MenuItem icon={ImageIcon} onSelect={onImages}>Images</MenuItem>
      {onSign && <MenuItem icon={AtSign} hint="@" onSelect={() => onSign("@")}>A file or a folder</MenuItem>}
      {found?.selection && <MenuItem icon={TextSelect} onSelect={() => add(found.selection)}>Selected text</MenuItem>}
      <MenuItem icon={SquareTerminal} disabled={!found?.last} onSelect={() => add(found?.last)}>Last command and its output</MenuItem>
      <MenuItem icon={Terminal} disabled={!found?.screen} onSelect={() => add(found?.screen)}>What is on screen</MenuItem>
      {onHistory && (
        <>
          <MenuRule />
          <MenuItem icon={History} hint={formatHotkey("ctrl+r")} onSelect={onHistory}>Earlier commands</MenuItem>
        </>
      )}
    </Menu>
  );
});
