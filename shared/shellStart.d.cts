/** `output` of the session, and what its shell says of its prompt, when it is one of this computer. */
export function whenStarted(
  output?: { openedAt: number; printedAt: number },
  prompt?: { tells?: boolean; speaks?: boolean },
): Promise<void>;
