import { describe, expect, it } from "vitest";
import { sayError } from "../utils/sayError";

describe("sayError", () => {
  it("says what the system means", () => {
    expect(sayError(new Error("EACCES: permission denied, open '/home/me/.tron/saved-tabs.json'"))).toBe("Tron is not allowed to use “saved-tabs.json”.");
    expect(sayError(new Error("ENOENT: no such file or directory, rename '/a/one.txt' -> '/a/two.txt'"))).toBe("Tron could not find “one.txt”.");
    expect(sayError(new Error("ENOSPC: no space left on device, write"))).toBe("The disk is full.");
    expect(sayError(new Error("EPERM: operation not permitted"))).toBe("Tron is not allowed to use a file that it needs.");
  });

  it("leaves the words of everybody else", () => {
    expect(sayError(new Error("connect ECONNREFUSED 10.0.0.2:22"))).toBe("connect ECONNREFUSED 10.0.0.2:22");
    expect(sayError(new Error("EWHAT: something new, open '/a'"))).toBe("EWHAT: something new, open '/a'");
    expect(sayError("Error: Error: That terminal is closed.")).toBe("That terminal is closed.");
    expect(sayError(undefined)).toBe("");
  });
});
