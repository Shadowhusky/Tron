import type { Terminal } from "@xterm/xterm";

/**
 * xterm reads new output in a timer, and a page in the background gets one a second at most. After a key press it
 * reads at once instead. That suits all output: it arrives in small portions, and only drawing waits for the next frame.
 */
export function writeNow(term: Terminal, data: string, done?: () => void) {
  (term as unknown as { _core?: { _writeBuffer?: { handleUserInput?(): void } } })._core?._writeBuffer?.handleUserInput?.();
  term.write(data, done);
}
