import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const read = (name: string) => fs.readFileSync(path.resolve(__dirname, "../..", name), "utf8");

it("the notes that come with Tron are those of this version", () => {
  expect(read("build/release-notes.md").split("\n")[0].trim()).toBe(`<!-- ${JSON.parse(read("package.json")).version} -->`);
});
