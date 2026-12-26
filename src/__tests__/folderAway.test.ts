import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, expect, it } from "vitest";
import { awayFrom } from "../../shared/folderAway.cjs";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "tron-away-"));
afterAll(() => fs.rmSync(home, { recursive: true, force: true }));

it("a folder that is there is not away", async () => {
  expect(await awayFrom(home)).toBeNull();
});

it.skipIf(process.platform === "win32" || process.getuid?.() === 0)("a folder that nobody may open is there all the same", async () => {
  const folder = path.join(home, "closed");
  fs.mkdirSync(folder, { mode: 0 });
  expect(await awayFrom(folder)).toEqual({ folder, isClosed: true });
  fs.chmodSync(folder, 0o700);
});

it("a folder that is gone is told apart from a drive that is not connected", async () => {
  expect(await awayFrom(path.join(home, "shop"))).toEqual({ folder: path.join(home, "shop") });
  for (const [folder, drive] of [
    ["/Volumes/A disk that nobody has/Projects/shop", "A disk that nobody has"],
    ["/media/sam/backup-of-nobody/shop", "backup-of-nobody"],
    ["/run/media/sam/backup-of-nobody/shop", "backup-of-nobody"],
    ["/mnt/share-of-nobody/shop", "share-of-nobody"],
  ]) expect(await awayFrom(folder)).toEqual({ folder, drive });
});
