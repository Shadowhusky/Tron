import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { change, type Draft } from "../features/connect/draft";
import { explain } from "../features/connect/explain";
import { parseTarget } from "../features/connect/target";
import { probeServer } from "../services/probeServer";
import { codeInAddress, describeBrowser, explainRefusal, readCode, showCode, SignInNeeded, waitsBriefly } from "../services/signIn";
import { lastHere } from "../utils/lastHere";

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1";
const MAC_SAFARI = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15";
const PIXEL = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const GALAXY_TAB = "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const EDGE = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";
const FIREFOX = "Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0";

describe("what a browser is called in the list of devices", () => {
  it("names phones and tablets, and an iPad that says it is a Mac", () => {
    expect(describeBrowser({ userAgent: IPHONE, maxTouchPoints: 5 })).toEqual({ name: "iPhone", kind: "phone" });
    expect(describeBrowser({ userAgent: MAC_SAFARI, maxTouchPoints: 5 })).toEqual({ name: "iPad", kind: "tablet" });
    expect(describeBrowser({ userAgent: PIXEL, maxTouchPoints: 5 })).toEqual({ name: "Android phone", kind: "phone" });
    expect(describeBrowser({ userAgent: GALAXY_TAB, maxTouchPoints: 5 })).toEqual({ name: "Android tablet", kind: "tablet" });
  });

  it("names a computer by its browser and system", () => {
    expect(describeBrowser({ userAgent: MAC_SAFARI, maxTouchPoints: 0 }).name).toBe("Safari on a Mac");
    expect(describeBrowser({ userAgent: EDGE, maxTouchPoints: 0 }).name).toBe("Edge on Windows");
    expect(describeBrowser({ userAgent: FIREFOX, maxTouchPoints: 0 }).name).toBe("Firefox on Linux");
    expect(describeBrowser({ userAgent: "curl/8.7.1", maxTouchPoints: 0 })).toEqual({ name: "A browser", kind: "computer" });
  });
});

describe("the code", () => {
  it("is read however it was typed or pasted", () => {
    expect(readCode("k7qm 3xrp")).toBe("K7QM3XRP");
    expect(readCode("K7QM-3XRP-and more")).toBe("K7QM3XRP");
    expect(readCode("http://192.168.1.20:3888/#K7QM3XRP")).toBe("K7QM3XRP");
    expect(showCode("K7QM3XRP")).toBe("K7QM 3XRP");
    expect(showCode("K7QM")).toBe("K7QM");
    expect(showCode("K7QM3")).toBe("K7QM 3");
  });

  it("is taken from an address only when that is all that follows the #", () => {
    expect(codeInAddress("#K7QM3XRP")).toBe("K7QM3XRP");
    expect(codeInAddress("#k7qm-3xrp")).toBe("K7QM3XRP");
    expect(codeInAddress("#K7QM%203XRP")).toBe("K7QM3XRP");
    expect(codeInAddress("#/settings")).toBe("");
    expect(codeInAddress("#K7QM3XRP9")).toBe("");
    expect(codeInAddress("")).toBe("");
  });

  it("comes with a link into the connect form, and nothing else of the link does", () => {
    expect(parseTarget("http://192.168.1.20:3888/#K7QM3XRP")).toEqual({ kind: "tron", url: "http://192.168.1.20:3888", code: "K7QM3XRP" });
    expect(parseTarget("http://192.168.1.20:3888/#/somewhere")).toEqual({
      kind: "tron",
      url: "http://192.168.1.20:3888",
      note: "Only the address is used.",
    });
  });
});

