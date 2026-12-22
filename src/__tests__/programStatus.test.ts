import { describe, expect, it } from "vitest";
import { createStatusRecords, parseStatus, plainLine, summarize, type StatusReport } from "../features/terminal/programStatus";

const b64 = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));
const report = (payload: string) => parseStatus(payload) as StatusReport;

describe("parseStatus", () => {
  it("reads a report and ignores keys it does not know", () => {
    expect(parseStatus(`state=blocked:kind=question:id=task/3:progress=40:app=claude:title=${b64("Fix the cart")}:colour=red`)).toEqual({
      id: "task/3",
      state: "blocked",
      kind: "question",
      progress: 40,
      app: "claude",
      title: "Fix the cart",
    });
    expect(parseStatus("state=working")).toEqual({ id: "", state: "working" });
    expect(parseStatus("?")).toBe("query");
  });

  it("drops a report without a state it knows", () => {
    for (const payload of ["", "id=a", "state=busy", "state=", "state=Working", "state=idle:", "state=idle::id=a", "state=idle:state=done"]) {
      expect(parseStatus(payload), payload).toBeNull();
    }
  });

  it("takes ids of up to 8 parts and 128 bytes", () => {
    const part = "a".repeat(32);
    expect(report(`state=idle:id=${Array(3).fill(part).join("/")}`).id).toHaveLength(98);
    expect(report("state=idle:id=a.b_c+d-e/F9").id).toBe("a.b_c+d-e/F9");
    for (const id of ["", "a/", "/a", "a//b", "a b", "a:b", "ä", "a".repeat(33), Array(9).fill("a").join("/"), Array(4).fill(part).join("/")]) {
      expect(parseStatus(`state=idle:id=${id}`), id).toBeNull();
    }
  });

  it("checks kind and progress", () => {
    expect(report("state=working:kind=auth").kind).toBeUndefined();
    expect(report("state=blocked:kind=permission").kind).toBe("permission");
    expect(report("state=done:progress=0").progress).toBe(0);
    expect(report("state=done:progress=100").progress).toBe(100);
    for (const payload of ["state=blocked:kind=login", "state=done:progress=101", "state=done:progress=-1", "state=done:progress=4.5", "state=done:progress="]) {
      expect(parseStatus(payload), payload).toBeNull();
    }
  });

  it("takes titles and messages only as plain UTF-8 of their size", () => {
    expect(report(`state=done:title=${b64("你好 👋")}`).title).toBe("你好 👋");
    expect(report(`state=done:msg=${b64("é".repeat(1024))}`).msg).toHaveLength(1024);
    expect(report(`state=done:title=${b64("x".repeat(192))}`).title).toHaveLength(192);
    expect(report("state=done:title=SGk").title).toBe("Hi");
    expect(report("state=done:title=").title).toBeUndefined();
    for (const payload of [
      `state=done:title=${b64("x".repeat(193))}`,
      `state=done:msg=${b64("é".repeat(1025))}`,
      `state=done:title=${b64("one\ntwo")}`,
      `state=done:title=${b64("bell\u0007")}`,
      `state=done:title=${b64("c1\u0085")}`,
      `state=done:title=${btoa("\xff\xfe")}`,
      "state=done:title=not base64!",
      "state=done:title=SGk=x",
    ]) {
      expect(parseStatus(payload), payload).toBeNull();
    }
  });

  it("drops a sequence longer than 4096 bytes or with anything but printable ASCII", () => {
    const fill = (length: number) => `state=idle:pad=${"x".repeat(length - "state=idle:pad=".length)}`;
    expect(parseStatus(fill(4096 - 8))).not.toBeNull();
    expect(parseStatus(fill(4096 - 7))).toBeNull();
    expect(parseStatus("state=idle:app=café")).toBeNull();
  });
});

describe("status records", () => {
  const records = (...payloads: string[]) => {
    const kept = createStatusRecords();
    for (const payload of payloads) kept.report(report(payload));
    return kept;
  };
  const ids = (kept: ReturnType<typeof createStatusRecords>) => kept.list().map((record) => `${record.id}:${record.state}`);

  it("replaces the record with the same id, newest last", () => {
    expect(ids(records("state=working", "state=working:id=a", "state=blocked"))).toEqual(["a:working", ":blocked"]);
  });

  it("clears a record with its children, or all of them", () => {
    const kept = records("state=working:id=a", "state=working:id=a/b", "state=working:id=ab", "state=idle");
    kept.report(report("state=clear:id=a"));
    expect(ids(kept)).toEqual(["ab:working", ":idle"]);
    kept.report(report("state=clear"));
    expect(ids(kept)).toEqual([]);
  });

  it("keeps the 256 that reported last", () => {
    const kept = records(...Array.from({ length: 300 }, (_, i) => `state=working:id=t${i}`));
    expect(kept.list()).toHaveLength(256);
    expect(kept.list()[0].id).toBe("t44");
  });

  it("forgets work and waiting when the program ends, and keeps what it finished", () => {
    const kept = records("state=done:id=a", "state=error:id=b", "state=working:id=c", "state=blocked:id=d", "state=idle");
    kept.end();
    expect(ids(kept)).toEqual(["a:done", "b:error"]);
    kept.reset();
    expect(ids(kept)).toEqual([]);
  });
});

describe("summarize", () => {
  const summary = (...payloads: string[]) => summarize(payloads.map((payload) => report(payload) as never));

  it("puts someone waiting first, then work, then the program itself", () => {
    expect(summary("state=working:id=a", "state=blocked:id=b:kind=auth", "state=idle")).toEqual({ state: "blocked", kind: "auth" });
    expect(summary("state=working:id=a", "state=idle")).toEqual({ state: "working" });
    expect(summary("state=done:id=a", "state=idle")).toEqual({ state: "idle" });
    expect(summary("state=error:id=a")).toEqual({ state: "error" });
    expect(summary()).toBeNull();
  });

  it("names the program by its own title and app, made plain", () => {
    const title = b64(`\u202eevil\u2028 ${"long ".repeat(20)}`);
    expect(summary(`state=working:id=a:title=${b64("child")}`, `state=idle:app=claude:title=${title}`)).toEqual({
      state: "working",
      app: "claude",
      title: plainLine(`evil ${"long ".repeat(20)}`, 60),
    });
  });
});

describe("plainLine", () => {
  it("makes one line without direction marks and ends a long one in dots", () => {
    expect(plainLine("a\u2028b\u2029c\u200fd \u2066e\u2069", 20)).toBe("a b cd e");
    expect(plainLine("abcdef", 4)).toBe("abc…");
    expect(plainLine("👋👋👋", 2)).toBe("👋…");
  });
});
