type OwnKey = { wrapped: string; key: Buffer };
declare class SecretVault {
  constructor(own: OwnKey | null, unwrap: (wrapped: string) => Buffer | Promise<Buffer>);
  readonly seals: boolean;
  locked: boolean;
  seal(text: string): string;
  open(sealed: string): Promise<string>;
  openIn<T>(value: T): Promise<T>;
  sealing: (name: string, value: unknown) => unknown;
}
declare const secrets: {
  Vault: typeof SecretVault;
  isSealed(value: unknown): boolean;
  holdsSecret(value: unknown, like?: (secret: string) => boolean): boolean;
  withoutSealed<T>(value: T): T;
  keepSealed<T>(before: unknown, after: T): T;
};
declare namespace secrets {
  type Vault = SecretVault;
}
export = secrets;
