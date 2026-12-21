// Keys and passwords in our files. Each one is sealed with a key of this run, and that
// key travels with it, sealed by the system's keychain. So there is no key file to lose,
// and every value opens on its own.
const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");

const MARK = "tron-sealed:1:";
const NAMES = new Set(["apiKey", "savedPassword", "savedPassphrase", "deviceToken", "toolSecret"]);

const isSealed = (value) => typeof value === "string" && value.startsWith(MARK);
const isSecret = (name, value) => NAMES.has(name) && typeof value === "string" && value !== "";
const inside = (value) => (value && typeof value === "object" ? Object.entries(value) : []);

/** Whether a value has a key or password somewhere in it. */
const holdsSecret = (value, like = () => true) =>
  inside(value).some(([name, child]) => (isSecret(name, child) ? like(child) : holdsSecret(child, like)));

/** For whoever asks what a file holds: a secret nobody could open counts as missing. */
const withoutSealed = (value) =>
  JSON.parse(JSON.stringify(value), (name, child) => (isSecret(name, child) && isSealed(child) ? undefined : child));

/**
 * What could not be opened this time stays in the file, because the next start may be able to.
 * Rows of a list are the same when they have the same id. A new value takes the old one's place.
 */
function keepSealed(before, after) {
  if (Array.isArray(before) && Array.isArray(after)) {
    for (const row of before) keepSealed(row, row?.id && after.find((other) => other?.id === row.id));
  } else if (after && typeof after === "object") {
    for (const [name, old] of inside(before)) {
      if (!isSecret(name, old)) keepSealed(old, after[name]);
      else if (isSealed(old) && !after[name]) after[name] = old;
    }
  }
  return after;
}

class Vault {
  #own;
  #unwrap;
  #keys = new Map();

  /** `own` is the key of this run and the same key sealed by the keychain. Without a keychain there is none. */
  constructor(own, unwrap) {
    this.#own = own;
    this.#unwrap = unwrap;
    if (own) this.#keys.set(own.wrapped, Promise.resolve(own.key));
  }

  /** False where the system has no keychain. Then only the rights of the file protect what is in it. */
  get seals() {
    return !!this.#own;
  }

  /** Something in a file could not be opened. */
  locked = false;

  seal(text) {
    if (!this.#own || isSealed(text)) return text;
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#own.key, iv);
    const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
    return `${MARK}${this.#own.wrapped}:${Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64")}`;
  }

  async open(sealed) {
    if (!isSealed(sealed)) return sealed;
    const [wrapped, packed] = sealed.slice(MARK.length).split(":");
    if (!this.#keys.has(wrapped)) this.#keys.set(wrapped, Promise.resolve(this.#unwrap(wrapped)));
    const key = await this.#keys.get(wrapped);
    const bytes = Buffer.from(packed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(bytes.subarray(12, 28));
    return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString("utf8");
  }

  /** Opens every secret in a value. One that does not open stays sealed. */
  async openIn(value) {
    const opening = [];
    const look = (holder) => {
      for (const [name, child] of inside(holder)) {
        if (!isSecret(name, child)) look(child);
        else if (isSealed(child))
          opening.push(
            this.open(child).then(
              (text) => void (holder[name] = text),
              () => void (this.locked = true),
            ),
          );
      }
    };
    look(value);
    await Promise.all(opening);
    return value;
  }

  /** For `JSON.stringify`. */
  sealing = (name, value) => (isSecret(name, value) ? this.seal(value) : value);
}

module.exports = { Vault, isSealed, holdsSecret, withoutSealed, keepSealed };
