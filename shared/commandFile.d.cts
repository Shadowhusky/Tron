/** The program behind `tron`. */
export const COMMAND: string;
export function writeCommand(folder: string, program?: string): void;
export function withCommand(env: Record<string, string>, folder: string): Record<string, string>;
