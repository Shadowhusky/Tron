/** What xterm tells a program by itself: where the cursor is, what it can do, that it has the focus. */
// eslint-disable-next-line no-control-regex
const REPLY = /^\x1b(?:\[[?>=]?[\d;]*\$?[cnRIOy]|[\]P])/;

/**
 * Whether something stands at the prompt of the shell already, since a command from the box must not be glued to it:
 * a line that was begun in the terminal, or one that is still open, like a quote without its end.
 */
export function createTypedLine() {
  let line: "empty" | "begun" | "open" = "empty";
  return {
    /** What goes to the terminal as keys. `tells`: the shell reads it, and says when it takes a line. */
    typed(data: string, tells: boolean) {
      if (REPLY.test(data)) return;
      // eslint-disable-next-line no-control-regex
      if (/[\x03\x04]$/.test(data)) line = "empty";
      else if (data.endsWith("\r")) line = tells ? "open" : "empty";
      else if (line === "empty") line = "begun";
    },
    /** The shell runs the line, or shows its prompt again. */
    taken() {
      if (line === "open") line = "empty";
    },
    /** The keys that empty the line, and how long the shell takes over them. */
    clearing(windows: boolean): { keys: string; pause: number } | null {
      if (line === "empty") return null;
      if (line === "open") return { keys: "\x03", pause: 150 };
      // PSReadLine has to see that Esc comes alone. Elsewhere ^U only takes what stands before the caret.
      return windows ? { keys: "\x1b", pause: 50 } : { keys: "\x05\x15", pause: 0 };
    },
  };
}
