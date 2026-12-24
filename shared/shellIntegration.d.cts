type Env = Record<string, string>;
type Launch = { shell: string; args: string[] };
declare const shellIntegration: {
  asWord(text: string, kind: shellIntegration.Kind): string | null;
  detectShell(): Launch;
  integrate(shell: string, args: string[], env: Env, folder: string): { args: string[]; env: Env; tells?: true };
  isPowerShell(shell: string): boolean;
  pickShell(platform: string, preferred: string | undefined, exists: (shell: string) => boolean): Launch;
  shellKind(shell: string): shellIntegration.Kind;
};
declare namespace shellIntegration {
  type Kind = "" | "zsh" | "bash" | "fish" | "pwsh" | "powershell";
}
export = shellIntegration;
