import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { test, expect } from "../fixtures/app";

const serve = async (answer: http.RequestListener) => {
  const server = http.createServer(answer);
  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

test("a web page in a pane reaches neither files, other servers nor the microphone", async ({ page }) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "tron-page-"));
  fs.writeFileSync(path.join(folder, "private.txt"), "private");
  const other = await serve((_ask, answer) => answer.end("private"));
  const tries = { file: `file://${folder}/private.txt`, server: other.url };
  const site = await serve((_ask, answer) => {
    answer.setHeader("content-type", "text/html");
    answer.end(`<script>(async () => {
      const seen = {};
      for (const [name, url] of Object.entries(${JSON.stringify(tries)})) seen[name] = await fetch(url).then((r) => r.text(), () => "refused");
      seen.microphone = await navigator.mediaDevices.getUserMedia({ audio: true }).then(() => "open", () => "refused");
      parent.postMessage({ seen }, "*");
    })()</script>`);
  });
  try {
    const seen = await page.evaluate((url) => new Promise((done) => {
      addEventListener("message", ({ data }) => data?.seen && done(data.seen));
      const frame = document.createElement("iframe");
      frame.sandbox.add("allow-scripts", "allow-same-origin");
      frame.src = url;
      document.body.append(frame);
    }), site.url);
    expect(seen).toEqual({ file: "refused", server: "refused", microphone: "refused" });
  } finally {
    site.server.close();
    other.server.close();
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a model behind the app's own channel streams, and hears when nobody listens any more", async ({ page }) => {
  let closed = 0;
  const model = await serve((ask, answer) => {
    ask.socket.on("close", () => { closed++; });
    if (ask.url === "/thinking") return;
    answer.writeHead(200, { "content-type": "text/event-stream" });
    answer.write("data: first\n\n");
  });
  try {
    const first = await page.evaluate(async (url) => {
      const channel = window._electronBridge!.modelProxy!;
      const ask = (id: string, to: string, signal: AbortSignal) => fetch(`${channel}?id=${id}&to=${encodeURIComponent(url + to)}`, { signal });
      const listening = new AbortController();
      const reader = (await ask("a", "/answer", listening.signal)).body!.getReader();
      const { value } = await reader.read();
      listening.abort();
      const waiting = new AbortController();
      const none = ask("b", "/thinking", waiting.signal).catch(() => {});
      await new Promise((next) => setTimeout(next, 200));
      waiting.abort();
      await fetch(`${channel}?id=b&stop`);
      await none;
      return new TextDecoder().decode(value);
    }, model.url);
    expect(first).toContain("first");
    await expect.poll(() => closed).toBe(2);
  } finally {
    model.server.close();
  }
});
