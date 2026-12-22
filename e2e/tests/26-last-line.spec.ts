import fs from "node:fs";
import { createRequire } from "node:module";
import { test, expect } from "../fixtures/app";
import { screenText } from "../helpers/screen";
import { Client, TestServer } from "../helpers/server";
import { typeInTerminal } from "../helpers/terminal";

/** A last line of output without a newline stays: zsh moves it out of the prompt's way (PROMPT_SP). */

const { Terminal } = createRequire(import.meta.url)("@xterm/xterm") as typeof import("@xterm/xterm");
const zsh = ["/bin/zsh", "/usr/bin/zsh"].find((file) => fs.existsSync(file));
const LINES = ["printf lost", "echo hi", ""];
const SHOWN = ["$ printf lost", "lost", "$ echo hi", "hi", "$", "$"];

test.skip(!zsh, "zsh is not installed here");
test.use({ appEnv: { SHELL: zsh ?? "" } });

/** The rows from the first line typed on, with the prompt written as `$`. */
function fromFirstLine(rows: string[]) {
  const trimmed = rows.map((row) => row.trimEnd());
  const at = trimmed.findIndex((row) => row.endsWith(` ${LINES[0]}`));
  if (at < 0) return [];
  const prompt = trimmed[at].slice(0, -LINES[0].length - 1);
  const shown = trimmed.slice(at).map((row) => (row.startsWith(prompt) ? "$" + row.slice(prompt.length) : row));
  while (shown.length && !shown.at(-1)) shown.pop();
  return shown;
}

/** The rows a terminal this wide shows for the output. */
async function draw(output: string, cols: number) {
  const term = new Terminal({ cols, rows: 24 });
  await new Promise<void>((done) => term.write(output, done));
  const buffer = term.buffer.active;
  const rows = Array.from({ length: buffer.length }, (_, y) => buffer.getLine(y)!.translateToString(true));
  term.dispose();
  return rows;
}

test("zsh in the app keeps a last line without a newline and adds no empty rows", async ({ page }) => {
  const rows = async () => fromFirstLine((await screenText(page.locator(".xterm-screen").first())).split("\n"));
  const after = [["$ printf lost", "lost", "$"], ["$ printf lost", "lost", "$ echo hi", "hi", "$"], SHOWN];
  for (const [n, line] of LINES.entries()) {
    await typeInTerminal(page, line);
    await expect.poll(rows).toEqual(after[n]);
  }
});

test("zsh started by the server does too, and its history reads and draws the same at any width", async () => {
  const server = await TestServer.start({ SHELL: zsh });
  const client = new Client(server.url);
  try {
    await client.signIn({ code: (await server.pair()).code, device: { name: "Test", kind: "computer" } });
    const { sessionId } = await client.invoke("terminal.create", { cols: 80, rows: 24 });
    const output = () =>
      client.heard.filter((m) => m.channel === "terminal.incomingData" && m.data.id === sessionId).map((m) => m.data.data).join("");
    // zle switches on bracketed paste when it reads a line: typing before that would be echoed twice.
    const reading = () => output().split("\x1b[?2004h").length - 1;
    await expect.poll(reading).toBe(1);
    // The first prompt can come before the shell knows how wide its screen is.
    expect(output()).not.toContain(" ".repeat(80));
    for (const [n, line] of LINES.entries()) {
      client.send({ type: "send", channel: "terminal.write", data: { id: sessionId, data: `${line}\r` } });
      await expect.poll(reading).toBe(n + 2);
    }

    expect(fromFirstLine(await draw(output(), 80))).toEqual(SHOWN);
    const history = await client.invoke("terminal.getHistory", sessionId);
    for (const cols of [50, 120]) expect(fromFirstLine(await draw(history, cols)), `${cols} columns`).toEqual(SHOWN);
    expect(await client.invoke("terminal.readHistory", { sessionId, lines: 10 })).toMatch(/^lost\r?$/m);
  } finally {
    client.ws.terminate();
    await server.end();
  }
});
