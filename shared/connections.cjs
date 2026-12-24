// Both the Electron main process and the web host use the same discovery and
// verification rules. No command line, path or environment comes from the UI.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const net = require("node:net");
const { createHash } = require("node:crypto");
const { existsSync } = require("node:fs");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { loginVariables } = require("./loginShell.cjs");
/** Takes a while to load, so it is not loaded before somebody connects. */
const newClient = () => new (require("ssh2").Client)();
const run = promisify(execFile);
const clean = (s) =>
  typeof s === "string"
    ? s
        .replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, "")
        .trim()
        .slice(0, 255)
    : "";
const byName = (a, b) =>
  a.name.localeCompare(b.name, undefined, { numeric: true });
/** Neither machines of the person nor anything to sign in to: relays for Funnel, people a machine is shared with, and the exits of a VPN. */
const isMachine = (peer) =>
  peer.HostName !== "funnel-ingress-node" && !peer.ShareeNode && !(peer.ExitNodeOption && peer.Location);
/** Everything on the network, those that answer first and last those that have to sign in again. */
function devices(status) {
  const rows = [];
  for (const peer of Object.values(status.Peer || {})) {
    if (!peer || !isMachine(peer) || (peer.ID && peer.ID === status.Self?.ID) || !Array.isArray(peer.TailscaleIPs)) continue;
    const ips = peer.TailscaleIPs.filter((ip) => typeof ip === "string" && net.isIP(ip));
    const host = ips.find((ip) => net.isIP(ip) === 4) || ips[0];
    if (!host) continue;
    const dns = clean(peer.DNSName).replace(/\.$/, "");
    // The name it goes by in Tailscale, which somebody may have changed there. A phone calls itself localhost.
    const name = dns.split(".")[0] || clean(peer.HostName) || host;
    rows.push({ name, host, dns, online: peer.Online === true && !peer.Expired, ...(peer.Expired && { expired: true }) });
  }
  const rank = ({ online, expired }) => (online ? 0 : expired ? 2 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || byName(a, b));
}

const { env, platform } = process;
const WINDOWS_FOLDER = path.join(env.ProgramFiles || "C:\\Program Files", "Tailscale");
/** Where its command is. On a Mac that is the same file as the app. */
const COMMANDS = {
  darwin: ["/Applications/Tailscale.app/Contents/MacOS/Tailscale", path.join(os.homedir(), "Applications/Tailscale.app/Contents/MacOS/Tailscale"), "/opt/homebrew/bin/tailscale", "/usr/local/bin/tailscale"],
  win32: [path.join(WINDOWS_FOLDER, "tailscale.exe")],
  linux: ["/usr/bin/tailscale", "/usr/local/bin/tailscale", "/snap/bin/tailscale", "/run/current-system/sw/bin/tailscale"],
};
/** What a person opens to sign in or to start it. */
const APPS = { darwin: ["/Applications/Tailscale.app"], win32: [path.join(WINDOWS_FOLDER, "tailscale-ipn.exe")] };
const TROUBLES = { NeedsLogin: "signed-out", NeedsMachineAuth: "waiting" };

const runTailscale = (command, words, timeout) =>
  run(command, words, {
    timeout,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true,
    // Without a terminal around it, the one file on a Mac takes itself for the app and refuses.
    env: { ...env, TAILSCALE_BE_CLI: "1" },
  });

/** Null when there is no such command. */
async function askTailscale(command) {
  try {
    // A busy computer takes a few seconds to start it.
    const status = JSON.parse((await runTailscale(command, ["status", "--json"], 10_000)).stdout);
    return status.BackendState === "Running" ? { command, status } : { trouble: TROUBLES[status.BackendState] ?? "stopped" };
  } catch (error) {
    if (error.code === "ENOENT") return null;
    return { trouble: error.killed ? "silent" : "stopped" };
  }
}

