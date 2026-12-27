import type { Client } from "ssh2";
import type { ServerDisk } from "./serverDisk.cjs";

interface Disposable {
  dispose(): void;
}
export interface SSHConfig {
  host: string;
  port: number;
  username: string;
  authMethod: "password" | "key" | "agent";
  privateKeyPath?: string;
  password?: string;
  passphrase?: string;
  /** Where a new shell begins. Only some can: those that outlive their connection. */
  cwd?: string;
  /** Is set to the one of the computer that has answered. */
  fingerprint?: string;
}
/** `lost`: the connection went, and nobody ended the shell. `goesOn`: it goes on there. */
export interface Ending {
  exitCode: number;
  lost: boolean;
  goesOn: boolean;
}

export class SSHSession {
  readonly pid: number;
  cols: number;
  rows: number;
  readonly connected: boolean;
  readonly isAway: boolean;
  /** For whoever reads along with an agent there. */
  readonly reads: { pid: number; disk: ServerDisk } | null;
  readonly shellThere: { pid: number; tells: boolean } | null;
  readonly loginShell: string | null;
  readonly sshClient: Client;
  connect(
    config: SSHConfig,
    cols: number,
    rows: number,
    more?: { profiles?: { host: string; port: number; fingerprint?: string }[]; keepAs?: string; token?: string },
  ): Promise<{ isNew: boolean; goesOn: boolean }>;
  abandon(): void;
  check(within: number): void;
  onData(listener: (data: string) => void): Disposable;
  onExit(listener: (ending: Ending) => void): Disposable;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  pause(): void;
  resume(): void;
  kill(): void;
  leave(): void;
  exec(command: string, timeout?: number, input?: string | Uint8Array): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  getCwd(): Promise<string | null>;
  getSystemInfo(): Promise<{ platform: string; arch: string; shell: string; release: string }>;
  getCompletions(prefix: string): Promise<string[]>;
  checkCommand(command: string): Promise<boolean | null>;
}
