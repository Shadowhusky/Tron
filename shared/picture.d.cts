/** `text` draws it in an empty terminal of this size. */
export interface Drawing {
  text: string;
  cols: number;
  rows: number;
}

export class Picture {
  constructor(size: { cols: number; rows: number; windows?: number });
  begin(left: string): void;
  goesOn(): void;
  left(): string | null;
  write(data: string): void;
  resize(cols: number, rows: number): void;
  clear(): void;
  take(above?: number): Drawing | null;
  read(count: number, onlyOutput?: boolean): string;
  shows(count: number): string;
  readonly takesPastes: boolean;
  dispose(): void;
}

export function pictureLeft(left: string): Drawing | null;
