import type { IDisposable, Terminal } from "@xterm/xterm";

/**
 * xterm reads new output in a timer, and a page in the background gets one a second at most. After a key press it
 * reads at once instead. That suits all output: it arrives in small portions, and only drawing waits for the next frame.
 */
export function writeNow(term: Terminal, data: string, done?: () => void) {
  (term as unknown as { _core?: { _writeBuffer?: { handleUserInput?(): void } } })._core?._writeBuffer?.handleUserInput?.();
  term.write(data, done);
}

/** Tells what somebody types from what the terminal answers itself, just before either is sent. */
export const onTyped = (term: Terminal, typed: () => void): IDisposable =>
  (term as unknown as { _core: { coreService: { onUserInput(listener: () => void): IDisposable } } })._core.coreService.onUserInput(typed);

const CONFIRM_EVERY = 5_000;

/**
 * Tells the side with the shell how much of its output has been drawn, so that it can wait when this page falls behind.
 * `at` is the number that came with the output. An older Tron sends none and gets no answer.
 */
export function createConfirmer(send: (at: number) => void) {
  let told: number | null = null;
  return (at: number | undefined) => {
    if (at === undefined) return;
    // A new shell counts from the start again.
    if (told !== null && at >= told && at - told < CONFIRM_EVERY) return;
    told = at;
    send(at);
  };
}
