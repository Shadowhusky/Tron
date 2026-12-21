import { describe, expect, it } from "vitest";
import { pathFrom } from "../utils/platform";

describe("pathFrom", () => {
  it("counts a path from the folder of the session", () => {
    expect(pathFrom("/work/shop", "src/cart.ts")).toBe("/work/shop/src/cart.ts");
    expect(pathFrom("/work/shop/", "./src/../README.md")).toBe("/work/shop/README.md");
    expect(pathFrom("/work/shop", ".")).toBe("/work/shop");
    expect(pathFrom("/work/shop", "../api")).toBe("/work/api");
    expect(pathFrom("/", "etc")).toBe("/etc");
  });

  it("leaves a full path alone", () => {
    for (const path of ["/etc/hosts", "C:\\shop\\cart.ts", "D:/shop/cart.ts", "\\\\nas\\shop\\cart.ts"])
      expect(pathFrom("/work", path)).toBe(path);
  });

  it("knows Windows folders", () => {
    expect(pathFrom("C:\\work\\shop", "src/cart.ts")).toBe("C:\\work\\shop\\src\\cart.ts");
    expect(pathFrom("\\\\nas\\shop", "cart.ts")).toBe("\\\\nas\\shop\\cart.ts");
  });

  it("finds the home folder in the path of the session, and does not guess", () => {
    expect(pathFrom("/Users/ann/work", "~/notes.md")).toBe("/Users/ann/notes.md");
    expect(pathFrom("/home/ann", "~")).toBe("/home/ann");
    expect(pathFrom("C:\\Users\\ann\\work", "~\\notes.md")).toBe("C:\\Users\\ann\\notes.md");
    expect(pathFrom("/srv/shop", "~/notes.md")).toBeNull();
  });

  it("gives up without a folder instead of passing the path on", () => {
    expect(pathFrom("", "src/cart.ts")).toBeNull();
    expect(pathFrom(null, ".")).toBeNull();
    expect(pathFrom("~", "src/cart.ts")).toBeNull();
    expect(pathFrom("C:\\", "..\\cart.ts")).toBeNull();
  });
});