/** What it says while it is connected, or why it is not and what to open about it. */
async function connectedTailscale() {
  // Tests name another program, so that they never see the machines of whoever runs them.
  const commands = env.TRON_TEST_TAILSCALE ? [env.TRON_TEST_TAILSCALE] : (COMMANDS[platform] ?? []);
  let found = null;
  for (const command of commands) {
    const answer = await askTailscale(command);
    if (answer?.status) return answer;
    found ??= answer;
  }
  if (!found) return { trouble: "missing" };
  const app = (APPS[platform] ?? []).find((file) => existsSync(file));
  return { ...found, ...(app && { app }) };
}

/** The machines, or why there are none. */
async function tailscale() {
  const { status, trouble, app } = await connectedTailscale();
  return status ? { machines: devices(status) } : { machines: [], trouble, ...(app && { app }) };
}

const PEM = (kind) => new RegExp(`-----BEGIN ${kind}-----[^-]+-----END ${kind}-----`, "g");
/** The first time it is made while Tailscale waits, which takes half a minute. */
const MAKES_CERTIFICATE = 180_000;

/**
 * A certificate for the name that this computer has in Tailscale, which every browser there trusts. Tailscale renews it
 * by itself when it is asked in time. Whoever asks gets the key, so it goes nowhere else.
 */
async function certificate() {
  const { command, status, ...trouble } = await connectedTailscale();
  if (!status) return trouble;
  const [name] = status.CertDomains ?? [];
  if (!name) return { trouble: "no-https" };
  try {
    const { stdout } = await runTailscale(command, ["cert", "--cert-file=-", "--key-file=-", name], MAKES_CERTIFICATE);
    const [cert, key] = [stdout.match(PEM("CERTIFICATE"))?.join("\n"), stdout.match(PEM("(?:EC |RSA )?PRIVATE KEY"))?.[0]];
    return cert && key ? { name, cert, key } : { trouble: "no-certificate" };
  } catch (error) {
    return { trouble: "no-certificate", detail: clean(String(error.stderr ?? "").trim().split("\n")[0]) };
  }
}

// Static, direct aliases only. Never evaluate Match exec, Include, ProxyCommand
// or shell expansion, and never turn a wildcard into a connection target.
function aliases(text) {
  const hosts = new Map();
  let section = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const pair = /^([a-z]+)(?:\s*=\s*|\s+)(.+)$/i.exec(line);
    if (!pair) continue;
    const directive = pair[1].toLowerCase();
    const value = pair[2]
      .replace(/\s+#.*$/, "")
      .trim()
      .replace(/^"([^"]+)"$/, "$1");
    if (directive === "match") {
      section = [];
      continue;
    }
    if (directive === "host") {
      section = [];
      for (const name of value.split(/\s+/)) {
        if (!/^[\w.-]{1,255}$/.test(name) || name.startsWith("-")) continue;
        const id = name.toLowerCase();
        if (!hosts.has(id)) hosts.set(id, { name });
        section.push(hosts.get(id));
      }
    } else if (
      [
        "hostname",
        "user",
        "port",
        "identityfile",
        "proxyjump",
        "proxycommand",
      ].includes(directive)
    ) {
      for (const item of section) item[directive] ??= value;
    }
  }
  const entries = [];
  for (const h of hosts.values()) {
    if ([h.proxyjump, h.proxycommand].some((v) => v && v !== "none")) continue;
    const port = Number(h.port || 22),
      host = h.hostname || h.name;
    if (
      (!/^[a-z\d.:-]+$/i.test(host) && !/^\w[\w.-]*$/.test(host)) ||
      !Number.isInteger(port) ||
      port < 1 ||
      port > 65535
    )
      continue;
    const item = { name: h.name, host, port };
    if (h.user && /^[\w.@-]+$/.test(h.user)) item.username = h.user;
    if (
      h.identityfile &&
      h.identityfile !== "none" &&
      /^(?:~\/|\/|[a-z]:[\\/])/i.test(h.identityfile) &&
      !/[\x00-\x1f$%]/.test(h.identityfile)
    )
      item.privateKeyPath = h.identityfile;
    entries.push(item);
  }
  return entries.sort(byName);
}
async function openSSH() {
  let file;
  try {
    file = await fs.open(path.join(os.homedir(), ".ssh", "config"), "r");
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > 1024 * 1024) throw Error();
    return { machines: aliases(await file.readFile("utf8")) };
  } catch (error) {
    return { machines: [], ...(error.code !== "ENOENT" && { trouble: "unreadable" }) };
  } finally {
    await file?.close();
  }
}
const cache = new Map();
async function discover(source, refresh = false) {
  // Whoever looks for machines signs in to one soon, and a slow startup file should not be waited for then.
  void loginVariables();
  const load =
    source === "tailscale" ? tailscale : source === "openssh" ? openSSH : null;
  if (!load) throw Error("Unknown connection source");
  const old = cache.get(source);
  if (old && (old.pending || (!refresh && Date.now() < old.expires)))
    return old.pending || old.found;
  const pending = load().then((found) => {
    // Whoever has just started Tailscale wants to see its machines now.
    if (found.trouble) cache.delete(source);
    else cache.set(source, { found, expires: Date.now() + 30000 });
    return found;
  });
  cache.set(source, { pending });
  return pending;
}

