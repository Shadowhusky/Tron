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
}
interface Session {
  exec(command: string, timeout?: number, input?: string): Promise<{ stdout: string; stderr: string; exitCode: number }>;
}
/** Does one of `CHANNELS`. `sessions` are those over SSH, whose files are at the other end. `onlyThere` never opens one of this computer. */
export function answer(channel: string, data: any, sessions: Map<string, Session>, onlyThere?: boolean): Promise<Reply>;
export const CHANNELS: string[];
/** Bytes of the biggest file that opens. */
export const MOST: number;
