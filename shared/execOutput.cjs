// What an agent's command printed, and how Tron knows that it is done: by the markers its shells print around every
// command, or anywhere else by a marker that it adds behind the command.
const { SessionHistory } = require("./sessionHistory.cjs");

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
  `(?:;${GAP})?(?: ${GAP})?${literal("printf '\\n__TRON_DONE_")}(?:[a-z0-9]${GAP})+${literal("__%d\\n' $")}(?:${literal("?")}|${literal("status")})`,
  "g",
);
const POWERSHELL_ECHOED = new RegExp(`(?:;${GAP})?(?: ${GAP})?${literal("Write-Host")}(?: ${GAP})+"${GAP}${literal("__TRON_DONE_")}(?:${GAP}[^"\\r\\n\\x1B])*${GAP}"`, "g");
const EITHER_ECHOED = new RegExp(`(?:;${GAP})?(?: ${GAP})?${literal('echo "__TRON_DONE_')}(?:[a-z0-9]${GAP})+${literal('__$?"')}`, "g");
const HALF_ECHOED = /(?:; ?p?r?i?n?t?f?|; printf .{0,45}|__(?:T|TR|TRO|TRON|TRON_|TRON_D|TRON_DO|TRON_DON|TRON_DONE|TRON_DONE_[a-z0-9]*_{0,2}%?)?)$/;
const GAPS = new RegExp(GAP, "g");

/** Takes the marker that Tron adds to the agent's commands out of what the terminal shows. */
function stripSentinels(text) {
  return text
    .replace(ECHOED, "")
    .replace(POWERSHELL_ECHOED, "")
    .replace(EITHER_ECHOED, "")
    // The newline before it is printf's own. The one after it puts the prompt on a new line.
    .replace(/\n?__TRON_DONE_[a-z0-9]+__(?:\d+|%d|True|False)/g, "");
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
  let captured = withoutControls(output);

  const sentinelEscaped = sentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sentinelOut = captured.match(new RegExp(`${sentinelEscaped}(?:\\d|True|False)`));
  if (sentinelOut?.index !== undefined) {
    captured = captured.slice(0, sentinelOut.index);
  }

  // Strip the command echo line (first line) which includes the sentinel printf
  const firstNewline = captured.indexOf("\n");
  if (firstNewline >= 0) {
    captured = captured.slice(firstNewline + 1);
  }

  // Strip any remaining sentinel fragments (Unix printf + Windows Write-Host)
  captured = captured.replace(ECHOED, "");
  captured = captured.replace(/; printf [^\n]*$/m, "");
  captured = captured.replace(POWERSHELL_ECHOED, "").replace(EITHER_ECHOED, "");
  captured = captured.replace(/; Write-Host [^\n]*$/m, "");
  captured = captured.replace(/__TRON_DONE_[a-z0-9]+__(?:%d|\d+)?/g, "");
  return forModel(captured);
}

