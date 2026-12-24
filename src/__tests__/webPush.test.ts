import { createECDH, createPublicKey, verify } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { encrypt, introduce, makeKeys, push } from "../../shared/webPush.cjs";
import { readMessage, startPushService } from "./fixtures/pushService";

const bytes = (value: string) => Buffer.from(value, "base64url");

/** The example at the end of RFC 8291: what the device shares, its public and its own half, the sender's half, the salt, and the message. */
const [AUTH, DEVICE, OWN, SENDER, SALT, MESSAGE] = `
  BTBZMqHH6r4Tts7J_aSIgg
  BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4
  q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94
  yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw
  DGv6ra1nlYgDCS1FRnbzlw
  DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN
`.trim().split(/\s+/);

const device = createECDH("prime256v1");
device.setPrivateKey(bytes(OWN));
const read = (message: Buffer) => readMessage(message, device, bytes(AUTH));

describe("a push message", () => {
  it("is the one in the standard, byte by byte", () => {
    const sealed = encrypt("When I grow up, I want to be a watermelon", { p256dh: DEVICE, auth: AUTH }, { privateKey: SENDER, salt: SALT });
    expect(sealed.toString("base64url")).toBe(MESSAGE);
  });

  it("is another one every time, and the device can read it", () => {
    const words = "Claude Code 需要你 🎧";
    const [one, two] = [0, 1].map(() => encrypt(words, { p256dh: DEVICE, auth: AUTH }));
    expect(one.equals(two)).toBe(false);
    expect([read(one), read(two)]).toEqual([words, words]);
  });

  it("says who sends it, signed", () => {
    const keys = makeKeys();
    const { header, until } = introduce("https://web.push.apple.com/abc", keys, "https://tronai.dev", 1_000);
    const [, token, key] = /^vapid t=([\w.-]+), k=([\w-]+)$/.exec(header)!;
    expect(key).toBe(keys.publicKey);
    const [head, claims, signature] = token.split(".");
    expect(JSON.parse(bytes(head).toString())).toEqual({ typ: "JWT", alg: "ES256" });
    expect(JSON.parse(bytes(claims).toString())).toEqual({ aud: "https://web.push.apple.com", exp: until, sub: "https://tronai.dev" });
    expect(until - 1_000).toBeLessThan(24 * 3600);
    const point = bytes(key);
    const known = createPublicKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: point.subarray(1, 33).toString("base64url"), y: point.subarray(33).toString("base64url") } });
    expect(verify("sha256", Buffer.from(`${head}.${claims}`), { key: known, dsaEncoding: "ieee-p1363" }, bytes(signature))).toBe(true);
  });
});

describe("a push service", () => {
  const KEYS = makeKeys();
  let service: Awaited<ReturnType<typeof startPushService>>;
  let send: (message: string) => ReturnType<typeof push>;
  beforeEach(async () => {
    service = await startPushService();
    const { endpoint } = service.browser("one").subscription;
    send = (message) => push({ endpoint, keys: { p256dh: DEVICE, auth: AUTH } }, message, KEYS, { contact: "https://tronai.dev", lasts: 60, topic: "abc" });
  });
  afterEach(() => service.end());

  it("gets what it needs, and one introduction for many messages", async () => {
    expect([await send("one"), await send("two")]).toEqual(["sent", "sent"]);
    expect(service.got.map(({ body }) => read(body))).toEqual(["one", "two"]);
    const [first, second] = service.got.map(({ headers }) => headers);
    expect(first).toMatchObject({ ttl: "60", urgency: "high", topic: "abc", "content-encoding": "aes128gcm" });
    expect(first.authorization).toBe(second.authorization);
  });

  it("says when a device does not want any more, and other trouble is an error", async () => {
    service.status = 410;
    expect(await send("one")).toBe("gone");
    service.status = 500;
    await expect(send("one")).rejects.toThrow("500");
    await expect(send("x".repeat(4000))).rejects.toThrow("too long");
  });
});