function endpoint(config) {
  const { host, port = 22 } = config;
  if (
    typeof host !== "string" ||
    !host ||
    host.length > 255 ||
    /[\s\x00-\x1f\/\\@?#]/.test(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  )
    throw Error("Enter a valid SSH host and port (1–65535).");
  return { host, port };
}
// One TCP handshake. A refusal still proves that the machine is up.
function reach(config) {
  const addr = endpoint(config);
  return new Promise((resolve) => {
    let started = performance.now();
    const restart = () => (started = performance.now());
    const socket = net.connect(addr);
    const finish = (open, up) => {
      const ms = up ? Math.max(1, Math.round(performance.now() - started)) : null;
      socket.destroy();
      resolve({ open, ms });
    };
    socket.setTimeout(4000, () => finish(false, false));
    socket.on("lookup", restart);
    socket.on("connectionAttempt", restart);
    socket.on("connect", () => finish(true, true));
    socket.on("error", (e) => finish(false, e.code === "ECONNREFUSED"));
  });
}
const fingerprint = (key) =>
  "SHA256:" +
  createHash("sha256").update(key).digest("base64").replace(/=+$/, "");
function verify(config, profiles) {
  const { host, port } = endpoint(config);
  const saved = profiles.find(
    (p) =>
      p.host.toLowerCase() === host.toLowerCase() &&
      p.port === port &&
      p.fingerprint,
  );
  const pin = saved?.fingerprint || config.fingerprint;
  if (!pin)
    throw Error("Verify the SSH host key in SSH Connection before connecting.");
  let mismatch = false;
  return {
    options: {
      hostVerifier(key) {
        mismatch = fingerprint(key) !== pin;
        return !mismatch;
      },
    },
    error: () =>
      mismatch
        ? "SSH host key changed. Connection blocked. Verify the new fingerprint with the server administrator."
        : null,
    pin,
  };
}
// Stop at server identification. No password, agent or key file is used.
function inspectHost(config) {
  const addr = endpoint(config);
  const client = newClient();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => finish(null, "SSH handshake timed out. Check the host and port."),
      10000,
    );
    let done = false;
    function finish(pin, error) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (pin) resolve(pin);
      else reject(Error(error));
      queueMicrotask(() => client.destroy());
    }
    client.on("error", (err) =>
      finish(null, "SSH handshake failed. " + err.message),
    );
    client.on("close", () => finish(null, "Host closed the SSH handshake."));
    try {
      client.connect({
        ...addr,
        username: "tron",
        readyTimeout: 9500,
        hostVerifier(key) {
          finish(fingerprint(key));
          return false;
        },
      });
    } catch (error) {
      finish(null, error.message);
    }
  });
}
/** Asks an open connection for an answer now. Without one in time it is cut, and counts as lost. */
function check(client, within) {
  const lost = setTimeout(() => client.destroy(), within);
  try {
    // ssh2 has no public call for its keepalive. Every server answers this one, and there is nothing to cancel.
    client.unforwardIn("127.0.0.1", 0, () => clearTimeout(lost));
  } catch {
    clearTimeout(lost);
    client.destroy();
  }
}
module.exports = {
  certificate,
  newClient,
  devices,
  aliases,
  discover,
  reach,
  inspectHost,
  verify,
  fingerprint,
  check,
};
