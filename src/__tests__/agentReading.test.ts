import { describe, expect, it } from "vitest";
import { excerpt, listing, readingRoom } from "../services/ai/agent/reading";

const file = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`).join("\n") + "\n";

describe("what a model sees of a file", () => {
  it("is all of it when there is room", () => {
    expect(excerpt("a\nb\n", { room: 100 })).toBe("a\nb\n");
    expect(excerpt("", { room: 100 })).toBe("(empty file)");
  });

  it("is both ends of a long one, in whole lines, and how to read what is between", () => {
    const seen = excerpt(file(1000), { room: 60 });
    expect(seen).toBe('line 1\nline 2\nline 3\nline 4\n\n[Lines 5 to 997 of 1,000 are left out. To read them: "offset": 5]\n\nline 998\nline 999\nline 1000');
  });

  it("is what it asked for, and where that ends", () => {
    expect(excerpt(file(9), { offset: 3, limit: 2, room: 100 })).toBe('line 3\nline 4\n\n[Lines 3 to 4 of 9. To read on: "offset": 5]');
    expect(excerpt(file(9), { offset: 8, room: 100 })).toBe("line 8\nline 9\n\n[Lines 8 to 9 of 9.]");
    expect(excerpt(file(9), { offset: -2, room: 100 })).toBe("line 8\nline 9\n\n[Lines 8 to 9 of 9.]");
    expect(excerpt(file(9), { offset: -50, limit: 1, room: 100 })).toBe('line 1\n\n[Lines 1 to 1 of 9. To read on: "offset": 2]');
    expect(excerpt(file(1000), { offset: 5, room: 16 })).toBe('line 5\nline 6\n\n[Lines 5 to 6 of 1,000. To read on: "offset": 7]');
    expect(excerpt(file(2), { limit: 1, room: 100 })).toBe('line 1\n\n[Lines 1 to 1 of 2. To read on: "offset": 2]');
    expect(excerpt(file(2), { offset: 7, room: 100 })).toBe("(The file has only 2 lines.)");
  });

  it("can be read on from there until nothing is missing", () => {
    const text = file(500);
    const seen: string[] = [];
    for (let offset: number | undefined = 1; offset; ) {
      const [part, note]: string[] = excerpt(text, { offset, room: 700 }).split("\n\n[");
      seen.push(part);
      offset = Number(/"offset": (\d+)/.exec(note)?.[1]) || undefined;
    }
    expect(seen.join("\n") + "\n").toBe(text);
  });

  it("is never more than there is room for, also in one endless line", () => {
    const minified = "x".repeat(100_000);
    expect(excerpt(minified, { room: 1000 })).toMatch(/^x{500}\n\n\[99,000 characters are left out\..*\]\n\nx{500}$/);
    expect(excerpt(minified, { offset: 1, room: 1000 })).toMatch(/^x{1000}\n\n\[Line 1 of 1 goes on, too long to show\.\]$/);
  });

  it("grows with the window of the model", () => {
    expect([16_000, 115_000, 448_000, 3_500_000].map(readingRoom)).toEqual([10_000, 11_500, 44_800, 50_000]);
  });
});

describe("what a model sees of a folder", () => {
  it("is every name, or the first of very many", () => {
    expect(listing([])).toBe("(empty folder)");
    expect(listing([{ name: "src", isDirectory: true }, { name: "a.ts", isDirectory: false }])).toBe("[DIR] \tsrc\n[FILE]\ta.ts");
    const many = Array.from({ length: 5000 }, (_, i) => ({ name: `${i}.log`, isDirectory: false }));
    expect(listing(many).split("\n").at(-1)).toMatch(/^\(and 4,600 more\./);
  });
});
