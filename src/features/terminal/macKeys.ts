/** Signs that a keyboard may have only behind ⌥: # on a British one, and @ [ ] { } | \ ~ on most others in Europe. */
const SIGN = /^[!-/:-@[-`{-~]$/;

type Pressed = Pick<KeyboardEvent, "key" | "altKey" | "metaKey" | "ctrlKey" | "shiftKey">;

/**
 * What a key with ⌥ or ⌘ types into a terminal on a Mac. Null leaves it to xterm, for which ⌥ makes shortcuts of the
 * shell, and an empty text to the system, which waits for the letter that belongs to an accent.
 */
export function macKey(e: Pressed, { fullScreen, composes }: { fullScreen: boolean; composes: boolean }): string | null {
  if (e.ctrlKey) return null;
  if (e.altKey && !e.metaKey) return SIGN.test(e.key) ? e.key : e.key === "Dead" && composes ? "" : null;
  if (!e.metaKey || e.altKey || e.shiftKey) return null;
  // ^A counts a number up in vim, so programs with a screen of their own get Home and End.
  if (e.key === "ArrowLeft") return fullScreen ? "\x1b[H" : "\x01";
  if (e.key === "ArrowRight") return fullScreen ? "\x1b[F" : "\x05";
  return e.key === "Backspace" ? "\x15" : null;
}

type Keyboard = { getLayoutMap?: () => Promise<Map<string, string>> };
let composing = false;

/** A keyboard that has [ only behind ⌥ has ~ there as well, as an accent for the next letter. */
export const keyboardComposes = () => composing;

export async function readKeyboard() {
  const keyboard = (navigator as Navigator & { keyboard?: Keyboard }).keyboard;
  const layout = await keyboard?.getLayoutMap?.().catch(() => null);
  if (layout) composing = ![...layout.values()].includes("[");
}
