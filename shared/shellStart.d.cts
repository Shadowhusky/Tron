type Output = { openedAt: number; printedAt: number };
type Shell = { onData(listener: (data: string) => void): { dispose(): void } };

/** `output` of the session, and what its shell says of its prompt, when it is one of this computer. */
export function whenStarted(output?: Output, prompt?: { tells?: boolean; speaks?: boolean }): Promise<void>;
export function atPrompt(output?: Output, prompt?: { tells?: boolean; speaks?: boolean; atPrompt: boolean }): Promise<boolean | null>;
/** Settles once a shell of PowerShell has drawn its prompt. */
export function calm(shell: Shell): Promise<void>;
/** Types a command into a new shell once that reads. Answers false when it has something else to do. */
export function typeAtPrompt(
  session: { shell: Shell; type(data: string): void; output?: Output; prompt?: { tells?: boolean; speaks?: boolean; atPrompt: boolean; takesPastes?: boolean; powershell?: boolean } },
  command: string,
): Promise<boolean>;
