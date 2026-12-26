import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sayLimit, untilIs } from "../features/limits/words";

const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(23, 13, 20);

describe("what is said about a limit", () => {
  beforeAll(() => void vi.spyOn(Date.prototype, "toLocaleTimeString").mockImplementation(function (this: Date) {
    return [this.getHours(), this.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");
  }));
  afterAll(() => void vi.restoreAllMocks());
  const say = (kind: string, until: number, who: string | number = "Claude Code", more = {}) => {
    const { name, text, label } = sayLimit({ kind, until, goesOn: false, ...more }, who, NOW);
    return `${name} | ${text} [${label}]`;
  };

  it("tells which one it is, who has stopped and when it is over", () => {
    expect(say("five_hour", at(23, 15))).toBe("5-hour limit reached | Claude Code has stopped until 15:00. [Go on then]");
    expect(say("five_hour", at(24, 0, 30), 3)).toBe("5-hour limit reached | 3 agents have stopped until tomorrow at 00:30. [Go on then]");
    expect(say("seven_day_overage_included", at(27, 9))).toBe("Weekly limit reached | Claude Code has stopped until Sunday at 09:00. [Go on then]");
    expect(say("another", at(30, 9), "Codex")).toBe("Limit of the plan reached | Codex has stopped until 30 December at 09:00. [Go on then]");
  });

  it("says it short beside the name of a session", () => {
    expect([at(23, 15), at(24, 0, 30), at(27, 9), at(30, 9)].map((until) => untilIs(until, NOW))).toEqual(["until 15:00", "until Thu 00:30", "until Sun 09:00", "until 30 Dec"]);
  });

  it("tells what somebody has asked for, and how it went", () => {
    expect(say("five_hour", at(23, 15), 2, { goesOn: true })).toBe("5-hour limit | 2 agents will go on at 15:00. [Don’t]");
    expect(say("seven_day", at(24, 9), "Codex", { goesOn: true })).toBe("Weekly limit | Codex will go on tomorrow at 09:00. [Don’t]");
    expect(say("five_hour", at(23, 13))).toBe("5-hour limit over | Claude Code can go on. [Go on]");
    expect(say("five_hour", at(23, 13), 2)).toBe("5-hour limit over | 2 agents can go on. [Go on]");
    expect(say("five_hour", at(23, 13), "Codex", { goesOn: true })).toBe("5-hour limit | Codex will go on in a moment. [Don’t]");
    expect(say("five_hour", at(23, 13), "Codex", { failed: true })).toBe("5-hour limit over | Codex did not go on. [Try again]");
  });
});
