import { afterEach, describe, expect, it } from "vitest";
import { fileHome } from "../features/files/fileHome";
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
