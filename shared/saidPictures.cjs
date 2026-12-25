// The pictures in what an agent in a terminal and somebody have said. They stay where they are, in the file of the agent
// or beside it, until somebody sees them.
const fs = require("node:fs");
const { fileURLToPath } = require("node:url");

const LARGEST = 30 * 1024 * 1024;
/** Enough for the size of a picture, also behind the colours that a JPEG describes first. */
const HEAD = 96 * 1024;

/** The parts of a JPEG follow each other with their lengths. One of a camera can lie on its side, and tells its size once it is shown. */
function sizeInJpeg(bytes) {
  for (let at = 2; at + 9 < bytes.length && bytes[at] === 0xff; at += 2 + bytes.readUInt16BE(at + 2)) {
    const part = bytes[at + 1];
    if (part === 0xe1) return null;
    if (part >= 0xc0 && part <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(part)) return [bytes.readUInt16BE(at + 7), bytes.readUInt16BE(at + 5)];
  }
  return null;
}
function sizeInWebp(bytes) {
  const kind = bytes.toString("latin1", 12, 16);
  if (kind === "VP8X") return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
  if (kind === "VP8 ") return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
  const both = kind === "VP8L" ? bytes.readUInt32LE(21) : 0;
  return both ? [(both & 0x3fff) + 1, ((both >>> 14) & 0x3fff) + 1] : null;
}
const KINDS = [
  { type: "image/png", begins: /^\x89PNG/, sizeIn: (bytes) => [bytes.readUInt32BE(16), bytes.readUInt32BE(20)] },
  { type: "image/jpeg", begins: /^\xff\xd8\xff/, sizeIn: sizeInJpeg },
  { type: "image/gif", begins: /^GIF8/, sizeIn: (bytes) => [bytes.readUInt16LE(6), bytes.readUInt16LE(8)] },
  { type: "image/webp", begins: /^RIFF[^]{4}WEBP/, sizeIn: sizeInWebp },
];
const kindOf = (bytes) => KINDS.find(({ begins }) => begins.test(bytes.toString("latin1", 0, 12)));

/** `{ width, height }` from the first bytes of a picture, so that it has its room before it is there. Nothing where they do not say it. */
function sizeOf(bytes) {
  try {
    const [width, height] = kindOf(bytes)?.sizeIn(bytes) ?? [];
    return width > 0 && height > 0 ? { width, height } : {};
  } catch {
    return {};
  }
}
const sizeIn = (base64 = "") => sizeOf(Buffer.from(base64.slice(0, HEAD), "base64"));
function sizeAt(file) {
  try {
    const handle = fs.openSync(file, "r");
    try {
      const bytes = Buffer.alloc(HEAD);
      return sizeOf(bytes.subarray(0, fs.readSync(handle, bytes, 0, HEAD, 0)));
    } finally {
      fs.closeSync(handle);
    }
  } catch {
    return {};
  }
}

/** `{ mediaType, base64 }` from a `data:` address. */
function fromAddress(address = "") {
  const [head = "", mediaType] = /^data:(image\/[\w.+-]+);base64,/.exec(address.slice(0, 80)) ?? [];
  return mediaType ? { mediaType, base64: address.slice(head.length) } : null;
}

/** A file can be named by its address. */
function pathOf(at = "") {
  try {
    return /^file:/i.test(at) ? fileURLToPath(at) : at;
  } catch {
    return at;
  }
}

/** One that was only named. Nothing else than a picture is read from there. */
async function fromFile(file) {
  const { size } = await fs.promises.stat(file);
  if (size > LARGEST) return null;
  const bytes = await fs.promises.readFile(file);
  const kind = kindOf(bytes);
  return kind ? { mediaType: kind.type, base64: bytes.toString("base64") } : null;
}

module.exports = { fromAddress, fromFile, pathOf, sizeAt, sizeIn };
