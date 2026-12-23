export interface Place {
  line: number;
  col?: number;
}

/** How compilers, linters, test runners and people say where in a file something is. All of them follow its name. */
const FORMS = [
  /^:(\d+)(?::(\d+))?(?:-\d+(?::\d+)?)?/, // :12, :12:5, :12-20
  /^\((\d+)(?:,\s?(\d+))?(?:[-,]\s?\d+)*\)/, // (12), (12,5), (12,5-9)
  /^\[(\d+)(?:,\s?(\d+))?\]/, // [12, 5]
  /^#L?(\d+)(?:C(\d+))?(?:-L?\d+(?:C\d+)?)?/, // #L12, #L12C5-L20
  /^["'`]?(?:,|:)? ?(?:on |at )?lines? (\d+)(?:(?:,|:)? ?col(?:umn)? (\d+))?/i, // ", line 12, column 5
  /^ (\d+):(\d+)(?:-\d+)?(?![\w:.])/, // webpack: ./a.ts 12:5-10
];

/** Reads the place at the start of a text, and how long that is. */
export function placeIn(text: string): { place?: Place; length: number } {
  for (const form of FORMS) {
    const found = form.exec(text);
    if (found) return { place: { line: Number(found[1]), ...(found[2] && { col: Number(found[2]) }) }, length: found[0].length };
  }
  return { length: 0 };
}
