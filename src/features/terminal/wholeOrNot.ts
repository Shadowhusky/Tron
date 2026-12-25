/** Shorter pauses than this are part of typing a line. */
export const BREATH_MS = 700;

/**
 * For a page whose own connection comes and goes, what shared/typedWhole.cjs is for whoever holds the shells: a line that
 * began while nobody could take it does not arrive with its second half. Answers whether the next keys may go on.
 */
export function wholeOrNot(now = Date.now) {
  let lostAt = -Infinity;
  return (isCutOff: boolean) => {
    const at = now();
    if (!isCutOff && at - lostAt >= BREATH_MS) return true;
    lostAt = at;
    return false;
  };
}
