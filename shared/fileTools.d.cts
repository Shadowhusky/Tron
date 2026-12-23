interface Reply {
  success: boolean;
  error?: string;
  /** Of a file that was read. */
  content?: string;
  /** Whether a file that was written had been there before. */
  existed?: boolean;
  replacements?: number;
  /** The folder that was listed, in full. */
  path?: string;
  contents?: { name: string; isDirectory: boolean }[];
  results?: { file: string; line: number; content: string }[];
  /** The search ended before it was through. */
  cut?: boolean;
  /** How far each text leads. */
  found?: (Lead | null)[];
  /** The project that files were looked for in, and what was found there. */
  top?: string;
  files?: string[];
}
export interface Lead {
  /** The last folder that the text names, and how much of the text that takes. */
  folder: string;
  used: number;
  /** What is in there and fits the rest: names that the rest begins with, and names that begin like it. */
  names: { name: string; isDirectory: boolean }[];
  /** Nobody has looked in there, because that would make the system ask somebody. */
  shut?: boolean;
}
interface Session {
  exec(command: string, timeout?: number, input?: string | Uint8Array): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}
/** Something without a file at the shell that wants it. `ssh` says that the shell runs at the other end of a connection. */
export interface Pasted {
  bytes?: Uint8Array;
  base64?: string;
  ext?: string;
  name?: string;
  sessionId?: string;
  ssh?: boolean;
}
/** Does one of `CHANNELS`. `sessions` are those over SSH, whose files are at the other end. `onlyThere` never opens one of this computer. */
export function answer(channel: string, data: any, sessions: Map<string, Session>, onlyThere?: boolean): Promise<Reply>;
export function keep(data: Pasted, sessions: Map<string, Session>, onlyThere?: boolean): Promise<string>;
export const CHANNELS: string[];
/** Bytes of the biggest file that opens. */
export const MOST: number;
