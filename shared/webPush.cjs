// Words for a device whose page is closed. They go through the push service of whoever made its browser, and only the
// device itself can read them (RFC 8030, 8291 and 8292).
const { createCipheriv, createECDH, createHmac, createPrivateKey, randomBytes, sign } = require("node:crypto");

const CURVE = "prime256v1";
const PATIENCE = 15_000;
const LIFE = { hours: 12, before: 60 * 60 };
/** What a push service takes at least, without what the encryption adds. */
const LONGEST = 3993;
const RECORD = 4096;

const text = (bytes) => bytes.toString("base64url");
const bytes = (value) => Buffer.from(value, "base64url");
const hmac = (key, ...parts) => createHmac("sha256", key).update(Buffer.concat(parts)).digest();
/** HKDF for up to 32 bytes, which is one round. */
const derive = (salt, secret, info, length) => hmac(hmac(salt, secret), info, Buffer.from([1])).subarray(0, length);

/** The keys by which push services know this computer. Browsers get the public one. */
function makeKeys() {
  const pair = createECDH(CURVE);
  pair.generateKeys();
  return { publicKey: text(pair.getPublicKey()), privateKey: text(pair.getPrivateKey()) };
}

/** `given` is for the example in the standard. */
function encrypt(message, { p256dh, auth }, given = {}) {
  const pair = createECDH(CURVE);
  if (given.privateKey) pair.setPrivateKey(bytes(given.privateKey));
  else pair.generateKeys();
  const salt = given.salt ? bytes(given.salt) : randomBytes(16);
  const [theirs, ours] = [bytes(p256dh), pair.getPublicKey()];

  const secret = derive(bytes(auth), pair.computeSecret(theirs), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, ours]), 32);
  const key = derive(salt, secret, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = derive(salt, secret, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = createCipheriv("aes-128-gcm", key, nonce);
  const size = Buffer.alloc(5);
  size.writeUInt32BE(RECORD);
  size.writeUInt8(ours.length, 4);
  return Buffer.concat([salt, size, ours, cipher.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

const seconds = () => Math.floor(Date.now() / 1000);

/** Says who is calling. Good for one push service and for a few hours. */
function introduce(endpoint, { publicKey, privateKey }, contact, now = seconds()) {
  const point = bytes(publicKey);
  const key = createPrivateKey({ format: "jwk", key: { kty: "EC", crv: "P-256", x: text(point.subarray(1, 33)), y: text(point.subarray(33)), d: privateKey } });
  const claims = { aud: new URL(endpoint).origin, exp: now + LIFE.hours * 3600, sub: contact };
  const said = [{ typ: "JWT", alg: "ES256" }, claims].map((part) => text(Buffer.from(JSON.stringify(part)))).join(".");
  return { header: `vapid t=${said}.${text(sign("sha256", Buffer.from(said), { key, dsaEncoding: "ieee-p1363" }))}, k=${publicKey}`, until: claims.exp };
}

/** Push services ask not to make a new one for every message. */
const introduced = new Map();
function introduction(endpoint, keys, contact) {
  const whom = `${new URL(endpoint).origin} ${keys.publicKey}`;
  const known = introduced.get(whom);
  if (known && known.until - LIFE.before > seconds()) return known.header;
  const made = introduce(endpoint, keys, contact);
  introduced.set(whom, made);
  return made.header;
}

/**
 * "sent", or "gone" for a device that does not want any more. `lasts` is for how many seconds the service keeps trying,
 * and of messages about the same `topic` only the last one arrives on a device that was off.
 */
async function push({ endpoint, keys: device }, message, keys, { contact, lasts, topic }) {
  if (Buffer.byteLength(message) > LONGEST) throw new Error("This message is too long.");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: introduction(endpoint, keys, contact),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(lasts),
      Urgency: "high",
      ...(topic && { Topic: topic }),
    },
    body: encrypt(message, device),
    signal: AbortSignal.timeout(PATIENCE),
  });
  await response.body?.cancel();
  if (response.ok) return "sent";
  if (response.status === 404 || response.status === 410) return "gone";
  throw new Error(`The push service answered ${response.status}.`);
}

module.exports = { encrypt, introduce, makeKeys, push };
