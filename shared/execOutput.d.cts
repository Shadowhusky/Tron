export function stripOscSequences(text: string): string;
export function stripSentinels(text: string): string;
export function endsInsideSentinel(text: string): boolean;
export function cleanExecCapture(output: string, sentinel: string): string;
export function readableHistory(history: string, lines?: number): string;
export function drawableHistory(history: string): string;
export function withoutPromptPadding(text: string): string;
export class ExecCapture {
  constructor(sentinel: string);
  add(data: string): number | null;
  readonly text: string;
}