describe("the connect form for another Tron", () => {
  const draft = { via: "tron", url: "http://office-mac.local:3888", code: "K7QM3XRP", asks: "code" } as Draft;

  it("forgets the code when the link changes", () => {
    expect(change(draft, { name: "Office" })).toMatchObject({ code: "K7QM3XRP", asks: "code" });
    expect(change(draft, { url: "http://other:3888" })).toMatchObject({ code: "", asks: undefined });
  });

  it("asks for the code, and says where it is found", () => {
    const failure = explain(new SignInNeeded({ host: "office-mac", needs: "code" }), draft);
    expect(failure).toEqual({
      text: "office-mac asks for a code. Open Settings there, then Remote access, and press Add a device.",
      need: "code",
      changes: { asks: "code" },
    });
    expect(explain(new SignInNeeded({ needs: "code", app: false }), draft).text).toMatch(/npm run pair/);
    expect(explain(new SignInNeeded({ host: "gate", needs: "password" }), draft).changes).toEqual({ asks: "password" });
  });

  it("empties a code that has run out, and keeps a wrong one to correct", () => {
    const gone = explain(new SignInNeeded({ host: "office-mac", needs: "code" }, { why: "gone" }), draft);
    expect(gone).toMatchObject({ text: "That code has run out. Make a new one.", changes: { asks: "code", code: "" } });
    const wrong = explain(new SignInNeeded({ host: "office-mac", needs: "code" }, { why: "wrong" }), draft);
    expect(wrong).toMatchObject({ text: "That is not the code.", changes: { asks: "code" } });
  });
});

