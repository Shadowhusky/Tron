import { useEffect } from "react";
import type { CommandAsk, CommandDone } from "../../../shared/tronCommand.cjs";
import { IPC } from "../../constants/ipc";
import { useLayout } from "../../contexts/LayoutContext";
import { useHandler } from "../../hooks/useHandler";
import { requestEditorReveal } from "../../services/editorReveal";
import { nameFromCommand } from "../../utils/machines";
import { sayError } from "../../utils/sayError";
import { dropAsk, hearAsk } from "./asks";

/** Does in the window what the `tron` command may do. Whoever had to be asked has said yes by then. */
export function useTronCommand() {
  const { openFolder, showBeside, closePane } = useLayout();

  const act = async (ask: CommandAsk): Promise<CommandDone> => {
    if (ask.what === "open") {
      const name = ask.name?.trim() || nameFromCommand(ask.command) || ask.command.trim().split("\n")[0].slice(0, 32);
      return { id: await openFolder(ask.id, ask.cwd, name, ask.beside ? "beside" : "below") };
    }
    if (ask.what === "close") await closePane(ask.child, true);
    if (ask.what === "show") {
      showBeside(ask.id, ask);
      if ("file" in ask && ask.line) requestEditorReveal(ask.file, ask.line);
    }
    return {};
  };
  const hear = useHandler(async (ask: CommandAsk) => {
    const answer = await act(ask).catch((error: unknown): CommandDone => ({ refused: sayError(error) }));
    window.electron?.ipcRenderer?.send(IPC.COMMAND_DONE, { id: ask.id, n: ask.n, answer });
  });

  useEffect(() => {
    const ipc = window.electron?.ipcRenderer;
    const stops = [ipc?.on?.(IPC.COMMAND_ASKS, hearAsk), ipc?.on?.(IPC.COMMAND_GONE, dropAsk), ipc?.on?.(IPC.COMMAND_ACTS, hear)];
    return () => stops.forEach((stop) => stop?.());
  }, [hear]);
}
