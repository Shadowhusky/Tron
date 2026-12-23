// A few things that any file or program can print stop xterm 6.0 for minutes or for good. The terminals of the pages get
// the same treatment in src/features/terminal/sturdy.ts.

/** How large the number in a sequence can be and still make a difference on the screen. xterm counts up to two billion. */
const MOST = {
  cursorForwardTab: ({ cols }) => cols,
  cursorBackwardTab: ({ cols }) => cols,
  insertLines: ({ rows }) => rows,
  deleteLines: ({ rows }) => rows,
  scrollUp: ({ rows }) => rows,
  scrollDown: ({ rows }) => rows,
  repeatPrecedingCharacter: ({ cols, rows }) => cols * rows,
};

function makeSturdy(term) {
  const input = term._core._inputHandler;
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
}

module.exports = { makeSturdy };
