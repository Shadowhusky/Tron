import { describe, expect, it, vi } from "vitest";
import { createIntake } from "../features/terminal/intake";

function terminal(answers: Record<string, { data: string; at: number } | null | Error>) {
  const drawn: string[] = [];
  const asked: (number | null)[] = [];
  const hole = vi.fn(() => drawn.push("[missing]"));
  let answer = () => {};
  const intake = createIntake(
    (data) => drawn.push(data),
    (at) => {
      asked.push(at);
      return new Promise((resolve, reject) => {
        const it = answers[String(at)];
        answer = () => (it instanceof Error ? reject(it) : resolve(it));
        if (at === null) answer();
      });
    },
    hole,
  );
  return { intake, drawn, asked, hole, answer: () => answer() };
}

describe("the output of a terminal", () => {
  it("is drawn as it comes", () => {
    const { intake, drawn } = terminal({});
    intake.take({ data: "a", at: 1 });
    intake.take({ data: "", at: 1 });
    intake.take({ data: "typed by the agent" });
    expect(drawn).toEqual(["a", "typed by the agent"]);
  });

  it("gets what it has missed before anything that came later, and nothing twice", async () => {
    const { intake, drawn, asked, hole, answer } = terminal({ 5: { data: "missed", at: 11 } });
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
    const { intake, drawn, asked, answer } = terminal({ null: { data: "", at: 40 }, 40: { data: "x", at: 41 } });
    await intake.begin();
    const filled = intake.fill();
    answer();
    await filled;
    expect([asked, drawn]).toEqual([[null, 40], ["x"]]);
  });

  it.each([["more was missed than is kept", null], ["the server is an older one", new Error("Unknown channel")]])("shows a hole when %s", async (_, given) => {
    const { intake, drawn, answer } = terminal({ 5: given });
    intake.take({ data: "hello", at: 5 });
    const filled = intake.fill();
    intake.take({ data: "last", at: 900 });
    answer();
    await filled;
    expect(drawn).toEqual(["hello", "[missing]", "last"]);
  });
});
