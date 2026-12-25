import { describe, expect, it } from "vitest";
import { guessAgent, NOTHING, SIGN_OF_LIFE_MS, type Guess, type Sight } from "../features/terminal/agentWatch";
import { asksForYes, detectAgentBrand, spinnerIn } from "../utils/externalAgentStatus";

const lines = (...rows: string[]) => rows.join("\n");
const many = (n: number) => Array.from({ length: n }, (_, i) => `line ${i}`);

describe("the line that moves while an agent works", () => {
  it.each([
    ["Claude Code before 2.1", "✻ Cogitating… (5s · ↑ 2.3k tokens · esc to interrupt)", 5],
    ["the same in a narrow terminal", "✻ Cogitating…\n(1m20s · ↑ 2.3k tokens · esc\n to interrupt)", 80],
    ["Claude Code since 2.1", "✢ Contemplating… ", undefined],
    ["Claude Code with a plan", "✶ Fixing the parser of links… (2m 5s · ↓ 12.5k tokens)", 125],
    ["Codex", "• Working (12s • esc to interrupt)", 12],
    ["Codex, cut off", "• Working (1h 2m 3s • esc to", 3723],
    ["an older Codex", "▌ Thinking", undefined],
  ])("is found for %s", (_, row, seconds) => {
    expect(spinnerIn(lines(...many(30), row, "", "> ", "? for shortcuts"))).toMatchObject({ line: expect.stringContaining(row.split("\n")[0].trim()), ...(seconds && { seconds }) });
  });

  it.each([
    ["a turn that is over", "✻ Crunched for 2s"],
    ["an answer that begins like it", "• Working tree is clean. Nothing to commit."],
    ["a sentence", "Thinking about it, the parser is fine."],
    ["a list", "· Loading the page is slow"],
    ["nothing", ""],
  ])("is not %s", (_, row) => {
    expect(spinnerIn(row)).toBeNull();
  });

  it("is not looked for far above the bottom", () => {
    expect(spinnerIn(lines("✻ Brewing… (3s · esc to interrupt)", ...many(40)))).toBeNull();
  });
});

describe("a question that needs a yes", () => {
  const box = ["╭─ Run command ─────────────────────────────╮", "│ npm test                                  │", "│ Do you want to proceed?                   │", "│ ❯ 1. Yes                                  │", "│   2. Yes, and don't ask again for npm:*   │", "│   3. No                                   │", "╰───────────────────────────────────────────╯", "Esc to cancel · Tab to amend"];

  it("is seen at the bottom of the screen", () => {
    expect(asksForYes(lines(...many(25), ...box), true)).toBe(true);
    expect(asksForYes("Allow Bash(rm -rf /tmp/foo)?", true)).toBe(true);
    expect(asksForYes(lines("Would you like to run the following command?", "  $ npm test", "› 1. Yes, proceed (y)", "  2. No, and tell Codex what to do differently (esc)"), true)).toBe(true);
    expect(asksForYes("Allow command `npm test`? [y/N]", true)).toBe(true);
  });

  it("is not seen again once it has moved up", () => {
    expect(asksForYes(lines(...box, ...many(25)), true)).toBe(false);
    // An installer goes on right below what it has asked.
    expect(asksForYes(lines("Do you want to continue? [Y/n] y", ...many(8)), false)).toBe(false);
  });

  it("needs an agent where it could be anything", () => {
    expect(asksForYes("Overwrite file? [y/N]", false)).toBe(false);
    expect(asksForYes("Overwrite file? [y/N]", true)).toBe(true);
    expect(asksForYes("mkdir: permission denied", true)).toBe(false);
  });
});

describe("which agent a text is from", () => {
  it.each([
    ["✻ Welcome to Claude Code", "claude"],
    ["Claude Code v1.0.42\nclaude-3-5-sonnet · billing", "claude"],
    ["Fable5 │ 5h ◔ 16% │ ses $0.35\n⏵⏵ bypass permissions on (shift+tab to cycle)", "claude"],
    ["OpenAI Codex CLI", "codex"],
    ["aider v0.86.1", "aider"],
    ["see the ancient codex entry", null],
    ["hello claude how are you", null],
  ])("%s", (text, brand) => {
    expect(detectAgentBrand(text)).toBe(brand);
  });
});

