import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { notesSince } from "../features/updates/notesSince";

const read = (name: string) => fs.readFileSync(path.resolve(__dirname, "../..", name), "utf8");

describe("the notes that come with Tron", () => {
  const notes = read("build/release-notes.md");
  const versions = [...notes.matchAll(/^<!-- (.+) -->$/gm)].map(([, version]) => version);

  it("begin with those of this version", () => {
    expect(notes.split("\n")[0]).toBe(`<!-- ${JSON.parse(read("package.json")).version} -->`);
  });

  it("go on with the versions before it, each under its name", () => {
    expect(versions.length).toBeGreaterThan(2);
    expect(versions).toEqual([...new Set(versions)].sort((a, b) => b.localeCompare(a, "en", { numeric: true })));
    for (const version of versions.slice(1)) expect(notes).toContain(`<!-- ${version} -->\n# Tron ${version.replace(/\.0$/, "")}\n`);
  });
});

describe("what somebody has not had yet", () => {
  const notes = "<!-- 1.22.0 -->\nServers.\n\n<!-- 1.21.1 -->\n# Tron 1.21.1\nA repair.\n\n<!-- 1.9.0 -->\n# Tron 1.9\nOld.\n";

  it("is all that came after their version", () => {
    expect(notesSince(notes, "1.21")).toBe("Servers.\n\n# Tron 1.21.1\nA repair.");
    expect(notesSince(notes, "1.21.1")).toBe("Servers.");
    expect(notesSince(notes, "1.10")).toBe("Servers.\n\n# Tron 1.21.1\nA repair.");
    expect(notesSince(notes, "1.8.4")).toBe("Servers.\n\n# Tron 1.21.1\nA repair.\n\n# Tron 1.9\nOld.");
  });

  it("is everything for somebody of whom nothing is known", () => {
    expect(notesSince(notes)).toBe("Servers.\n\n# Tron 1.21.1\nA repair.\n\n# Tron 1.9\nOld.");
  });

  it("is never nothing, and a text without versions stays as it is", () => {
    expect(notesSince(notes, "1.22")).toBe("Servers.");
    expect(notesSince(notes, "2.0")).toBe("Servers.");
    expect(notesSince("Only a text.\n", "1.22")).toBe("Only a text.");
    expect(notesSince("", "1.22")).toBe("");
  });
});
