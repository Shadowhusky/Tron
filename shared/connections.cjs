// Both the Electron main process and the web host use the same discovery and
// verification rules. No command line, path or environment comes from the UI.
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const net = require("node:net");
const { createHash } = require("node:crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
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
/** Tailscale's own relays for Funnel. They are listed as peers, but nobody can sign in to them. */
const FUNNEL = "funnel-ingress-node";
function devices(status) {
  if (status?.BackendState !== "Running")
    throw Error(
      status?.BackendState === "NeedsLogin"
        ? "Tailscale is signed out."
        : "Tailscale is not running.",
    );
  const rows = [];
  for (const peer of Object.values(status.Peer || {})) {
    if (
      !peer ||
      peer.Expired ||
      peer.HostName === FUNNEL ||
      (peer.ID && peer.ID === status.Self?.ID) ||
      !Array.isArray(peer.TailscaleIPs)
    )
      continue;
    const ips = peer.TailscaleIPs.filter(
      (ip) => typeof ip === "string" && net.isIP(ip),
    );
    const host = ips.find((ip) => net.isIP(ip) === 4) || ips[0];
    if (!host) continue;
    const dns = clean(peer.DNSName).replace(/\.$/, "");
    const name = clean(peer.HostName) || dns.split(".")[0] || host;
    rows.push({ name, host, dns, online: peer.Online === true });
  }
  return rows.sort(
    (a, b) => Number(b.online) - Number(a.online) || byName(a, b),
  );
}
async function tailscale() {
  // Tests name another program, so that they never see the machines of whoever runs them.
  const binaries = process.env.TRON_TEST_TAILSCALE
    ? [process.env.TRON_TEST_TAILSCALE]
    : process.platform === "darwin"
      ? [
          "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
          "/opt/homebrew/bin/tailscale",
          "/usr/local/bin/tailscale",
        ]
      : process.platform === "win32"
        ? [
            path.join(
              process.env.ProgramFiles || "C:\\Program Files",
              "Tailscale",
              "tailscale.exe",
            ),
          ]
        : [
            "/usr/bin/tailscale",
            "/usr/local/bin/tailscale",
            "/snap/bin/tailscale",
          ];
  for (const file of binaries) {
    let data;
    try {
      const { stdout } = await run(file, ["status", "--json"], {
        timeout: 4000,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      });
      data = JSON.parse(stdout);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw Error("Tailscale did not answer. Check that it is running.");
    }
    return devices(data);
  }
  return [];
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
    return aliases(await file.readFile("utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw Error("Could not read ~/.ssh/config. Check its permissions.");
  } finally {
    await file?.close();
  }
}
const cache = new Map();
async function discover(source, refresh = false) {
  const load =
    source === "tailscale" ? tailscale : source === "openssh" ? openSSH : null;
  if (!load) throw Error("Unknown connection source");
  const old = cache.get(source);
  if (old && (old.pending || (!refresh && Date.now() < old.expires)))
    return old.pending || old.rows;
  const pending = load().then(
    (rows) => {
      cache.set(source, { rows, expires: Date.now() + 30000 });
      return rows;
    },
    (err) => {
      cache.delete(source);
      throw err;
    },
  );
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
