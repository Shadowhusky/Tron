import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FileName } from "../components/ui/FileName";

const partsOf = (name: string) => [...renderToStaticMarkup(<FileName name={name} />).matchAll(/<span>(.*?)<\/span>/g)].map(([, part]) => part);

describe("the name of a file", () => {
  it("is in one piece while it is short", () => {
    expect(partsOf("cart.test.ts")).toEqual(["cart.test.ts"]);
    expect(partsOf("")).toEqual([""]);
  });

  it("keeps its end where it is long", () => {
    expect(partsOf("OrderSummaryWithDiscounts.test.tsx")).toEqual(["OrderSummaryWithDiscou", "nts.test.tsx"]);
  });

  it("is never cut through a letter", () => {
    for (const letter of ["😀", "e\u0301", "👩\u200d🚀"]) {
      for (let before = 14; before < 24; before++) {
        const [first, second] = partsOf(`${"x".repeat(before)}${letter}${"y".repeat(30 - before)}`);
        expect([first, second].filter((part) => part.includes(letter))).toHaveLength(1);
        expect((first + second).length).toBe(30 + letter.length);
      }
    }
  });
});
