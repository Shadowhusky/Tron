import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type shellIntegration from "../../shared/shellIntegration.cjs";

const require = createRequire(import.meta.url);
const { lineFor }: typeof import("../../shared/claudeCode.cjs") = require("../../shared/claudeCode.cjs");

const id = "11111111-2222-4333-8444-555555555555";
const goesOn = (typed: string, started?: string, more: { kind?: shellIntegration.Kind; cwd?: string; isKept?: boolean } = {}) =>
  lineFor({ typed, started, id, isKept: true, ...more }, more.kind ?? "zsh")?.line.replace(id, "ID") ?? null;

describe("how Claude Code goes on after a restart", () => {
  it("keeps what holds for the conversation, as it was typed, and asks nothing again", () => {
    for (const [typed, line] of [
      ["claude", "claude --resume ID"],
      ["claude 'fix the login' --model opus", "claude --model opus --resume ID"],
      ["claude --dangerously-skip-permissions \"fix it\"", "claude --dangerously-skip-permissions --resume ID"],
      ["claude --model 'opus[1m]' --add-dir ../a \"../b c\" --verbose", "claude --model 'opus[1m]' --add-dir ../a \"../b c\" --verbose --resume ID"],
      ["claude --effort=high --append-system-prompt \"be $(cat mood)\" hello", "claude --effort=high --append-system-prompt \"be $(cat mood)\" --resume ID"],
      ["CLAUDE_CONFIG_DIR=~/work ~/.local/bin/claude --chrome", "CLAUDE_CONFIG_DIR=~/work ~/.local/bin/claude --chrome --resume ID"],
      ["npx -y @anthropic-ai/claude-code@latest --ide", "npx -y @anthropic-ai/claude-code@latest --ide --resume ID"],
      ["claude --new-option value --verbose", "claude --verbose --resume ID"],
      ["claude --verbose -- --model x", "claude --verbose --resume ID"],
    ]) expect(goesOn(typed), typed).toBe(line);
  });

  it("goes on with this conversation, whichever it was started with", () => {
    for (const typed of ["claude -c --verbose", "claude --resume 22222222-2222-4333-8444-555555555555 --fork-session --verbose", "claude -r --verbose", "claude --session-id 1 --verbose", "claude --from-pr 7 --verbose"]) {
      expect(goesOn(typed), typed).toBe("claude --verbose --resume ID");
    }
    expect(goesOn("claude --model opus", undefined, { isKept: false })).toBe("claude --model opus");
  });

  it("finds its copy of the project again", () => {
    expect(goesOn("claude -w fix-login 'do it'")).toBe("claude -w fix-login --resume ID");
    expect(goesOn("claude --worktree --verbose", undefined, { cwd: "/a/.claude/worktrees/calm-otter/src" })).toBe("claude --verbose --worktree calm-otter --resume ID");
    expect(goesOn("claude -w", undefined, { cwd: "/a" })).toBe("claude --resume ID");
  });

  it("asks the system about an alias or several commands, where the shell may have gone elsewhere", () => {
    expect(goesOn("cc", "claude --dangerously-skip-permissions --model opus[1m] fix it")).toBe("claude --dangerously-skip-permissions --model 'opus[1m]' --resume ID");
    expect(lineFor({ typed: "cd app && claude -c", started: "claude -c", id, isKept: true }, "zsh")).toEqual({ line: `claude --resume ${id}`, isPlain: false });
    expect(lineFor({ typed: "claude -c", started: "claude -c", id, isKept: true }, "zsh")).toEqual({ line: `claude --resume ${id}`, isPlain: true });
    expect(goesOn("fg", "claude --verbose")).toBe("claude --verbose --resume ID");
    // In a sandbox it stays there.
    expect(goesOn("sandbox-exec -f my.sb claude --verbose hello")).toBe("sandbox-exec -f my.sb claude --verbose --resume ID");
    expect(goesOn("safely", undefined)).toBe("safely --resume ID");
    // Where a value could have spaces, nobody knows where it ends. An alias has it anyway.
    expect(goesOn("cc hello", "claude --disallowedTools Bash(rm *) hello")).toBe("cc --resume ID");
    expect(goesOn("A=1 cc")).toBe("A=1 cc --resume ID");
    for (const typed of ["fg", "cd app && claude", "claude | cat", "claude `cat x`", "claude $(cat x)", "claude 'open", ""]) expect(goesOn(typed), typed).toBeNull();
  });

  it("reads what was typed in PowerShell its way", () => {
    expect(goesOn('& "C:\\my tools\\claude.exe" --model opus', undefined, { kind: "pwsh" })).toBe('& "C:\\my tools\\claude.exe" --model opus --resume ID');
    expect(goesOn("claude.cmd --add-dir C:\\a `\"x", undefined, { kind: "powershell" })).toBe('claude.cmd --add-dir C:\\a `"x --resume ID');
  });
});
