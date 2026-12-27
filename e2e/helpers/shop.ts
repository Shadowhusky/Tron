import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Agents } from "./agents";

export const REQUEST = "Round the totals once at the end, not per item";
/** One file of a shop as it is, and as Claude Code and Codex leave it. */
export const CART = `export function getTotals(cart) {
  const subtotal = round(sum(cart.items));
  const discount = round(subtotal * cart.discount);
  return { subtotal, discount, total: round(subtotal - discount) };
}
`;
export const THEIRS = CART.replace("round(sum(cart.items))", "sum(cart.items)").replace("round(subtotal * cart.discount)", "subtotal * cart.discount");
export const OTHERS = CART.replaceAll("round(", "roundMoney(");

/** A project with git where somebody is in the middle of something, and agents that know what to do with `REQUEST`. */
export function makeShop(agents: Agents) {
  const shop = path.join(agents.home, "Projects", "shop");
  fs.mkdirSync(path.join(shop, "src"), { recursive: true });
  fs.writeFileSync(path.join(shop, "src/cart.ts"), CART);
  fs.writeFileSync(path.join(shop, "src/invoice.ts"), "export const invoice = 1;\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", ...args], { cwd: shop });
  git("init", "-qb", "main");
  git("add", "-A");
  git("commit", "-qm", "A shop");
  // Somebody is in the middle of something.
  fs.writeFileSync(path.join(shop, "src/invoice.ts"), "export const invoice = 2;\n");
  fs.writeFileSync(path.join(shop, "src/notes.md"), "Not done yet\n");
  agents.turns({ [REQUEST]: [
    { says: "I look at the cart first." },
    { uses: ["Bash", { command: "npm test" }], got: "214 passed", takes: 7000 },
    { ends: "The totals were rounded per item. They are rounded once at the end now, and the discount is applied before that. All 214 tests pass." },
  ] });
  agents.writes({ claude: { "src/cart.ts": THEIRS }, codex: { "src/cart.ts": OTHERS, "src/money.ts": "export const roundMoney = (n) => Math.round(n * 100) / 100;\n" } });
  return shop;
}
