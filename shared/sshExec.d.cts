import type { Client } from "ssh2";
/** Rejects when the time is up, with what was printed until then in `stdout`. */
export function execOver(client: Client, command: string, timeout?: number, input?: string | Uint8Array): Promise<{ stdout: string; stderr: string; exitCode: number }>;
