// What an agent's command printed, and the marker that Tron adds behind it to know when it is done.

/** Remove COMPLETE OSC sequences (ESC ] ... BEL|ST), payload included. */
function stripOscSequences(text) {
  return text.replace(/\x1B\][^\x07\x1B]*(?:\x07|\x1B\\)/g, "");
}

/**
 * A shell that breaks its own line at the edge of a narrow terminal prints " \r"
 * there, and zsh then clears the row and prints the next character twice.
 */
const ANSI = "\\x1B\\[[0-9;?]*[a-zA-Z]";
const BREAK = ` \\r(?:${ANSI})*(?:[^\\r\\n\\x1B](?:${ANSI})*\\r)?`;
const GAP = `(?:${ANSI}|${BREAK})*`;
const literal = (text) =>
  [...text].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + GAP).join("");

const ECHOED = new RegExp(
  `(?:;${GAP})?(?: ${GAP})?${literal("printf '\\n__TRON_DONE_")}(?:[a-z0-9]${GAP})+${literal("__%d\\n' $?")}`,
  "g",
);
const HALF_ECHOED = /(?:; ?p?r?i?n?t?f?|; printf .{0,45}|__(?:T|TR|TRO|TRON|TRON_|TRON_D|TRON_DO|TRON_DON|TRON_DONE|TRON_DONE_[a-z0-9]*_{0,2}%?)?)$/;
const GAPS = new RegExp(GAP, "g");

/** Takes the marker that Tron adds to the agent's commands out of what the terminal shows. */
function stripSentinels(text) {
  return text
    .replace(ECHOED, "")
    .replace(/(?:; )?Write-Host ["']__TRON_DONE_[^"']*\$LASTEXITCODE["']/g, "")
    // The newline before it is printf's own. The one after it puts the prompt on a new line.
    .replace(/\n?__TRON_DONE_[a-z0-9]+__(?:\d+|%d)/g, "");
}

/** Whether the text stops inside a marker, so the rest is still to come. */
function endsInsideSentinel(text) {
  return HALF_ECHOED.test(stripSentinels(text.slice(-400)).replace(GAPS, "").slice(-60));
}

/**
 * Extract a command's real output from the raw PTY capture of a sentinel exec.
 *
 * Order matters: complete OSC sequences must go FIRST. The shell integration's
 * TronBlockStart marker embeds the URL-encoded command line, which contains the
 * sentinel VERBATIM (letters/underscores aren't %-encoded). The generic ESC
 * strip below only removes "ESC ]", so without the full-sequence strip the
 * marker payload leaks as plain text and the sentinel cut lands on the marker's
 * copy — before the real output, which is then thrown away entirely (log
 * f62ad06c2b: every quiet one-line command returned only "1337;TronBlockStart;…"
 * and the agent looped re-validating package.json until escalation; commands
 * with \r-progress output survived only because the \r-overwrite pass happened
 * to erase the leaked marker).
 *
 * The cut also requires the sentinel to be followed by exit-code DIGITS — the
 * command echo's copy is followed by "%d", so it can never be mistaken for the
 * printf'd sentinel output when zle redraws didn't erase the echo.
 */
function cleanExecCapture(output, sentinel) {
  let captured = stripOscSequences(output);
  captured = captured.replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "");
  // Handle \r overwrites (keep only text after last \r on each segment)
  captured = captured.replace(/[^\n]*\r(?!\n)/g, "");

  const sentinelEscaped = sentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sentinelOut = captured.match(new RegExp(`${sentinelEscaped}\\d`));
  if (sentinelOut?.index !== undefined) {
    captured = captured.slice(0, sentinelOut.index);
  }

  // Strip the command echo line (first line) which includes the sentinel printf
  const firstNewline = captured.indexOf("\n");
  if (firstNewline >= 0) {
    captured = captured.slice(firstNewline + 1);
  }

  // Strip any remaining sentinel fragments (Unix printf + Windows Write-Host)
  captured = captured.replace(/; printf '\\n__TRON_DONE_[^']*' \$\?/g, "");
  captured = captured.replace(/; printf [^\n]*$/m, "");
  captured = captured.replace(/; Write-Host ["']__TRON_DONE_[^"']*\$LASTEXITCODE["']/g, "");
  captured = captured.replace(/; Write-Host [^\n]*$/m, "");
  captured = captured.replace(/__TRON_DONE_[a-z0-9]+__(?:%d|\d+)?/g, "");
  captured = captured.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  captured = captured.trim();

  if (captured.length > 8000) {
    captured = captured.slice(0, 4000) + "\n...(truncated)...\n" + captured.slice(-4000);
  }
  return captured;
}

const KEPT = 100_000;

/** What a command prints: its beginning and its end. A model reads 8,000 characters of it, however much there is. */
class ExecCapture {
  #marker;
  #reach;
  #recent = "";
  #start = "";
  #end = "";
  #shortened = false;

  constructor(sentinel) {
    // The character after the code shows that all of its digits have arrived.
    this.#marker = new RegExp(`${sentinel}(\\d+)\\D`);
    this.#reach = sentinel.length + 12;
  }

  /** Returns the exit code once the marker behind the command has arrived. */
  add(data) {
    this.#recent = this.#recent.slice(-this.#reach) + data;
    if (this.#start.length < KEPT) this.#start += data;
    else this.#end += data;
    if (this.#end.length > 2 * KEPT) {
      this.#end = this.#end.slice(-KEPT);
      this.#shortened = true;
    }
    const code = this.#marker.exec(this.#recent)?.[1];
    return code === undefined ? null : Number(code);
  }

  get text() {
    return this.#start + (this.#shortened ? "\n" : "") + this.#end;
  }
}

/** The last `lines` lines of a terminal's history as plain text, for the agent. */
function readableHistory(history, lines = 100) {
  if (!history) return "(No terminal output yet)";
  const clean = stripSentinels(
    stripOscSequences(history)
      .replace(/\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g, "")
      .replace(/[^\n]*\r(?!\n)/g, ""),
  ).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  return clean.split("\n").filter((line) => line.trim() !== "").slice(-lines).join("\n") || "(No output)";
}

module.exports = { stripOscSequences, stripSentinels, endsInsideSentinel, cleanExecCapture, ExecCapture, readableHistory };
