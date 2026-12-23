import type { IMarker, Terminal } from "@xterm/xterm";
import { getBlocks, type Block } from "../../services/blocks";
import { isFailure, nextCommandLine } from "../../utils/commandMarks";
import { FAILURE_TICK } from "./theme";

interface Stretch {
  /** The row with the command itself. */
  start: IMarker;
  /** The first row that is not its output. None while it runs. */
  end?: IMarker;
}

/** Which rows of a terminal belong to which command. xterm moves the marks along, and drops them with their rows. */
export function keepCommandLines(term: Terminal, sessionId: string) {
  const stretches = new Map<string, Stretch>();
  const buffer = () => term.buffer.active;
  const blockOf = (id: string) => getBlocks(sessionId).find((block) => block.id === id) ?? null;

  /** The command that a row belongs to, which may be its own row. */
  const at = (row: number): Block | null => {
    let found: string | null = null;
    let from = -1;
    for (const [id, { start, end }] of stretches) {
      if (start.line < 0 || start.line > row || start.line < from) continue;
      from = start.line;
      found = end && end.line <= row ? null : id;
    }
    return found === null ? null : blockOf(found);
  };

  const keeper = {
    /** The shell went on to the next line after the command was typed, so it stands in the row above. */
    begin(id: string) {
      const start = term.registerMarker(-1);
      if (!start) return;
      stretches.set(id, { start });
      start.onDispose(() => stretches.delete(id));
    },
    finish(id: string, exitCode: number) {
      const stretch = stretches.get(id);
      if (!stretch || stretch.start.isDisposed) return;
      // A last line without a line break is output too.
      stretch.end = term.registerMarker(buffer().cursorX > 0 ? 1 : 0);
      if (!isFailure(exitCode)) return;
      term
        .registerDecoration({ marker: stretch.start, width: 1, overviewRulerOptions: { color: FAILURE_TICK, position: "right" } })
        ?.onRender((mark) => mark.classList.add("failed-mark"));
    },
    jump(direction: -1 | 1) {
      const target = nextCommandLine([...stretches.values()].map(({ start }) => start.line), buffer().viewportY, direction);
      if (target !== null) term.scrollToLine(target);
      else if (direction > 0) term.scrollToBottom();
    },
    goTo(id: string) {
      const line = stretches.get(id)?.start.line ?? -1;
      if (line >= 0) term.scrollToLine(line);
    },
    /** The command whose output fills the top of the screen while its own row is further up. */
    reading(): Block | null {
      const top = buffer().viewportY;
      if (buffer().type !== "normal" || top >= buffer().baseY) return null;
      const block = at(top);
      return block && stretches.get(block.id)!.start.line < top ? block : null;
    },
    /** The command at a point of the page. */
    atPoint(x: number, y: number): Block | null {
      const box = term.element?.querySelector(".xterm-screen")?.getBoundingClientRect();
      if (!box || buffer().type !== "normal" || x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
      return at(buffer().viewportY + Math.floor(((y - box.top) / box.height) * term.rows));
    },
    /** Everything it printed that is still there, with long lines in one piece. */
    outputOf(id: string): string {
      const stretch = stretches.get(id);
      if (!stretch) return "";
      const end = stretch.end?.line ?? buffer().baseY + buffer().cursorY + 1;
      const lines: string[] = [];
      for (let row = stretch.start.line + 1; row < end; row++) {
        const line = buffer().getLine(row);
        if (!line) break;
        const text = line.translateToString(!buffer().getLine(row + 1)?.isWrapped);
        if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
        else lines.push(text);
      }
      return lines.join("\n").trimEnd();
    },
  };
  keepers.set(sessionId, keeper);
  return { ...keeper, at, stop: () => void (keepers.get(sessionId) === keeper && keepers.delete(sessionId)) };
}

const keepers = new Map<string, Pick<ReturnType<typeof keepCommandLines>, "atPoint" | "outputOf" | "goTo">>();

export const commandAt = (sessionId: string, x: number, y: number) => keepers.get(sessionId)?.atPoint(x, y) ?? null;
export const outputOf = (sessionId: string, id: string) => keepers.get(sessionId)?.outputOf(id) ?? "";
export const goToCommand = (sessionId: string, id: string) => keepers.get(sessionId)?.goTo(id);
