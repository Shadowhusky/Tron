import type { Terminal } from "@xterm/xterm";

type Size = Pick<Terminal, "cols" | "rows">;
type Act = (params: { params: Int32Array }, ...more: unknown[]) => unknown;
type Read = (data: unknown, result?: boolean) => unknown;
interface Inside {
  _core: { _inputHandler: Record<string, Act> & { _parser: { reset(): void } }; _writeBuffer: { _action: Read } };
}

/** How large the number in a sequence can be and still make a difference on the screen. xterm counts up to two billion. */
const MOST: Record<string, (size: Size) => number> = {
  cursorForwardTab: ({ cols }) => cols,
  cursorBackwardTab: ({ cols }) => cols,
  insertLines: ({ rows }) => rows,
  deleteLines: ({ rows }) => rows,
  scrollUp: ({ rows }) => rows,
  scrollDown: ({ rows }) => rows,
  repeatPrecedingCharacter: ({ cols, rows }) => cols * rows,
};

/**
 * A few things that any file or program can print stop xterm 6.0 for minutes or for good. The process that holds the
 * shells reads along with the same treatment, see shared/sturdy.cjs.
 */
export function makeSturdy(term: Terminal) {
  const { _inputHandler: input, _writeBuffer: queue } = (term as unknown as Inside)._core;
  for (const [name, most] of Object.entries(MOST)) {
    const act = input[name].bind(input);
    input[name] = (params) => {
      params.params[0] = Math.min(params.params[0], most(term));
      return act(params);
    };
  }
  const erase = input.eraseInDisplay.bind(input);
  input.eraseInDisplay = (params, ...more) => {
    // Up to the last cell of the last row is everything. xterm would look for a row below that one, and fail.
    const { cursorX, cursorY } = term.buffer.active;
    if (params.params[0] === 1 && cursorX >= term.cols - 1 && cursorY === term.rows - 1) params.params[0] = 2;
    return erase(params, ...more);
  };
  // After an error nothing would get through the queue any more, and the next letter would belong to what failed.
  const read = queue._action;
  queue._action = (data, result) => {
    try {
      return read(data, result);
    } catch (error) {
      input._parser.reset();
      console.error("[Terminal] Some output could not be read:", error);
    }
  };
}
