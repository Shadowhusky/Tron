import type { Client } from "ssh2";
import type { Disk } from "./disk.cjs";

export class ServerDisk implements Disk {
  constructor(session: { readonly connected: boolean; readonly sshClient: Client; readonly shellThere: { pid: number } | null });
  close(): void;
}
export interface ServerDisk extends Disk {}