describe("whether an agent works, when it does not say so", () => {
  const NOW = 1_000_000;
  const spinner = (seconds: number) => `✻ Brewing… (${seconds}s · esc to interrupt)`;
  const title = (does: Sight["title"]["does"], at = NOW) => ({ does, at });
  const see = (sight: Partial<Sight>, was?: Guess) => guessAgent({ command: "claude", title: title(null, 0), rows: "", now: NOW, ...sight }, was);
  /** Looks twice a second. */
  const watch = (looks: Partial<Sight>[], was?: Guess) => looks.reduce<Guess | undefined>((before, sight, i) => see({ now: NOW + i * 500, ...sight }, before), was)!;

  it("follows its title, which is said again and again while it works", () => {
    expect(see({ title: title("working") })).toMatchObject({ agent: true, works: true });
    expect(see({ title: title("working", NOW - SIGN_OF_LIFE_MS) })).toMatchObject({ works: false });
    expect(see({ title: title("idle"), rows: spinner(3) })).toMatchObject({ agent: true, works: false });
  });

  it("follows the line that moves on its screen", () => {
    expect(watch([{ rows: spinner(3) }, { rows: spinner(4) }])).toMatchObject({ agent: true, works: true, seconds: 4 });
    expect(watch([{}, { rows: spinner(1) }])).toMatchObject({ works: true, seconds: 1 });
    expect(watch([{ rows: spinner(3) }, { rows: spinner(4) }, {}])).toMatchObject({ works: false });
    expect(watch([{ command: "ssh build", rows: lines("Claude Code v2.0", "✶ Brewing…") }, { command: "ssh build", rows: "✻ Brewing…" }])).toMatchObject({ works: true });
    expect(watch([{ command: undefined, rows: lines("OpenAI Codex", "• Working (3s") }, { command: undefined, rows: lines("OpenAI Codex", "• Working (4s") }])).toMatchObject({ works: true, seconds: 4 });
  });

  it("does not take what stood there before for work, also when somebody goes on typing below", () => {
    const left = Array.from({ length: 40 }, (_, i) => ({ command: undefined, rows: lines("Claude Code v2.0", spinner(9), ...many(i / 4)) }));
    for (const upTo of [1, 5, 40]) expect(watch(left.slice(0, upTo))).toMatchObject({ works: false });
    // One that stops in the middle, because it was killed or its connection is gone.
    const working = watch([{ rows: spinner(8) }, { rows: spinner(9) }]);
    expect(see({ now: NOW + 500 + SIGN_OF_LIFE_MS - 1, rows: spinner(9) }, working)).toMatchObject({ works: true });
    expect(see({ now: NOW + 500 + SIGN_OF_LIFE_MS, rows: spinner(9) }, working)).toMatchObject({ works: false });
  });

  it("does not work at the prompt of a shell, whatever is left on the screen", () => {
    expect(watch([{ rows: spinner(3) }, { rows: spinner(4) }, { command: null, rows: spinner(5), title: title("working") }])).toEqual(NOTHING);
  });

  it("is not found in another program that shows such a text", () => {
    const pages = [{ rows: spinner(1) }, { rows: spinner(2) }];
    for (const command of ["less notes.md", "git log", "npm run dev"]) expect(watch(pages.map((page) => ({ ...page, command })))).toMatchObject({ agent: false, works: false });
  });

  it("stays an agent until its command ends, also when its name has left the screen", () => {
    const known = see({ command: "ssh build", rows: "Claude Code v2.0" });
    expect(watch([{ command: "ssh build", rows: "✻ Brewing… " }], known)).toMatchObject({ works: true });
    expect(watch([{ command: "ssh build" }, { command: "ssh build", rows: "✻ Brewing… " }])).toMatchObject({ works: false });
  });

  it("asks also when it offers a choice that is no yes or no", () => {
    const menu = lines("Which library should we use?", "", "❯ 1. date-fns", "  2. dayjs", "", "Enter to select · Esc to cancel");
    expect(see({ rows: menu })).toMatchObject({ works: false, asks: true });
    expect(see({ command: "npm create vite", rows: menu })).toMatchObject({ asks: false });
    expect(see({ rows: lines("You can use one of these:", "  1. date-fns", "  2. dayjs", "", "❯ ") })).toMatchObject({ asks: false });
  });

  it("asks also while its title still says that it works", () => {
    const menu = lines("Do you want to proceed?", "❯ 1. Yes", "  2. No", "", "Esc to cancel");
    expect(see({ title: title("working"), rows: menu })).toMatchObject({ works: false, asks: true });
    expect(see({ title: title("working"), rows: lines(menu, spinner(3)) })).toMatchObject({ works: true, asks: false });
    expect(see({ title: title("working"), rows: lines("These are left:", "  1. The cart", "  2. The checkout") })).toMatchObject({ works: true, asks: false });
  });

  it("asks or works, never both", () => {
    const question = lines("Do you want to proceed?", "❯ 1. Yes", "  2. No");
    expect(see({ rows: question })).toMatchObject({ works: false, asks: true });
    expect(watch([{ rows: question }, { rows: lines(question, "⏺ Bash(npm test)", spinner(1)) }])).toMatchObject({ works: true, asks: false });
  });
});
