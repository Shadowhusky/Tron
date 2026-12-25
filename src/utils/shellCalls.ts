export interface Word {
  text: string;
  /** Some of it stands in quotes, so it can be a sentence, or another command. */
  quoted: boolean;
  /** Where it begins in the line. */
  at: number;
}

/** One program with what it gets, as a shell would start it. */
export interface Call {
  words: Word[];
  /** The files that its output replaces. */
  writes: string[];
  /** A text that it reads instead of the keyboard: a here-document. */
  input: string;
  /** What runs before it in the same pipe. */
  before: Call[];
  /** What runs inside of its words: `$(…)`, backquotes and `<(…)`. */
  inside: Call[];
}

const newCall = (before: Call[] = []): Call => ({ words: [], writes: [], input: "", before, inside: [] });

/** What the next word is for, after `>`, `<`, `<<<` and `<<`. */
const TARGETS: Record<string, "writes" | "reads" | "input" | "end"> = { ">": "writes", ">|": "writes", "&>": "writes", "<<<": "input", "<<": "end", "<<-": "end" };

/** The programs that a text starts, with the ones in `$(…)`. It is only good enough to see what they are: nothing is run with it. */
export function callsIn(text: string): Call[] {
  const all: Call[] = [];
  let at = 0;

  function read(end: string): Call[] {
    const here: Call[] = [];
    let call = newCall();
    let word: Word | undefined;
    let target: (typeof TARGETS)[string] | undefined;
    let bodies: { call: Call; end: string }[] = [];

    const write = (letters: string, quoted = false, from = at) => {
      word = { text: (word?.text ?? "") + letters, quoted: quoted || !!word?.quoted, at: word?.at ?? from };
    };
    const endWord = () => {
      if (!word) return;
      if (target === "writes") call.writes.push(word.text);
      else if (target === "input") call.input += word.text;
      else if (target === "end") bodies.push({ call, end: word.text });
      else if (!target) call.words.push(word);
      word = target = undefined;
    };
    const endCall = (pipes = false) => {
      endWord();
      target = undefined;
      const isEmpty = !call.words.length && !call.writes.length && !call.inside.length;
      if (!isEmpty) here.push(call);
      call = newCall(pipes ? (isEmpty ? call.before : [...call.before, call]) : []);
    };
    /** From behind the opening sign to behind the closing one. */
    const nest = (from: number, close: string) => {
      const began = at;
      at = from;
      call.inside.push(...read(close));
      at++;
      write("$()", false, began);
    };
    const isPair = () => text.indexOf("`", at + 1) > 0;

    while (at < text.length && text[at] !== end) {
      const [now, next = ""] = text.slice(at, at + 2);
      const starts = !word;
      if (now === "'") {
        const to = text.indexOf("'", at + 1);
        write(text.slice(at + 1, to < 0 ? undefined : to), true);
        at = to < 0 ? text.length : to + 1;
      } else if (now === '"') {
        write("", true);
        for (at++; at < text.length && text[at] !== '"'; ) {
          if (text[at] === "\\") {
            write(text[at + 1] ?? "");
            at += 2;
          } else if (text.startsWith("$(", at)) nest(at + 2, ")");
          else if (text[at] === "`" && isPair()) nest(at + 1, "`");
          else write(text[at++]);
        }
        at++;
      } else if (now === "\\") {
        // It stays in a word like C:\Users, and goes in `my\ file`.
        if (next && next !== "\n") write(/[\w.-]/.test(next) ? `\\${next}` : next);
        at += 2;
      } else if (next === "(" && (now === "$" || (starts && /[<>]/.test(now)))) nest(at + 2, ")");
      // PowerShell puts what it hands over into brackets.
      else if (now === "(" && starts && call.words.length) nest(at + 1, ")");
      else if (now === "`" && isPair()) nest(at + 1, "`");
      else if (now === "\n") {
        endCall();
        at++;
        for (const { call: reader, end: last } of bodies) {
          const lines = text.slice(at).split("\n");
          const to = lines.findIndex((line) => line.trim() === last);
          reader.input += lines.slice(0, to < 0 ? undefined : to).join("\n");
          at = to < 0 ? text.length : at + lines.slice(0, to + 1).join("\n").length;
        }
        bodies = [];
      } else if (/[><]/.test(now) || (now === "&" && next === ">")) {
        // A number in front says which output.
        if (/^\d+$/.test(word?.text ?? "")) word = undefined;
        endWord();
        const [sign] = /^(?:&?>[>|&]?|<<<|<<-?|<&?)/.exec(text.slice(at, at + 3))!;
        target = TARGETS[sign] ?? "reads";
        at += sign.length;
      } else if (now === "|") {
        endCall(next !== "|");
        at += /[|&]/.test(next) ? 2 : 1;
      } else if (/[;&()]/.test(now) || (/[{}]/.test(now) && starts && /^\s?$/.test(next))) {
        endCall();
        at++;
      } else {
        if (/\s/.test(now)) endWord();
        else write(now);
        at++;
      }
    }
    endCall();
    all.push(...here);
    return here;
  }

  read("");
  return all;
}
