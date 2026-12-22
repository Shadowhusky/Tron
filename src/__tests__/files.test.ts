import { afterEach, describe, expect, it } from "vitest";
import { fileHome, isNear } from "../features/files/fileHome";
import { differences } from "../features/files/differences";
import { readText, writeText } from "../features/files/fileText";
import { dropDraft, getDraft, keepDraft, unsavedChanges } from "../services/drafts";

const sessions = new Map([
  ["here", {}],
  ["atlas", { remoteUrl: "http://atlas:3888" }],
  ["web", { sshProfileId: "web-1" }],
]);

describe("fileHome", () => {
  it("finds the machine through the session a file was opened from", () => {
    expect(fileHome(undefined, "here", sessions)).toEqual({ is: "here" });
    expect(fileHome(undefined, "atlas", sessions)).toEqual({ is: "away", sessionId: "atlas", ssh: false });
    expect(fileHome(undefined, "web", sessions)).toEqual({ is: "away", sessionId: "web", ssh: true });
  });

  it("goes through any other session on the same machine once that one is gone", () => {
    expect(fileHome("remote:http://atlas:3888", "closed", sessions)).toEqual({ is: "away", sessionId: "atlas", ssh: false });
    expect(fileHome("ssh:web-1", "closed", sessions)).toEqual({ is: "away", sessionId: "web", ssh: true });
    expect(fileHome("local", "closed", sessions)).toEqual({ is: "here" });
  });

  it("does not wait for a session that lost its connection when another one has it", () => {
    const disconnected = { error: "gone", connecting: false, manualOnly: false };
    const both = new Map([["old", { sshProfileId: "web-1", disconnected }], ["new", { sshProfileId: "web-1" }]]);
    expect(fileHome("ssh:web-1", "old", both)).toMatchObject({ sessionId: "new" });
    expect(fileHome("ssh:web-1", "old", new Map([...both].slice(0, 1)))).toEqual({ is: "lost" });
  });

  it("never falls back to this computer", () => {
    expect(fileHome("remote:http://atlas:3888", "atlas", new Map([["here", {}]]))).toEqual({ is: "lost" });
    expect(fileHome("ssh:other", "closed", sessions)).toEqual({ is: "lost" });
    expect(fileHome(undefined, "closed", sessions)).toEqual({ is: "lost" });
  });
});

describe("what can change a file", () => {
  it("is a program on the same computer, through whichever session", () => {
    const all = new Map([...sessions, ["web too", { sshProfileId: "web-1" }]]);
    const near = (home: Parameters<typeof isNear>[0]) => [...all.keys(), "closed"].filter((id) => isNear(home, id, all));
    expect(near({ is: "here" })).toEqual(["here"]);
    expect(near({ is: "away", sessionId: "web", ssh: true })).toEqual(["web", "web too"]);
    expect(near({ is: "away", sessionId: "atlas", ssh: false })).toEqual(["atlas"]);
    expect(near({ is: "lost" })).toEqual([]);
  });
});

describe("file text", () => {
  it("keeps the line ends a file came with", () => {
    const windows = readText("a\r\nb\r\n")!;
    expect(windows.text).toBe("a\nb\n");
    expect(writeText({ ...windows, text: "a\nb\nc\n" })).toBe("a\r\nb\r\nc\r\n");
    expect(writeText(readText("a\nb")!)).toBe("a\nb");
  });

  it("refuses what would be damaged by saving it as text", () => {
    expect(readText("PNG\0\0")).toBeNull();
    expect(readText("caf\uFFFD")).toBeNull();
  });
});

describe("unsaved changes", () => {
  afterEach(() => ["a", "b"].forEach(dropDraft));
  const file = { text: "new", saved: "old", eol: "\n" } as const;

  it("keeps text until it is saved", () => {
    keepDraft("a", "/srv/app.ts", file);
    expect(getDraft("a")?.text).toBe("new");
    expect(unsavedChanges(["a", "x"])).toBe("Changes in app.ts are not saved.");
    keepDraft("b", "/srv/b.ts", file);
    expect(unsavedChanges()).toBe("Changes in 2 files are not saved.");
    keepDraft("a", "/srv/app.ts", { ...file, saved: "new" });
    expect(unsavedChanges(["a"])).toBeNull();
  });
});

describe("differences", () => {
  const put = (before: string, after: string) => {
    const changes = differences(before, after);
    let text = before;
    for (const { from, to, insert } of [...changes].reverse()) text = text.slice(0, from) + insert + text.slice(to);
    expect(text).toBe(after);
    return changes;
  };

  it("touches each place on its own", () => {
    const before = "import a\n\nfunction one() {\n  return 1\n}\n\nfunction two() {\n  return 2\n}\n";
    const after = "// new\nimport a\n\nfunction one() {\n  return 1\n}\n\nfunction two() {\n  return 22\n}\n// end\n";
    expect(put(before, after)).toEqual([
      { from: 0, to: 0, insert: "// new\n" },
      { from: before.indexOf("2\n}") + 1, to: before.indexOf("2\n}") + 1, insert: "2" },
      { from: before.length, to: before.length, insert: "// end\n" },
    ]);
  });

  it("finds its way in any two texts", () => {
    expect(put("same\n", "same\n")).toEqual([]);
    expect(put("", "new")).toEqual([{ from: 0, to: 0, insert: "new" }]);
    expect(put("old", "")).toEqual([{ from: 0, to: 3, insert: "" }]);
    expect(put("a\nb", "a\nb\n")).toHaveLength(1);
    let seed = 7;
    const next = (most: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % most;
    for (let round = 0; round < 400; round++) {
      const text = () => Array.from({ length: next(14) }, () => "abcdefg"[next(7)].repeat(1 + next(3)) + (next(9) ? "\n" : "")).join("");
      put(text(), text());
    }
  });

  it("does not take long for a large file", () => {
    const line = (i: number) => `  "key ${i}": ${i % 97},\n`;
    const before = Array.from({ length: 60_000 }, (_, i) => line(i)).join("");
    const after = before.replaceAll('"key 5', '"key five ');
    const from = performance.now();
    put(before, after);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});
