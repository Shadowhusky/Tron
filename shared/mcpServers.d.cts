type Spec = {
  command?: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
  envFile?: string;
  url?: string;
  headers: Record<string, string>;
  sse?: boolean;
  needs?: string[];
};
type Server = { id: string; name: string; from: string; place: string; spec: Spec; print: string };
declare const servers: {
  readServers(from: { home: string; folder?: string; own?: unknown; env?: Record<string, string | undefined>; parseToml: (text: string) => Promise<any> }): Promise<{ servers: Server[]; unread: string[] }>;
  fromJson(raw: unknown): Spec | null;
  expand(spec: Spec, known: { env: Record<string, string>; home: string; place?: string; secrets?: Record<string, string> }): { spec: Spec; missing: string[]; used: Record<string, string> };
  hide(spec: Spec, change: (secret: string) => string): Spec;
  secretsOf(spec: Spec, env?: Record<string, string>): string[];
  withoutKeys(env: Record<string, string>): Record<string, string>;
  scrub(text: string, secrets: string[]): string;
  exact(spec: Spec): string;
  brief(spec: Spec): string;
  oneLine(text: string, limit: number): string;
};
export = servers;
