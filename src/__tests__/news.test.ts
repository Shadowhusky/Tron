import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppSession } from "../services/appSessions";

let shared: AppSession[] = [];
let hears = () => {};
vi.mock("../services/appSessions", () => ({ appSessions: () => shared, watchAppSessions: (then: () => void) => ((hears = then), () => {}) }));

const page = { isInFront: true, kept: null as string | null, asked: [] as string[] };
const events: Record<string, () => void> = {};
const listen = (name: string, then: () => void) => void (events[name] = then);

/** The page as it is after it was loaded. */
async function load() {
  vi.resetModules();
  vi.stubGlobal("window", { addEventListener: listen, electron: { ipcRenderer: { invoke: async (channel: string, { sessionId }: { sessionId: string }) => void page.asked.push(`${channel} ${sessionId}`) } } });
  vi.stubGlobal("document", { addEventListener: listen, hasFocus: () => page.isInFront, hidden: false });
  vi.stubGlobal("navigator", { maxTouchPoints: 0, userAgent: "" });
  vi.stubGlobal("localStorage", { getItem: () => page.kept, setItem: (_: string, value: string) => void (page.kept = value) });
  const news = await import("../services/news");
  news.showsNow(new Set());
  return news;
}
const kept = () => JSON.parse(page.kept ?? "[]") as string[];
const session = (id: string, more: Partial<AppSession> = {}): AppSession => ({ id, name: id, ...more });

beforeEach(() => {
  shared = [];
  Object.assign(page, { isInFront: true, kept: null, asked: [] });
});

describe("what nobody has seen yet", () => {
  it("is kept until its session is on the screen of somebody who is there, also over a restart", async () => {
    let news = await load();
    news.showsNow(new Set(["a"]));
    news.addNews("a");
    news.addNews("b");
    expect(kept()).toEqual(["b"]);
    page.isInFront = false;
    news.addNews("a");
    news = await load();
    news.showsNow(new Set(["a"]));
    expect(kept()).toEqual(["b", "a"]);
    page.isInFront = true;
    events.focus();
    expect(kept()).toEqual(["b"]);
    news.showsNow(new Set(["b"]));
    expect(kept()).toEqual([]);
  });

  it("stays in the list when it is of another tab of this browser", async () => {
    const news = await load();
    news.addNews("a");
    page.kept = JSON.stringify([...kept(), "theirs"]);
    news.addNews("b");
    news.hasSeen("a");
    expect(kept()).toEqual(["theirs", "b"]);
  });

  it("is what the app says for its sessions, and the app hears what was seen here", async () => {
    const news = await load();
    shared = [session("a", { isNew: true }), session("b")];
    hears();
    news.addNews("b");
    expect(kept()).toEqual([]);
    expect(page.asked).toEqual([]);
    news.showsNow(new Set(["a", "b"]));
    expect(page.asked).toEqual(["app.seen a"]);
  });

  it("is gone once a device has shown it", async () => {
    const news = await load();
    news.addNews("a");
    news.hasSeen("a");
    news.hasSeen("b");
    expect(kept()).toEqual([]);
  });
});

describe("the next session", () => {
  it("is one that needs somebody, or else one with something new, from here on and around", async () => {
    const { nextCalling } = await load();
    const next = (from: string | null, needs: string, isNew: string) => nextCalling(["a", "b", "c", "d"], from, (id) => needs.includes(id), (id) => isNew.includes(id));
    expect(next("b", "ad", "c")).toBe("d");
    expect(next("d", "ad", "c")).toBe("a");
    expect(next("b", "b", "ac")).toBe("c");
    expect(next("c", "", "ac")).toBe("a");
    expect(next(null, "", "ac")).toBe("a");
    expect(next("a", "a", "a")).toBeUndefined();
  });
});
