// How to sign in over SSH: with what the person chose, and the way `ssh` in a terminal would do it.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { loginVariables } = require("./loginShell.cjs");

/** The keys that ssh tries when nobody names one. */
const USUAL_KEYS = ["id_ed25519", "id_ecdsa", "id_rsa"];
const AGENT_OF_WINDOWS = "\\\\.\\pipe\\openssh-ssh-agent";
/** How long to wait for the person's own shell to say which agent it uses. */
const PATIENCE_MS = 3000;

const inHome = (file) => file.replace(/^~(?=[\\/]|$)/, os.homedir());

/** Whether the patterns behind `Host` in an SSH config mean this machine. */
function isMeant(host, patterns) {
  const fits = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i").test(host);
  return patterns.some((pattern) => !pattern.startsWith("!") && fits(pattern)) && !patterns.some((pattern) => pattern.startsWith("!") && fits(pattern.slice(1)));
}

/** The agent that an SSH config names for a machine, like the one of a password manager, or null. */
function agentInConfig(text, host) {
  let meant = true;
  for (const line of text.split(/\r?\n/)) {
    const [, word = "", value = ""] = /^\s*([a-z]+)(?:\s*=\s*|\s+)(.+?)\s*$/i.exec(line) ?? [];
    if (/^host$/i.test(word)) meant = isMeant(host, value.split(/\s+/));
    else if (/^match$/i.test(word)) meant = /^all$/i.test(value);
    else if (/^identityagent$/i.test(word) && meant) return value.replace(/^"(.*)"$/, "$1");
  }
  return null;
}

async function agentFor(host) {
  const config = await fs.promises.readFile(path.join(os.homedir(), ".ssh", "config"), "utf8").catch(() => "");
  const named = agentInConfig(config, host);
  if (named === "none") return null;
  const [, variable] = /^(?:\$\{?(\w+)\}?|SSH_AUTH_SOCK)$/.exec(named ?? "SSH_AUTH_SOCK") ?? [null, null];
  if (named && variable === null) return inHome(named.replace(/^%d/, "~"));
  const name = variable ?? "SSH_AUTH_SOCK";
  // An app from the Dock has only the agent of the system.
  const own = await Promise.race([loginVariables(), new Promise((resolve) => setTimeout(resolve, PATIENCE_MS, process.env).unref())]);
  return own[name] || process.env[name] || (process.platform === "win32" ? AGENT_OF_WINDOWS : null);
}

/** The person's usual keys, and the name of the first that needs a passphrase. */
function usualKeys() {
  const { parseKey } = require("ssh2").utils;
  const keys = [];
  let locked = null;
  for (const name of USUAL_KEYS) {
    let key;
    try {
      key = fs.readFileSync(path.join(os.homedir(), ".ssh", name));
    } catch {
      continue;
    }
    const parsed = parseKey(key);
    if (!(parsed instanceof Error)) keys.push(key);
    else if (/encrypted|passphrase/i.test(parsed.message)) locked ??= `~/.ssh/${name}`;
  }
  return { keys, locked };
}

/** Asks which ways the machine takes, and tries those of them that there are. With Tailscale SSH, asking is enough. */
function oneByOne(username, ways) {
  const left = [{ type: "none" }, ...ways];
  return (taken, _partly, next) => {
    let way = left.shift();
    while (way && taken && !taken.includes(way.type === "agent" ? "publickey" : way.type)) way = left.shift();
    next(way ? { ...way, username } : false);
  };
}

const LOCKED = "SSH key is locked";
const NO_KEYS = "SSH agent not available on the Tron host. Select a key file or password.";
const SECOND_STEP = "The machine asks for more than a password";

/**
 * What ssh2 needs to sign in with `authMethod`: `password`, `key`, or `agent` for whatever keys the person has.
 * `whyNot(error)` is null for what does not end the attempt, or an error that knows more.
 */
async function waysIn({ authMethod, host, username, password, privateKeyPath, passphrase }) {
  if (authMethod === "key")
    return { options: { ...(privateKeyPath && { privateKey: fs.readFileSync(inHome(privateKeyPath)) }), ...(passphrase && { passphrase }) }, whyNot: (error) => error };

  if (authMethod === "password") {
    let more = false;
    // Some machines take a password only as the answer to a question.
    const prompt = (_name, _instructions, _language, questions, answer) => {
      more = questions.some(({ prompt }) => !/pass|密码|密碼|:\s*$/i.test(prompt) || /code|token|otp|verif/i.test(prompt));
      answer(more ? [] : questions.map(() => password));
    };
    return {
      options: { authHandler: oneByOne(username, [{ type: "password", password }, { type: "keyboard-interactive", prompt }]) },
      whyNot: (error) => (more && error.level === "client-authentication" ? new Error(SECOND_STEP) : error),
    };
  }

  const agent = await agentFor(host);
  const { keys, locked } = usualKeys();
  return {
    options: { authHandler: oneByOne(username, [...(agent ? [{ type: "agent", agent }] : []), ...keys.map((key) => ({ type: "publickey", key }))]) },
    whyNot: (error) => {
      if (error.level === "agent") return null;
      if (error.level !== "client-authentication") return error;
      if (locked) return new Error(`${LOCKED}: ${locked}`);
      return agent || keys.length ? error : new Error(NO_KEYS);
    },
  };
}

/** Signs in and leaves again. `trust` is what `connections.verify` gave. */
async function tryToSignIn(config, trust) {
  let way;
  try {
    way = await waysIn(config);
  } catch (error) {
    return { success: false, error: error.message };
  }
  const client = new (require("ssh2").Client)();
  return new Promise((resolve) => {
    const end = (error) => {
      clearTimeout(timer);
      client.end();
      resolve(error ? { success: false, error: trust.error() || error } : { success: true });
    };
    const timer = setTimeout(end, 10_000, "Connection timed out");
    client.on("ready", () => end());
    client.on("close", () => end("Connection closed"));
    client.on("error", (error) => {
      const why = way.whyNot(error);
      if (why) end(why.message);
    });
    try {
      client.connect({ ...trust.options, host: config.host, port: config.port || 22, username: config.username, readyTimeout: 10_000, ...way.options });
    } catch (error) {
      end(error.message);
    }
  });
}

module.exports = { waysIn, tryToSignIn, agentInConfig };
