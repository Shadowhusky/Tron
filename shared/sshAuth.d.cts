import type { ConnectConfig } from "ssh2";

interface Chosen {
  authMethod: "password" | "key" | "agent";
  host: string;
  username: string;
  password?: string;
  privateKeyPath?: string;
  passphrase?: string;
}

/** `whyNot` gives null for an error that does not end the attempt, or one that says more. */
export function waysIn(chosen: Chosen): Promise<{ options: Partial<ConnectConfig>; whyNot(error: Error): Error | null }>;
export function tryToSignIn(
  config: Chosen & { port?: number },
  trust: { options: Pick<ConnectConfig, "hostVerifier">; error(): string | null },
): Promise<{ success: boolean; error?: string }>;
export function agentInConfig(text: string, host: string): string | null;
