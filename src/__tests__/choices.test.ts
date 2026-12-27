import { describe, expect, it } from "vitest";
import { choicesIn } from "../features/terminal/choices";

const lines = (...rows: string[]) => rows.join("\n");
const YES_NO = [{ number: "1", text: "Yes", more: "" }, { number: "2", text: "No", more: "" }];

describe("the choices that an agent offers", () => {
  it("are read from Claude Code, also where they are wrapped", () => {
    expect(choicesIn(lines(
      "⏺ I will clean up first.", "",
      "────────────────────────────────────────",
      " Bash command", "", "   rm -rf build", "   Remove the build folder", "",
      " Do you want to proceed?",
      " ❯ 1. Yes",
      "   2. Yes, and don't ask again for rm",
      "      commands in /srv/orchard",
      "   3. No", "",
      " Esc to cancel · Tab to amend", "", "",
    ))).toEqual({
      question: "Do you want to proceed?",
      about: "Bash command: rm -rf build Remove the build folder",
      answers: [{ number: "1", text: "Yes", more: "" }, { number: "2", text: "Yes, and don't ask again for rm", more: "commands in /srv/orchard" }, { number: "3", text: "No", more: "" }],
      marked: 0,
    });
  });

  it("are only there while they are on the screen", () => {
    const rows = ["────────", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel", "⏺ Done.", "────────", "❯", "────────"];
    const read = (above?: number) => choicesIn(lines(...rows), above);
    expect(read()).toMatchObject({ question: "Do you want to proceed?", marked: 0 });
    // The question itself may have left a screen with few rows.
    expect(read(2)).toMatchObject({ question: "Do you want to proceed?" });
    for (const above of [3, 6, 9]) expect(read(above)).toBeNull();
    // Only the last rows are read at all, and those above still count.
    const before = Array.from({ length: 50 }, (_, i) => `line ${i}`);
    expect(choicesIn(lines(...before, ...rows), 52)).toMatchObject({ question: "Do you want to proceed?" });
    expect(choicesIn(lines(...before, ...rows), 53)).toBeNull();
  });

  it("are read from its boxes before 2.1", () => {
    expect(choicesIn(lines("╭─ Edit file ─────────────────╮", "│ src/cart.ts                 │", "│                             │", "│ Do you want to make this    │", "│ edit to cart.ts?            │", "│ ❯ 1. Yes                    │", "│   2. No                     │", "╰─────────────────────────────╯")))
      .toEqual({ question: "Do you want to make this edit to cart.ts?", about: "src/cart.ts", answers: YES_NO, marked: 0 });
  });

  it("are read from Codex, without the keys that a phone lacks", () => {
    expect(choicesIn(lines(
      "  Would you like to run the following command?", "", "  $ npm test", "",
      "› 1. Yes, proceed (y)",
      "  2. Yes, and don't ask again for commands that start with `npm test` (p)",
      "  3. No, and tell Codex what to do differently (esc)", "",
      "  Press enter to confirm or esc to cancel",
    ))).toEqual({
      question: "Would you like to run the following command?",
      about: "$ npm test",
      answers: [{ number: "1", text: "Yes, proceed", more: "" }, { number: "2", text: "Yes, and don't ask again for commands that start with `npm test`", more: "" }, { number: "3", text: "No, and tell Codex what to do differently", more: "" }],
      marked: 0,
    });
  });

  it("can have a line that explains each of them", () => {
    expect(choicesIn(lines("Which library should we use?", "", "  1. date-fns", "     Small, one function at a time", "❯ 2. dayjs", "     Looks like Moment", "", "Enter to select · Esc to cancel")))
      .toMatchObject({ answers: [{ number: "1", text: "date-fns", more: "Small, one function at a time" }, { number: "2", text: "dayjs", more: "Looks like Moment" }], marked: 1 });
  });

  it("go on below a line, and end with how to use the keys", () => {
    expect(choicesIn(lines("Shall I write a test for it as well", "", "❯ 1. Yes", "  2. Something else.", "────────", "  3. Talk about it", "", "Enter to select · ↑/↓ to navigate · Esc to cancel")))
      .toEqual({ question: "Shall I write a test for it as well", about: "", answers: [YES_NO[0], { number: "2", text: "Something else.", more: "" }, { number: "3", text: "Talk about it", more: "" }], marked: 0 });
  });

  it.each([
    ["a list in an answer", ["You can do two things:", "", "  1. Rename it", "  2. Leave it"]],
    ["one that has moved up", ["Do you want to proceed?", "❯ 1. Yes", "  2. No", ...Array.from({ length: 8 }, (_, i) => `line ${i}`)]],
    ["several to tick", ["Which ones?", "❯ 1. [ ] The cart", "  2. [x] The checkout"]],
    ["one whose beginning is out of sight", ["❯ 2. Yes, always", "  3. No"]],
    ["a menu without a question", ["❯ 1. Yes", "  2. No"]],
    ["a single answer", ["Go on?", "❯ 1. Yes"]],
    ["nothing", [""]],
  ])("are not %s", (_, rows) => {
    expect(choicesIn(lines(...rows))).toBeNull();
  });
});

it("is the same question wherever its mark is, also below the copies that a console leaves above", () => {
  const draw = (mark: number) => `chose 2

Which library should we use?

 ${mark ? " " : "❯"} 1. date-fns
      One function at a time
 ${mark ? "❯" : " "} 2. dayjs
      Looks like Moment

 Enter to select · Esc to cancel
`;
  const first = choicesIn(draw(0))!;
  expect(first).toMatchObject({ question: "Which library should we use?", about: "", marked: 0 });
  expect(choicesIn(draw(0) + draw(1))).toEqual({ ...first, marked: 1 });
  expect(choicesIn(draw(0) + draw(1) + draw(1))).toEqual({ ...first, marked: 1 });
});
