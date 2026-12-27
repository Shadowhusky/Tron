export const REPORT: RegExp;
export const TOKEN: string;
export function newToken(): string;
export function withoutToken<T extends Record<string, string | undefined>>(env: T): T;

interface Report {
  pid: number;
  time: number;
  words?: string[];
  folder?: string;
  refused?: boolean;
}
export function readReport(body: string, token: string, now?: number | null): Report | null;
