export const BREATH_MS: number;
export const RETURN_AFTER_MS: number;
export class HandOver {
  constructor(write: (id: string, keys: string) => void);
  type(id: string, keys: string): void;
}
export class TypedWhole {
  mayPass(id: string, shell: object | undefined, keys: string, now?: number): boolean;
}
