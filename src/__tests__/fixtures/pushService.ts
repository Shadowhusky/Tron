import { createDecipheriv, createECDH, createHmac, randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

// The service of a browser's maker, which brings messages to closed pages, and browsers that let themselves be called.

const hmac = (key: Buffer, ...parts: Buffer[]) => createHmac("sha256", key).update(Buffer.concat(parts)).digest();
const derive = (salt: Buffer, secret: Buffer, info: Buffer, length: number) => hmac(hmac(salt, secret), info, Buffer.from([1])).subarray(0, length);

/** What only the browser with these keys can do (RFC 8291). */
export function readMessage(message: Buffer, pair: ReturnType<typeof createECDH>, auth: Buffer) {
  const [salt, end] = [message.subarray(0, 16), 21 + message[20]];
  const [sender, sealed] = [message.subarray(21, end), message.subarray(end)];
  const secret = derive(auth, pair.computeSecret(sender), Buffer.concat([Buffer.from("WebPush: info\0"), pair.getPublicKey(), sender]), 32);
  const open = createDecipheriv("aes-128-gcm", derive(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16), derive(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12));
  open.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([open.update(sealed.subarray(0, -16)), open.final()]);
  if (plain.at(-1) !== 2) throw new Error("This message has no end.");
  return plain.subarray(0, -1).toString();
}

export interface Notification {
  title: string;
  body: string;
  navigate: string;
  tag: string;
  app_badge: string;
}

export async function startPushService() {
  const got: { to: string; headers: http.IncomingHttpHeaders; body: Buffer }[] = [];
  const service = { status: 201 };
  const server = http.createServer((req, res) => {
    const parts: Buffer[] = [];
    req.on("data", (part) => parts.push(part)).on("end", () => {
      got.push({ to: req.url!.slice(1), headers: req.headers, body: Buffer.concat(parts) });
      res.writeHead(service.status).end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return Object.assign(service, {
    got,
    /** A browser as the service knows it, and what it is told. */
    browser(name: string) {
      const pair = createECDH("prime256v1");
      pair.generateKeys();
      const auth = randomBytes(16);
      const read = (body: Buffer) => JSON.parse(readMessage(body, pair, auth)) as { web_push: number; notification: Notification; app_badge: string };
      return {
        subscription: { endpoint: `http://127.0.0.1:${port}/${name}`, keys: { p256dh: pair.getPublicKey("base64url"), auth: auth.toString("base64url") } },
        read,
        heard: () => got.filter(({ to }) => to === name).map(({ body }) => read(body).notification),
      };
    },
    end() {
      server.closeAllConnections();
      server.close();
    },
  });
}
