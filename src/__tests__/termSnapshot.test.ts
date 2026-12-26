import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_SNAPSHOT_CHARS, pruneTermSnapshots, serializeWithinBudget, termSnapshotKey } from "../utils/termSnapshot";
import { storageOf } from "./fixtures/storage";

afterEach(() => vi.unstubAllGlobals());

describe("serializeWithinBudget", () => {
  it("keeps the most scrollback that fits", () => {
    const calls: number[] = [];
    const out = serializeWithinBudget((sb) => {
      calls.push(sb);
      return "x".repeat(sb === 1000 ? 500 : 50);
    }, 100);
    expect(calls).toEqual([1000, 300]);
    expect(out).toHaveLength(50);
  });

  it("returns null when even the bare screen is over budget", () => {
    expect(serializeWithinBudget(() => "x".repeat(MAX_SNAPSHOT_CHARS + 1))).toBeNull();
  });
});

it("pruneTermSnapshots removes the snapshots of sessions that are gone, and nothing else", () => {
  const storage = storageOf();
  vi.stubGlobal("localStorage", storage);
  for (const id of ["live", "closed-1", "closed-2"]) storage.setItem(termSnapshotKey(id), id);
  storage.setItem("tron_layout_v1", "{}");
  pruneTermSnapshots((id) => id === "live");
  expect(Object.keys(storage)).toEqual([termSnapshotKey("live"), "tron_layout_v1"]);
});
