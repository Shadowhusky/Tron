import { useLayout } from "../../contexts/LayoutContext";
import type { TerminalSession } from "../../types";
import { lastPart } from "../../utils/folderPath";
import { PaneState } from "./PaneState";

/** What the system says when it has no more terminals to give. */
const TOO_MANY = /forkpty|openpty|ptmx|EMFILE|ENFILE|EAGAIN|temporarily unavailable/i;
const sayWhy = (text: string) => (TOO_MANY.test(text) ? "This computer has no more terminals to give. Close some, then try again." : text);

/** Stands above the last output of a session in which no shell has started. */
export function NoShell({ session: { id, noShell }, tries }: { session: Pick<TerminalSession, "id"> & { noShell: NonNullable<TerminalSession["noShell"]> }; tries: number }) {
  const { restartShell } = useLayout();
  if (noShell.why === "failed") return <PaneState action={{ label: "Try again", run: () => restartShell(id) }}>The shell did not start. {sayWhy(noShell.text)}</PaneState>;
  const { folder, drive, isClosed } = noShell;
  const name = lastPart(folder);
  const says = isClosed
    ? `Tron is not allowed to open the folder “${name}”. This session goes on once it is.`
    : `${drive ? `“${drive}” is not connected.` : `The folder “${name}” is not there.`} This session goes on when it is back.`;
  return (
    <PaneState tries={tries} action={{ label: "Use the home folder", run: () => restartShell(id, true) }}>
      {says}
    </PaneState>
  );
}
