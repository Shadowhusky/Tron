// How a program tells its terminal to bring it back after a restart: the Program Resume Protocol, OSC 7577.
// https://www.superlogical.com/rex/docs/build/program-resume
const { createHash, randomBytes, timingSafeEqual } = require("node:crypto");

const REPORT = /\x1b\]7577;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
/** A report is made when it is sent. An older one is a recording. */
const WINDOW_S = 60;
const MOST_WORDS = 256;
const KEYS = new Set(["pid", "time", "mac", "argv", "cwd", "clear", "need"]);
const NUMBER = /^[1-9]\d*$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}(?:==)?|[A-Za-z0-9+/]{3}=?)?$/;
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const ABSOLUTE = process.platform === "win32" ? /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+)/i : /^\//;
const NAME = /^(?![-.]|[a-z]:)[^\\/]+$/i;

/** Every program in a terminal gets it. A file that is shown there, or a computer at the other end of ssh, does not know it. */
const TOKEN = "OSC7577_TOKEN";
const newToken = () => randomBytes(24).toString("base64url");

/** One that Tron itself was started with belongs to another terminal. The second name is from drafts of the protocol. */
function withoutToken(env) {
  const { [TOKEN]: _, PROGRAM_RESUME_TOKEN: __, ...others } = env;
  return others;
}

const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function decoded(text) {
  if (!BASE64.test(text)) return null;
  try {
    const plain = utf8.decode(Buffer.from(text, "base64"));
    return CONTROL.test(plain) ? null : plain;
  } catch {
    return null;
  }
}

function wordsIn(argv) {
  const words = argv.split(",").map(decoded);
  const isProgram = words[0] && (ABSOLUTE.test(words[0]) || NAME.test(words[0]));
  return isProgram && words.length <= MOST_WORDS && !words.includes(null) ? words : null;
}

/**
 * What the report `body` says of the program `pid`: the words that bring it back and the folder for them, or that nothing
 * does any more. Null for one that nobody with the token has written just now. `refused` is a true one that makes no sense,
 * and what was known of that program does not hold after it either. Without a `now` one of any age counts.
 */
function readReport(body, token, now = Date.now()) {
  const [, signed, mac] = /^([^]*):mac=([0-9a-f]{64})$/.exec(body) ?? [];
  if (!mac || !timingSafeEqual(createHash("sha256").update(`${signed}:${token}`).digest(), Buffer.from(mac, "hex"))) return null;
  const pairs = signed.split(":").map((pair) => /^([a-z]+)=([A-Za-z0-9_.,+/=-]*)$/.exec(pair)?.slice(1));
  const first = (key) => pairs.find((pair) => pair?.[0] === key)?.[1];
  const time = NUMBER.test(first("time") ?? "") ? Number(first("time")) : NaN;
  if (!(now === null ? time : Math.abs(now / 1000 - time) <= WINDOW_S)) return null;
  const pid = NUMBER.test(first("pid") ?? "") ? Number(first("pid")) : NaN;
  if (!Number.isSafeInteger(pid)) return null;

  const refused = { pid, time, refused: true };
  if (pairs.includes(undefined) || new Set(pairs.map(([key]) => key)).size < pairs.length || first("mac") !== undefined) return refused;
  if (!(first("need") ?? "pid").split(",").every((key) => KEYS.has(key))) return refused;
  const [argv, cwd, clear] = ["argv", "cwd", "clear"].map(first);
  if ((argv === undefined) === (clear === undefined) || (clear ?? "1") !== "1") return refused;
  const folder = cwd === undefined ? undefined : decoded(cwd);
  if (cwd !== undefined && !ABSOLUTE.test(folder ?? "")) return refused;
  if (clear) return { pid, time };
  const words = wordsIn(argv);
  return words ? { pid, time, words, folder } : refused;
}

module.exports = { REPORT, TOKEN, newToken, withoutToken, readReport };
