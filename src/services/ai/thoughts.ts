// Some models write what they think into their answer, between tags. Everywhere else the two are apart.
const NAMES = ["think", "thinking", "thought"];
const OPENING = new RegExp(`^\\s*<(${NAMES.join("|")})>`, "i");
const CLOSING = new RegExp(`</(${NAMES.join("|")})>\\s*`, "i");
const BLOCK = new RegExp(`<(${NAMES.join("|")})>([\\s\\S]*?)(?:</\\1>|$)`, "gi");

const begins = (tag: string, text: string) => NAMES.some((name) => tag.replace("x", name).startsWith(text.toLowerCase()));

/** The end of a text that may be the start of a closing tag, which the next piece will tell. */
function openEnd(text: string): number {
  const at = text.lastIndexOf("<");
  return at >= 0 && begins("</x>", text.slice(at)) ? at : text.length;
}

export interface Piece {
  text: string;
  thinking: string;
}

/** Tells the two apart while they arrive in pieces, wherever a tag is cut. */
export function splitThoughts() {
  let held = "";
  let place: "start" | "thinking" | "answer" = "start";

  const feed = (piece: string): Piece => {
    held += piece;
    if (place === "start") {
      const opening = OPENING.exec(held);
      if (!opening && begins("<x>", held.trimStart())) return { text: "", thinking: "" };
      place = opening ? "thinking" : "answer";
      if (opening) held = held.slice(opening[0].length);
    }
    if (place === "thinking") {
      const closing = CLOSING.exec(held);
      if (!closing) {
        const end = openEnd(held);
        const thinking = held.slice(0, end);
        held = held.slice(end);
        return { text: "", thinking };
      }
      const thinking = held.slice(0, closing.index);
      const text = held.slice(closing.index + closing[0].length);
      held = "";
      place = "answer";
      return { text, thinking };
    }
    const text = held;
    held = "";
    return { text, thinking: "" };
  };
  return feed;
}

/** A whole answer without what the model thought. Where a server swallows the opening tag, everything before the closing one is a thought. */
export function withoutThoughts(answer: string): Piece {
  const closing = CLOSING.exec(answer);
  const whole = closing && !BLOCK.test(answer.slice(0, closing.index)) ? `<${closing[1]}>${answer}` : answer;
  BLOCK.lastIndex = 0;
  const thinking = [...whole.matchAll(BLOCK)].map(([, , thought]) => thought.trim()).filter(Boolean).join("\n\n");
  return { text: whole.replace(BLOCK, "").trim(), thinking };
}
