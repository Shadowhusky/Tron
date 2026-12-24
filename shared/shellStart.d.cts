type Output = { openedAt: number; printedAt: number };

/** `output` of the session, and what its shell says of its prompt, when it is one of this computer. */
export function whenStarted(output?: Output, prompt?: { tells?: boolean; speaks?: boolean }): Promise<void>;
export function atPrompt(output?: Output, prompt?: { tells?: boolean; speaks?: boolean; atPrompt: boolean }): Promise<boolean | null>;
/** Settles once a shell of PowerShell has drawn its prompt. */
export function calm(shell: { onData(listener: (data: string) => void): { dispose(): void } }): Promise<void>;
