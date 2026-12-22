// Tron started from the Dock, or by the system, has no language, and neither has anything it starts. A shell then
// takes every byte of a Chinese name for a letter of its own.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");

const MAC = "/usr/share/locale";
const LINUX = ["/usr/lib/locale/C.utf8", "/usr/lib/locale/C.UTF-8"];

/** The language of a region like `en-GB` or `zh-Hans_CN`, or English where the system knows no such mixture. */
function languageOf(region, known) {
  const [, language, country] = /^([a-z]{2,3})(?:[-_][A-Z][a-z]{3})?[-_]([A-Z]{2})/.exec(region) ?? [];
  const own = `${language}_${country}.UTF-8`;
  return known(own) ? own : "en_US.UTF-8";
}

const regionOfMac = () => {
  try {
    return execFileSync("/usr/bin/defaults", ["read", "-g", "AppleLocale"], { encoding: "utf8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return "";
  }
};

/** Gives this process one, and with it everything it starts. A language somebody has set stays. */
function setLanguage(region) {
  const { env, platform } = process;
  if (platform === "win32" || env.LC_ALL || env.LC_CTYPE || env.LANG) return;
  if (platform === "darwin") env.LANG = languageOf(region ?? regionOfMac(), (name) => fs.existsSync(`${MAC}/${name}`));
  else if (LINUX.some((folder) => fs.existsSync(folder))) env.LANG = "C.UTF-8";
}

module.exports = { languageOf, setLanguage };
