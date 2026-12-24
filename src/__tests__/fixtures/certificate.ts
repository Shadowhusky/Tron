import { generateKeyPairSync, sign } from "node:crypto";

// A certificate that nobody trusts, for tests: X.509 written by hand, since Node can read but not make them.

const bytes = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  const size = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...size]), body]);
};
const sequence = (...parts: Buffer[]) => bytes(0x30, ...parts);
const text = (tag: number, value: string) => bytes(tag, Buffer.from(value));
const oid = (hex: string) => bytes(0x06, Buffer.from(hex, "hex"));
const time = (date: Date) => text(0x17, `${date.toISOString().replace(/[-:T]/g, "").slice(2, 14)}Z`);
const DAY = 86_400_000;

export function selfSigned(name: string) {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const ecdsa = sequence(oid("2a8648ce3d040302"));
  const called = sequence(bytes(0x31, sequence(oid("550403"), text(0x0c, name))));
  const names = sequence(oid("551d11"), bytes(0x04, sequence(text(0x82, name), text(0x82, "localhost"))));
  const said = sequence(
    bytes(0xa0, bytes(0x02, Buffer.from([2]))),
    bytes(0x02, Buffer.from([1])),
    ecdsa,
    called,
    sequence(time(new Date(Date.now() - DAY)), time(new Date(Date.now() + 30 * DAY))),
    called,
    publicKey.export({ type: "spki", format: "der" }),
    bytes(0xa3, sequence(names)),
  );
  const whole = sequence(said, ecdsa, bytes(0x03, Buffer.from([0]), sign("sha256", said, privateKey)));
  const cert = `-----BEGIN CERTIFICATE-----\n${whole.toString("base64").replace(/.{64}/g, "$&\n")}\n-----END CERTIFICATE-----\n`;
  return { cert, key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}