describe("a code typed just after a wrong one", () => {
  /** A Tron that asks for a moment after a wrong code, as many times as `slow` says. */
  function tronThatAsksToWait(slow: number[]) {
    const codes: string[] = [];
    class Socket {
      onmessage: ((event: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        queueMicrotask(() => this.say({ type: "signin", host: "office-mac", needs: "code", app: true }));
      }
      say(message: object) {
        this.onmessage?.({ data: JSON.stringify(message) });
      }
      send(raw: string) {
        const message = JSON.parse(raw);
        if (message.type === "ping") return queueMicrotask(() => this.say({ type: "pong" }));
        codes.push(message.code);
        const wait = slow.shift();
        queueMicrotask(() => this.say(wait ? { type: "refused", why: "slow", wait } : { type: "mode", mode: "local", host: "office-mac", token: "T" }));
      }
      close() {}
    }
    vi.stubGlobal("WebSocket", Socket);
    vi.stubGlobal("window", {});
    return codes;
  }
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("waits the moment out and goes again by itself", async () => {
    const codes = tronThatAsksToWait([1]);
    const probe = probeServer("http://office-mac.local:3888", undefined, { code: "K7QM3XRP" });
    await vi.advanceTimersByTimeAsync(999);
    expect(codes).toEqual(["K7QM3XRP"]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(probe).resolves.toMatchObject({ host: "office-mac", token: "T" });
    expect(codes).toEqual(["K7QM3XRP", "K7QM3XRP"]);
  });

  it("says how long to wait only after several wrong codes, or when it is asked to wait twice", async () => {
    expect([1, 4, 5].map((wait) => waitsBriefly({ why: "slow", wait }))).toEqual([true, true, false]);
    expect(waitsBriefly({ why: "wrong" })).toBe(false);
    expect(explainRefusal({ why: "slow", wait: 8 }, "code")).toBe("Too many tries. Wait 8 seconds, then try again.");

    tronThatAsksToWait([2, 2]);
    const probe = probeServer("http://office-mac.local:3888", undefined, { code: "K7QM3XRP" });
    const refused = expect(probe).rejects.toMatchObject({ refusal: { why: "slow", wait: 2 } });
    await vi.advanceTimersByTimeAsync(2000);
    await refused;
  });
});

describe("when a device was last here", () => {
  const now = new Date(2026, 11, 21, 15, 0).getTime();
  it("says it in words", () => {
    expect(lastHere(now - 20_000, now)).toBe("A moment ago");
    expect(lastHere(now - 60_000, now)).toBe("A minute ago");
    expect(lastHere(now - 25 * 60_000, now)).toBe("25 minutes ago");
    expect(lastHere(new Date(2026, 11, 21, 9, 0).getTime(), now)).toBe("Today");
    expect(lastHere(new Date(2026, 11, 20, 23, 0).getTime(), now)).toBe("Yesterday");
    expect(lastHere(new Date(2026, 11, 18, 12, 0).getTime(), now)).toBe("3 days ago");
    expect(lastHere(new Date(2026, 10, 2, 12, 0).getTime(), now)).not.toMatch(/ago|2026/);
    expect(lastHere(new Date(2025, 10, 2, 12, 0).getTime(), now)).toMatch(/2025/);
  });
});

class MemoryStorage {
  #items = new Map<string, string>();
  getItem = (key: string) => this.#items.get(key) ?? null;
  setItem = (key: string, value: string) => void this.#items.set(key, String(value));
  removeItem = (key: string) => void this.#items.delete(key);
  keys = () => [...this.#items.keys()];
}

describe("pages of one browser", () => {
  let shared: MemoryStorage;
  /** A tab, loaded again when it is given its own storage from before. */
  const openTab = async (own = new MemoryStorage()) => {
    vi.resetModules();
    vi.stubGlobal("sessionStorage", own);
    const page = await import("../services/page");
    return { ...page, own };
  };

  beforeEach(() => {
    shared = new MemoryStorage();
    // Object.keys(localStorage) lists what is stored, as it does in a browser.
    vi.stubGlobal("localStorage", new Proxy(shared, { ownKeys: () => shared.keys(), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }));
    vi.stubGlobal("window", { addEventListener: () => {} });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a layout for each tab, and knows the sessions of the others", async () => {
    const first = await openTab();
    expect(first.settlePage("a")).toBe(true);
    shared.setItem(first.layoutKey(), '{"sessions":["s-1"]}');
    const second = await openTab();
    expect(second.settlePage("b")).toBe(true);
    shared.setItem(second.layoutKey(), '{"sessions":["s-2"]}');

    expect(first.layoutKey()).toBe("tron_layout_v1:a");
    expect(second.layoutKey()).toBe("tron_layout_v1:b");
    const elsewhere = second.otherTabs();
    expect(elsewhere("s-1")).toBe(true);
    expect(elsewhere("s-2")).toBe(false);
  });

  it("moves the one layout of older versions to the first page, once", async () => {
    shared.setItem("tron_layout_v1", "before");
    const tab = await openTab();
    tab.settlePage("a");
    expect(shared.getItem("tron_layout_v1:a")).toBe("before");
    expect(shared.getItem("tron_layout_v1")).toBeNull();
  });

  it("keeps the layouts of the last five tabs", async () => {
    for (const name of ["a", "b", "c", "d", "e", "f"]) {
      const tab = await openTab();
      tab.settlePage(name);
      shared.setItem(tab.layoutKey(), name);
    }
    const last = await openTab();
    last.settlePage("g");
    expect(shared.keys().filter((key) => key.startsWith("tron_layout_v1:")).sort()).toEqual(
      ["c", "d", "e", "f"].map((name) => `tron_layout_v1:${name}`),
    );
  });

  it("knows when the screen shows another page than the server gave", async () => {
    const own = new MemoryStorage();
    own.setItem("tron_page", "a");
    const tab = await openTab(own);
    expect(tab.layoutKey()).toBe("tron_layout_v1:a");
    expect(tab.settlePage("b")).toBe(false);
  });

  it("guesses the same page again after a server before 1.13 has answered", async () => {
    const own = new MemoryStorage();
    own.setItem("tron_page", "a");
    shared.setItem("tron_pages", '["a"]');
    const tab = await openTab(own);
    expect(tab.layoutKey()).toBe("tron_layout_v1:a");
    expect(tab.settlePage()).toBe(false);
    const again = await openTab(own);
    expect(again.layoutKey()).toBe("tron_layout_v1");
    expect(again.settlePage()).toBe(true);
  });

  it("forgets everything of a removed device, also what its last moments wrote", async () => {
    const tab = await openTab();
    tab.keepToken("secret");
    tab.settlePage("a");
    shared.setItem("tron_layout_v1:a", "layout");
    shared.setItem("tron-theme", "dark");
    shared.setItem("someone-else", "stays");
    tab.forgetDevice();
    expect(shared.keys()).toEqual(["someone-else"]);
    expect(tab.deviceToken()).toBe("");

    shared.setItem("tron_layout_v1:a", "written while leaving");
    const again = await openTab(tab.own);
    expect(shared.keys()).toEqual(["someone-else"]);
    expect(again.own.getItem("tron_page")).toBeNull();
  });

  it("starts over without signing out", async () => {
    const tab = await openTab();
    tab.keepToken("secret");
    tab.settlePage("a");
    tab.startOver();
    expect(shared.keys()).toEqual(["tron_device_token"]);
    expect(tab.own.getItem("tron_page")).not.toBe("a");
  });
});
