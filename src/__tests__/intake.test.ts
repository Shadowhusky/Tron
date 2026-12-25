import { describe, expect, it, vi } from "vitest";
import { createIntake } from "../features/terminal/intake";

/** With `drawnTo` the terminal can be drawn anew, up to there. */
function terminal(answers: Record<string, { data: string; at: number } | null | Error>, drawnTo: number | null = null) {
  const drawn: string[] = [];
  const asked: number[] = [];
  const hole = vi.fn<(isSure: boolean) => Promise<number | null>>(async () => {
    drawn.push(drawnTo === null ? "[missing]" : "[anew]");
    return drawnTo;
  });
  let answer = () => {};
  const intake = createIntake(
    ({ data }) => drawn.push(data),
    (at) => {
      asked.push(at);
      return new Promise((resolve, reject) => {
        const it = answers[String(at)];
        answer = () => (it instanceof Error ? reject(it) : resolve(it));
      });
    },
    hole,
  );
  return { intake, drawn, asked, hole, answer: () => answer() };
}

describe("the output of a terminal", () => {
  it("is drawn as it comes, once the terminal is there", () => {
    const { intake, drawn } = terminal({});
    intake.take({ data: "in the picture", at: 14 });
    intake.take({ data: " and behind it", at: 28 });
    expect(drawn).toEqual([]);
    intake.goOn(14);
    expect(drawn.splice(0)).toEqual([" and behind it"]);
    intake.take({ data: "a", at: 1 });
    intake.take({ data: "", at: 1 });
    intake.take({ data: "typed by the agent" });
    expect(drawn).toEqual(["a", "typed by the agent"]);
  });

  it("gets what it has missed before anything that came later, and nothing twice", async () => {
    const { intake, drawn, asked, hole, answer } = terminal({ 5: { data: "missed", at: 11 } });
    intake.goOn(0);
    intake.take({ data: "hello", at: 5 });
    const filled = intake.fill();
    void intake.fill();
    intake.take({ data: "sed", at: 11 });
    intake.take({ data: "later", at: 16 });
    expect(drawn).toEqual(["hello"]);
    answer();
    await filled;
    intake.take({ data: "now", at: 19 });
    expect([drawn, asked, hole.mock.calls.length]).toEqual([["hello", "missed", "later", "now"], [5], 0]);
  });

  it("knows where it stands before anything has come", async () => {
    const { intake, drawn, asked, answer } = terminal({ 40: { data: "x", at: 41 } });
    intake.goOn(40);
    const filled = intake.fill();
    answer();
    await filled;
    expect([asked, drawn]).toEqual([[40], ["x"]]);
  });

  it.each([["up to its last letter", "one two", " two", []], ["but not this", "one", " two", [" two"]]])("goes on behind the history of an older Tron that has %s", (_, history, came, expected) => {
    const { intake, drawn } = terminal({});
    intake.take({ data: came, at: 7 });
    intake.goOnBehind(history);
    expect(drawn).toEqual(expected);
  });

  it("goes on behind a terminal that was drawn anew, because too much was missed", async () => {
    const { intake, drawn, hole, answer } = terminal({ 5: null }, 700);
    intake.goOn(5);
    const filled = intake.fill();
    intake.take({ data: "in the picture", at: 700 });
    intake.take({ data: "later", at: 705 });
    answer();
    await filled;
    expect(drawn).toEqual(["[anew]", "later"]);
    expect(hole).toHaveBeenCalledWith(true);
  });

  it("does not claim that something is missing where nobody counts", async () => {
    const { intake, asked, hole } = terminal({});
    intake.goOn(null);
    intake.take({ data: "from an older Tron" });
    await intake.fill();
    expect(asked).toEqual([]);
    expect(hole).toHaveBeenCalledWith(false);
  });

  it.each([["more was missed than is kept", null], ["the server is an older one", new Error("Unknown channel")]])("shows a hole when %s", async (_, given) => {
    const { intake, drawn, answer } = terminal({ 5: given });
    intake.goOn(0);
    intake.take({ data: "hello", at: 5 });
    const filled = intake.fill();
    intake.take({ data: "last", at: 900 });
    answer();
    await filled;
    expect(drawn).toEqual(["hello", "[missing]", "last"]);
  });
});
