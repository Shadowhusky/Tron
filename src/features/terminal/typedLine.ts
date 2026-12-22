/** What xterm tells a program by itself: where the cursor is, what it can do, that it has the focus. */
// eslint-disable-next-line no-control-regex
const REPLY = /^\x1b(?:\[[?>=]?[\d;]*\$?[cnRIOy]|[\]P])/;

/** So long a shell may take to say that it runs a line. */
const MOMENT = 2000;

/**
 * Whether something stands at the prompt of the shell already, since a command from the box must not be glued to it:
 * a line that was begun in the terminal, or one that is still open, like a quote without its end.
 */
export function createTypedLine() {
  let line: "empty" | "begun" | "open" = "empty";
  let sent = 0;
  return {
    /** What goes to the terminal as keys. `tells`: the shell reads it, and says when it takes a line. */
    typed(data: string, tells: boolean) {
      if (REPLY.test(data)) return;
      // eslint-disable-next-line no-control-regex
      if (/[\x03\x04]$/.test(data)) line = "empty";
      else if (data.endsWith("\r")) {
        line = tells ? "open" : "empty";
        sent = Date.now();
      }
      else if (line === "empty") line = "begun";
    },
    /** The shell runs the line, or shows its prompt again. */
    taken() {
      if (line === "open") line = "empty";
    },
    /** How much longer it can take until it is clear that a line is open, and does not just begin to run. */
    unsure: () => (line === "open" ? Math.max(0, sent + MOMENT - Date.now()) : 0),
    /**
     * The keys that empty the line. Only ^C does that in every shell and with every kind of keys, and it leaves what was
     * begun to be read above. It would end a program, so an answer that was begun is taken back instead.
     */
    clearing(atPrompt: boolean, windows: boolean): string | null {
      if (line === "empty") return null;
      return atPrompt ? "\x03" : windows ? "\x1b" : "\x05\x15";
    },
  };
}
