export class ProgramSays {
  hear(text: string): boolean;
  readonly said: string | null;
  readonly agent: { working: boolean; needsYou: boolean; title: string } | null;
  note(): string;
}
