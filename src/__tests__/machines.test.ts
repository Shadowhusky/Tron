import { describe, expect, it } from "vitest";
import type { LayoutNode, Tab, TerminalSession } from "../types";
import { assignColours, groupTabs, isHere, isOverSsh, LOCAL_MACHINE, machineKey, nameFromCommand, nameSessions } from "../utils/machines";

const leaf = (sessionId: string, more: Partial<Extract<LayoutNode, { type: "leaf" }>> = {}): LayoutNode => ({ type: "leaf", sessionId, ...more });
const tab = (id: string, root: LayoutNode, title = "Terminal"): Tab => ({ id, title, root, activeSessionId: null });
const session = (id: string, more: Partial<TerminalSession> = {}): [string, TerminalSession] => [id, { id, title: "Terminal", cwd: "/Users/sam/atlas", ...more }];

describe("assignColours", () => {
  it("keeps what was chosen, marks production red and gives the others different colours", () => {
    const colours = assignColours(
      [
        { key: LOCAL_MACHINE, name: "This Mac", kind: "local" },
        { key: "ssh:1", name: "build-box", kind: "ssh" },
        { key: "ssh:2", name: "web production", kind: "ssh" },
        { key: "ssh:3", name: "delivery", kind: "ssh" },
        { key: "ssh:4", name: "staging", kind: "ssh" },
      ],
      { "ssh:4": "blue" },
    );
    expect(colours).toMatchObject({ [LOCAL_MACHINE]: "green", "ssh:2": "red", "ssh:4": "blue" });
    expect(new Set([colours["ssh:1"], colours["ssh:3"], colours["ssh:4"]]).size).toBe(3);
    expect(colours["ssh:3"]).not.toBe("red");
  });
});

describe("groupTabs", () => {
  it("puts this computer first, pages last, and a page with the machine it was opened from", () => {
    const sessions = new Map([session("a"), session("b", { sshProfileId: "1" })]);
    const tabs = [
      tab("1", leaf("p", { contentType: "browser", url: "https://example.org" })),
      tab("2", leaf("b")),
      tab("3", leaf("q", { contentType: "browser", url: "http://localhost:3000", sourceSessionId: "b" })),
      tab("4", leaf("a")),
      tab("5", leaf("s", { contentType: "settings" })),
    ];
    expect(groupTabs(tabs, sessions).map((g) => [g.key, g.tabs.map((t) => t.id)])).toEqual([
      ["local", ["4"]],
      ["ssh:1", ["2", "3"]],
      ["pages", ["1"]],
    ]);
  });
});

describe("a session that the app has on another computer", () => {
  it("is on that one, whoever shows it", () => {
    const there = { inApp: { machine: { key: "ssh:9", name: "pi", colour: "pink" as const } } };
    expect([machineKey(there), isOverSsh(there), isHere(there)]).toEqual(["ssh:9", true, false]);
    expect([machineKey({}), isOverSsh({}), isHere({})]).toEqual([LOCAL_MACHINE, false, true]);
  });
});

describe("names", () => {
  it("numbers sessions on one machine that would read the same", () => {
    const sessions = new Map([session("a"), session("b"), session("c", { cwd: "/Users/sam" })]);
    const names = nameSessions([{ name: "This Mac", tabs: [tab("1", leaf("a")), tab("2", leaf("b")), tab("3", leaf("c"))] }], sessions, () => null);
    expect([...names.values()]).toEqual(["atlas", "atlas 2", "home"]);
    const far = new Map([session("r", { remoteUrl: "http://10.0.0.5:3888" })]);
    expect([...nameSessions([{ name: "build-box", tabs: [tab("1", leaf("r"), "10.0.0.5:3888")] }], far, () => null).values()]).toEqual(["atlas"]);
  });

  it("calls a session of the app what the app calls it, unless somebody has named it here", () => {
    const sessions = new Map([session("a"), session("b"), session("c")]);
    const tabs = [tab("1", leaf("a")), { ...tab("2", leaf("b"), "Release"), titleLocked: true }, tab("3", leaf("c"))];
    const inApp = (id: string) => (id === "c" ? undefined : `${id} in the app`);
    expect([...nameSessions([{ name: "pi", tabs }], sessions, () => null, inApp).values()]).toEqual(["a in the app", "Release", "atlas"]);
  });

  it("leaves looking around out of the name", () => {
    expect(nameFromCommand("npm run dev")).toBe("npm run dev");
    for (const glance of ["cd ~/work", "ls", "git status", " clear "]) expect(nameFromCommand(glance)).toBeNull();
    expect(nameFromCommand("lsof -i :3000")).toBe("lsof -i :3000");
    expect(nameFromCommand(`PATH=/opt/bin:$PATH NAME="a b" npm start`)).toBe("npm start");
    expect(nameFromCommand(`docker compose ${"x".repeat(60)}`)).toHaveLength(33);
  });
});
