type Env = Record<string, string>;
type Launch = { shell: string; args: string[] };
declare const shellIntegration: {
  detectShell(): Launch;
  integrate(shell: string, args: string[], env: Env, folder: string): { args: string[]; env: Env; tells?: true };
  isPowerShell(shell: string): boolean;
  pickShell(platform: string, preferred: string | undefined, exists: (shell: string) => boolean): Launch;
  shellKind(shell: string): "" | "zsh" | "bash" | "fish" | "pwsh" | "powershell";
};
export = shellIntegration;
