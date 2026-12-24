import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { newToken, readReport, withoutToken }: typeof import("../../shared/resumeReports.cjs") = require("../../shared/resumeReports.cjs");

const TOKEN = "dummy-token-replace-me";
const NOW = 1795543200;
const base64 = (text: string) => Buffer.from(text).toString("base64");
const signed = (body: string, token = TOKEN) => `${body}:mac=${createHash("sha256").update(`${body}:${token}`).digest("hex")}`;
const read = (body: string, later = 0) => readReport(body, TOKEN, (NOW + later) * 1000);
/** A report about program 7 with these pairs. */
const says = (pairs: string) => read(signed(`pid=7:time=${NOW}:${pairs}`));
const words = (...list: string[]) => `argv=${list.map(base64).join(",")}`;
const REFUSED = { pid: 7, time: NOW, refused: true };
const onWindows = process.platform === "win32";
const FOLDER = onWindows ? "C:\\my work" : "/tmp/my work";

describe("reports of programs that can come back (OSC 7577)", () => {
  it("reads the example of the specification", () => {
    const example =
      "pid=74877:time=1795543200:argv=bnZpbQ==,LVM=,L2hvbWUvdXNlci8ubG9jYWwvc3RhdGUvbnZpbS9zZXNzaW9ucy84ZjJjMWQudmlt:mac=9dbb99bfb856749a87563839d7ce9062818d78cf25909db93f309e0cd3b1909b";
    expect(read(example)).toEqual({ pid: 74877, time: NOW, words: ["nvim", "-S", "/home/user/.local/state/nvim/sessions/8f2c1d.vim"], folder: undefined });
  });

  it("knows only who has the token", () => {
    const body = `pid=7:time=${NOW}:${words("nvim")}`;
    expect(read(signed(body, "another-token-of-22-chars"))).toBeNull();
    expect(read(body)).toBeNull();
    expect(read(`${signed(body)}:cwd=${base64("/")}`)).toBeNull();
    expect(read(signed(body).replace("pid=7", "pid=8"))).toBeNull();
    expect(read("?")).toBeNull();
  });

  it("takes no recording for a report", () => {
    const report = signed(`pid=7:time=${NOW}:clear=1`);
    expect(read(report, 60)).toEqual({ pid: 7, time: NOW });
    expect(read(report, 61)).toBeNull();
    expect(read(report, -61)).toBeNull();
    for (const time of ["", "0", "01795543200", "1e9", "99999999999999999999999"]) expect(read(signed(`pid=7:time=${time}:clear=1`)), time).toBeNull();
    expect(read(signed("pid=7:clear=1"))).toBeNull();
  });

  it("hands every word on as it is", () => {
    const hard = [`${FOLDER}/x`, "$(reboot)", "a; b", "it's", '"', "", "日本語", "*", "a\\b", " "];
    expect(says(words(...hard))).toMatchObject({ words: hard });
    expect(says(`argv=bnZpbQ,LVM:cwd=${base64(FOLDER)}`)).toMatchObject({ words: ["nvim", "-S"], folder: FOLDER });
    expect(says(words("x", ...Array.from({ length: 63 }, (_, i) => String(i))))).toHaveProperty("words.length", 64);
  });

  it("refuses what makes no sense, and says whose it was", () => {
    const wrong = [
      "", "argv=", words("nvim") + ":clear=1", "clear=0", "clear=", words("-rf"), words("./nvim"), words("bin/nvim"), words(".."), words("a\nb"), words("nvim", "a\u0085b"),
      words("nvim") + ":" + words("vim"), words("nvim") + ":PID=1", words("nvim") + ":x y=1", words("nvim") + "::clear=1", "argv=bnZpbQ=", "argv=b", "argv=/w==", "argv=_-==",
      words("nvim") + ":cwd=", words("nvim") + `:cwd=${base64("home")}`, words("nvim") + ":need=wait", words("nvim") + ":need=", words("nvim") + ":mac=1", words("nvim") + ":pid=8",
      words("x", ...Array.from({ length: 300 }, () => "y")),
    ];
    for (const pairs of wrong) expect(says(pairs), pairs).toEqual(REFUSED);
    expect(says("argv=bnZpbQ==,")).toMatchObject({ words: ["nvim", ""] });
  });

  it("goes past what a later version may add, unless it is needed", () => {
    expect(says(words("nvim") + ":later=1")).toMatchObject({ words: ["nvim"] });
    expect(says(words("nvim") + ":need=argv,cwd")).toMatchObject({ words: ["nvim"] });
    expect(says(words("nvim") + ":later=1:need=later")).toEqual(REFUSED);
  });

  it("has nobody to blame without a program", () => {
    for (const pid of ["", "0", "x", "99999999999999999999"]) expect(read(signed(`pid=${pid}:time=${NOW}:clear=1`)), pid).toBeNull();
  });

  it("makes a new token for every terminal and hands on none", () => {
    expect(newToken()).toMatch(/^[\w-]{32}$/);
    expect(newToken()).not.toBe(newToken());
    expect(withoutToken({ HOME: "/", OSC7577_TOKEN: "a", PROGRAM_RESUME_TOKEN: "b" })).toEqual({ HOME: "/" });
  });
});
