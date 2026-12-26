import type { Page } from "@playwright/test";

/** What a phone gets on a train, in bytes for each second. */
const DOWN = 100_000;
const UP = 50_000;

/** Passes on what comes, in its order: so many milliseconds later, and no faster than the line can take it. */
function late(send: (message: string | Buffer) => void, latency: number, speed: number) {
  let free = 0;
  const line: { at: number; message: string | Buffer }[] = [];
  // One timer for all, for of two on a busy computer the later one can be first.
  const next = () => {
    while (line.length && line[0].at <= Date.now()) send(line.shift()!.message);
    if (line.length) setTimeout(next, Math.max(0, line[0].at - Date.now()));
  };
  return (message: string | Buffer) => {
    free = Math.max(free, Date.now()) + (message.length / speed) * 1000;
    line.push({ at: free + latency, message });
    if (line.length === 1) setTimeout(next, latency);
  };
}

/**
 * `TRON_TEST_SLOW=6` makes every page so many times slower, like a phone or a busy computer. What a fast one draws in two
 * steps comes in one there, or the other way round, and faults show that hardly anybody would find otherwise.
 * `TRON_TEST_NET=400` puts the pages in a browser on a train: so many milliseconds there and back.
 */
export async function slowDown(page: Page, { rate = Number(process.env.TRON_TEST_SLOW), roundTrip = Number(process.env.TRON_TEST_NET) } = {}) {
  if (!rate && !roundTrip) return;
  const browser = await page.context().newCDPSession(page);
  if (rate) await browser.send("Emulation.setCPUThrottlingRate", { rate });
  if (!roundTrip || !page.context().browser()) return;
  await browser.send("Network.emulateNetworkConditions", { offline: false, latency: roundTrip, downloadThroughput: DOWN, uploadThroughput: UP });
  // The browser slows only what it loads, and not a connection that stays open.
  await page.routeWebSocket(/./, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage(late((message) => server.send(message), roundTrip / 2, UP));
    server.onMessage(late((message) => socket.send(message), roundTrip / 2, DOWN));
  });
}