/** The text of an output as somebody reads it: no colours, and only the last state of a line that was drawn over. */
function withoutControls(output) {
  return stripOscSequences(output)
    // Spinners go back to the first column and erase themselves.
    .replace(/\x1B\[1?G/g, "\r")
    .replace(/[^\n]*(?:\r\x1B\[0?K|\x1B\[2K)/g, "")
    .replace(/\x1B(?:\[[0-?]*[ -/]*[@-~]|[ -/]*[0-~])/g, "")
    // A return alone takes nothing away. What is printed after it does.
    .replace(/\r+(?=\n|$)/g, "")
    .replace(/[^\n]*\r/g, "");
}

function forModel(text) {
  const plain = text.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "").trim();
  return plain.length > 8000 ? `${plain.slice(0, 4000)}\n...(truncated)...\n${plain.slice(-4000)}` : plain;
}

const KEPT = 100_000;

/** The beginning and the end of what a command prints. A model reads 8,000 characters of it, however much there is. */
class Excerpt {
  #start = "";
  #end = "";
  #shortened = false;

  add(text) {
    if (this.#start.length < KEPT) this.#start += text;
    else this.#end += text;
    if (this.#end.length > 2 * KEPT) {
      this.#end = this.#end.slice(-KEPT);
      this.#shortened = true;
    }
  }

  get text() {
    return this.#start + (this.#shortened ? "\n" : "") + this.#end;
  }
}

/** Up to the marker that Tron added behind the command. */
class ExecCapture {
  #sentinel;
  #marker;
  #reach;
  #recent = "";
  #excerpt = new Excerpt();

  constructor(sentinel) {
    this.#sentinel = sentinel;
    // The character after the code shows that all of its digits have arrived.
    this.#marker = new RegExp(`${sentinel}(?:(\\d+)|(True|False))\\W`);
    this.#reach = sentinel.length + 12;
  }

  /** Returns the exit code once the marker has arrived. */
  add(data) {
    this.#recent = this.#recent.slice(-this.#reach) + data;
    this.#excerpt.add(data);
    const [, code, word] = this.#marker.exec(this.#recent) ?? [];
    if (word) return word === "True" ? 0 : 1;
    return code === undefined ? null : Number(code);
  }

  get text() {
    return this.#excerpt.text;
  }

  get output() {
    return cleanExecCapture(this.text, this.#sentinel);
  }
}

/** Something waits for input: a program, or a shell inside of the shell. */
const WAITS = 124;
const SHELL_MARKER = /\x1b\]1337;Tron(\w+);?([^\x07]*)\x07/g;
const NOT_READ = /(?:parse|syntax) error|event not found|unexpected/i;

/** Between the markers of a shell of Tron's own, see shellScripts.cjs. Several lines at once can bring several starts. */
class BlockCapture {
  /** Another shell inside of the shell took over. */
  waits = false;
  /** The shell could not read the line and left it where it was. */
  leftBehind = false;
  #whole = new SessionHistory();
  #excerpt = new Excerpt();
  #started = false;
  #code = null;

  /** Returns the exit code once the shell waits at its prompt again. */
  add(data) {
    const text = this.#whole.add(data);
    let from = 0;
    if (text.includes("\x1b]1337;Tron")) {
      for (const { 0: marker, 1: kind, 2: fields, index } of text.matchAll(SHELL_MARKER)) {
        this.#keep(text.slice(from, index + marker.length));
        from = index + marker.length;
        if (kind === "BlockStart") this.#start();
        else if (kind === "BlockEnd") this.#code = Number(fields.split(";")[2]);
        else if (kind === "Refused") this.leftBehind = true;
        if (kind === "Prompt" || kind === "Refused") return this.#result;
      }
    }
    this.#keep(text.slice(from));
    return null;
  }

  get text() {
    return this.#excerpt.text;
  }

  get output() {
    // Before the first start stands only the line itself.
    const text = withoutControls(withoutPromptPadding(this.text));
    return forModel(this.#started ? text : text.slice(text.indexOf("\n") + 1));
  }

  #start() {
    if (!this.#started) this.#excerpt = new Excerpt();
    this.#started = true;
    this.#code = null;
  }

  /** What stands between the end and the prompt belongs to the prompt. */
  #keep(text) {
    if (this.#code === null) this.#excerpt.add(text);
  }

  get #result() {
    if (this.leftBehind) return 1;
    if (this.#code !== null) return this.#code;
    this.waits = this.#started;
    if (this.waits) return WAITS;
    // The shell did not run the line, or bash ran one again that it does not keep twice in its history.
    return NOT_READ.test(this.output) ? 1 : 0;
  }
}

const CONTROLS = "\\x1B\\[[0-?]*[ -/]*[@-~]|\\x1B\\][^\\x07\\x1B]*(?:\\x07|\\x1B\\\\)";

/**
 * Before each prompt zsh and fish print a mark for a last line without a newline, fill the row with spaces and go back
 * (zsh's PROMPT_SP): after such a line, the spaces wrap and the prompt starts on a row of its own; after a whole line,
 * the mark is drawn over. That holds at the width it was printed for only. It comes right before Tron's prompt markers,
 * and the spaces that clear the mark are as many as it is wide.
 */
const PROMPT_PADDING = new RegExp(`(?<! )( +)\\r(?:⏎|¶|\\^J)?( *)\\r((?:${CONTROLS}|[\\r\\n])*\\x1B\\]1337;Tron(?:BlockEnd;|Branch;|Prompt\\x07))`, "g");

/** Where the control sequences that end at `end` begin, however long they are. */
function controlsFrom(text, end) {
  let at = end;
  while (at > 0) {
    const last = text[at - 1];
    let start = -1;
    if (last === "\x07" || (last === "\\" && text[at - 2] === "\x1B")) {
      const close = last === "\x07" ? at - 1 : at - 2;
      start = text.lastIndexOf("\x1B]", close - 2);
      if (start >= 0 && /[\x07\x1B]/.test(text.slice(start + 2, close))) start = -1;
    } else if (last >= "@" && last <= "~") {
      let i = at - 2;
      while (i >= 0 && text[i] >= " " && text[i] <= "?") i--;
      if (i >= 1 && text[i] === "[" && text[i - 1] === "\x1B") start = i - 1;
    }
    if (start < 0) break;
    at = start;
  }
  return at;
}

/** Where the characters printed before `end` in the last `columns` columns of its line begin. */
function printedFrom(text, end, columns) {
  let at = end;
  while (columns > 0) {
    const printed = controlsFrom(text, at);
    if (printed <= 0 || /[\r\n]/.test(text[printed - 1])) break;
    const pair = printed > 1 && /[\uDC00-\uDFFF]/.test(text[printed - 1]);
    at = printed - (pair ? 2 : 1);
    columns -= pair ? 2 : 1;
  }
  return at;
}

/** The text with the padding before each prompt turned into what it showed: a line break after an unfinished line. */
function withoutPromptPadding(text) {
  let out = "";
  let from = 0;
  for (const match of text.matchAll(PROMPT_PADDING)) {
    const mark = Math.max(from, printedFrom(text, match.index, match[2].length));
    const line = controlsFrom(text, mark);
    out += text.slice(from, mark) + (line === 0 || /[\r\n]/.test(text[line - 1]) ? "" : "\r\n");
    from = match.index + match[0].length - match[3].length;
  }
  return out + text.slice(from);
}

/** A terminal's history to draw again, in a terminal of any width. */
function drawableHistory(history) {
  return stripSentinels(withoutPromptPadding(history));
}

/** The last `lines` lines of a terminal's history as plain text, for the agent. */
function readableHistory(history, lines = 100) {
  if (!history) return "(No terminal output yet)";
  const clean = stripSentinels(withoutControls(withoutPromptPadding(history))).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "");
  return clean.split("\n").filter((line) => line.trim() !== "").slice(-lines).join("\n") || "(No output)";
}

module.exports = { stripOscSequences, stripSentinels, endsInsideSentinel, cleanExecCapture, ExecCapture, BlockCapture, WAITS, readableHistory, drawableHistory, withoutPromptPadding };
