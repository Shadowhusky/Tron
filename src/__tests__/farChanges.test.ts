import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import type { Followed } from "../../shared/checks.cjs";
import { pushedFrom } from "../features/checks/useChecks";

const { FarChanges } = createRequire(import.meta.url)("../../shared/farChanges.cjs");

describe("looking at a project on a server", () => {
  it("is done once for everybody who asks, and once more for those who come while it runs", async () => {
    const looks: { how: string; end: () => void }[] = [];
    const compare = ({ against, patch }: { against: string; patch?: boolean }) =>
      new Promise<Buffer>((resolve) => looks.push({ how: `${against}${patch ? " with lines" : ""}`, end: () => resolve(Buffer.from('{"top":"/srv/shop","branch":"main"}\n')) }));
    const changes = new FarChanges({ compare });
    const settle = () => new Promise((resolve) => setTimeout(resolve));
    const asked = Array.from({ length: 5 }, () => changes.summary("/srv/shop"));
    const read = changes.read("/srv/shop");
    await settle();
    expect(looks.map(({ how }) => how)).toEqual(["commit", "commit with lines"]);
    looks[1].end();
    looks[0].end();
    await settle();
    // What was changed meanwhile may not be in the first.
    expect(looks).toHaveLength(3);
    looks[2].end();
    expect(await Promise.all(asked)).toEqual(Array(5).fill({ top: "/srv/shop", branch: "main", files: 0, added: 0, removed: 0 }));
    await read;
    expect(looks).toHaveLength(3);
  });
});

describe("the checks of what was pushed from here", () => {
  const pushed = { top: "/Users/sam/shop", branch: "main", sha: "1" } as Followed;
  const summary = { top: "/Users/sam/shop", branch: "main", files: 0, added: 0, removed: 0 };

  it("are not those of a folder that has the same path on another computer", () => {
    expect(pushedFrom([pushed], summary, {})).toBe(pushed);
    expect(pushedFrom([pushed], { ...summary, branch: "fix" }, {})).toBeUndefined();
    for (const elsewhere of [{ sshProfileId: "9" }, { remoteUrl: "http://mini:3888" }, { inApp: { machine: { key: "ssh:9", name: "prod" } } }]) {
      expect(pushedFrom([pushed], summary, elsewhere as Parameters<typeof pushedFrom>[2])).toBeUndefined();
    }
  });
});
