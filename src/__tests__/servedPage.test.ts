import { describe, expect, it } from "vitest";
import { ServedPage } from "../utils/servedPage";

const said = (...parts: string[]) => {
  const page = new ServedPage();
  parts.forEach((part) => page.hear(part));
  return page.url;
};

describe("the page of a running program", () => {
  it("is found as the usual servers say it", () => {
    expect(said("\x1b[32m\x1b[1mVITE\x1b[22m v7.3.8\x1b[39m  ready in 275 ms\r\n\r\n  \x1b[32m➜\x1b[39m  \x1b[1mLocal\x1b[22m:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m\r\n  ➜  Network: use --host to expose\r\n")).toBe("http://localhost:5173/");
    expect(said("   ▲ Next.js 16.1.0\r\n   - Local:        http://localhost:3000\r\n   - Network:      http://192.168.1.4:3000\r\n")).toBe("http://localhost:3000");
    expect(said("Starting development server at http://127.0.0.1:8000/\r\nQuit the server with CONTROL-C.\r\n")).toBe("http://127.0.0.1:8000/");
    expect(said("[wrangler:info] Ready on http://localhost:8787\r\n")).toBe("http://localhost:8787");
    expect(said("Serving HTTP on :: port 8000 (http://[::]:8000/) ...\r\n")).toBe("http://[::1]:8000/");
    expect(said("  Storybook ready!\n  Local:  \"http://localhost:6006/?path=/docs/a--b\"\n")).toBe("http://localhost:6006/?path=/docs/a--b");
    expect(said("* Listening on http://0.0.0.0:3000.\n")).toBe("http://0.0.0.0:3000");
    expect(said("Open http://localhost:4000/shop.\n")).toBe("http://localhost:4000/shop");
  });

  it("waits for the whole line, and stays with the first address", () => {
    expect(said("ready on http://localhost:51")).toBeNull();
    expect(said("ready on http://local", "host:51", "73/\r\n", "GET http://localhost:5173/a.png 200\r\n")).toBe("http://localhost:5173/");
    const page = new ServedPage();
    expect([page.hear("http://localhost:1\n"), page.hear("http://localhost:2\n")]).toEqual([true, false]);
  });

  it("is on this computer, and nothing else", () => {
    for (const line of ["see https://vite.dev/config", "http://localhost.example.com/", "http://192.168.1.4:3000/", "postgres://localhost:5432/db", "http://localhost:99999/", "localhost:5173"]) expect(said(`${line}\n`)).toBeNull();
  });
});
