import { callsIn, type Call } from "./shellCalls";

/** "danger" destroys something or reaches others. It is always asked, and twice. A "warning" says why somebody should look closer. */
export type DangerLevel = "danger" | "warning";

export interface DangerResult {
  level: DangerLevel;
  reason: string;
}

const danger = (reason: string): DangerResult => ({ level: "danger", reason });
const warning = (reason: string): DangerResult => ({ level: "warning", reason });

/** What a program gets, ready to be asked about. */
class Args {
  readonly list: string[];
  constructor(words: Call["words"]) {
    this.list = words.map(({ text }) => text);
  }
  /** Everything that is no option. */
  get names() {
    return this.list.filter((arg) => !/^-/.test(arg));
  }
  /** `-f` also in `-rf`, and the long ones by their name. In PowerShell they can be cut short: `-Rec`. */
  has(letters: string, ...long: string[]) {
    return this.list.some((arg) =>
      /^-[A-Za-z]+$/.test(arg) && [...letters].some((letter) => arg.slice(1).includes(letter)) || long.some((name) => arg === `--${name}` || arg.startsWith(`--${name}=`)));
  }
  is(...patterns: RegExp[]) {
    return patterns.every((pattern, i) => pattern.test(this.names[i] ?? ""));
  }
  some(pattern: RegExp) {
    return this.list.some((arg) => pattern.test(arg));
  }
}

type Rule = (args: Args, call: Call) => DangerResult | null | undefined | false;

const GONE = "Deletes whole folders for good";
const CLOUD_GONE = "Deletes something that is not on this computer";
const SYSTEM = /^(?:\/(?:etc|usr|bin|sbin|lib|lib64|boot|sys|proc|System|Library|private\/etc)(?:\/|$)|[A-Za-z]:\\+Windows)/i;
const DISK = /^\/dev\/(?:r?disk|sd|hd|vd|xvd|nvme|mmcblk)/;
const PASSING = /^(?:\/private)?\/(?:tmp|var\/folders)\//;

const removes: Rule = (args) => {
  if (args.some(/^-(?:rec|fo)/i) || args.has("rRf", "recursive", "force", "no-preserve-root") || args.some(/^\/s$/i)) return danger(GONE);
  if (args.names.some((name) => name.includes("*"))) return danger("Deletes many files at once");
  return args.names.some((name) => (/^\//.test(name) && !PASSING.test(name)) || /^~\/?$/.test(name)) && danger("Deletes outside of this folder");
};
const erases: Rule = () => danger("Erases a whole disk");
const powers: Rule = () => danger("Turns the computer off or restarts it");
const publishes = (verb: RegExp): Rule => (args) => args.is(verb) && danger("Publishes a package, and that cannot be taken back");
const uninstalls = (verb: RegExp, more?: Rule): Rule => (args, call) => more?.(args, call) || (args.is(verb) && warning("Removes a program"));
/** Most tools for a cloud say it the same way, also in one word: `apps:destroy`, `delete-bucket`. */
const reaches: Rule = (args) => args.names.slice(0, 5).some((name) => /(?:^|[-:])(?:delete|destroy|rm|rb|remove|terminate|purge|wipe|reset)(?:$|[-:])/.test(name)) && danger(CLOUD_GONE);

const EMPTIES = "Deletes data from the database";
const SQL: [RegExp, DangerResult][] = [
  [/\b(?:drop|truncate)\s+(?:(?:if\s+exists|materialized|only)\s+)*(?:database|table|schema|collection|index|view|user|role)\b/i, danger(EMPTIES)],
  [/\btruncate\s+\w/i, danger(EMPTIES)],
  [/\bdelete\s+from\s+[\w."`]+\s*(?:;|$)/i, danger("Deletes every row of the table")],
  [/\bupdate\s+[\w."`]+\s+set\b(?![^;]*\bwhere\b)/i, warning("Changes every row of the table")],
  [/\.(?:drop|dropDatabase|dropCollection)\s*\(|\.(?:remove|deleteMany)\s*\(\s*(?:\{\s*\}\s*)?\)/i, danger(EMPTIES)],
  [/\bflush(?:all|db)\b/i, danger(EMPTIES)],
];
const readSql = (text: string) => SQL.find(([pattern]) => pattern.test(text))?.[1];
const asksDatabase: Rule = (args, { input, before }) => readSql([...args.list, input, ...before.map(textOf)].join("\n"));

const pushes: Rule = (args) => {
  if (args.has("f", "force", "force-with-lease", "force-if-includes", "mirror") || args.names.slice(2).some((name) => name.startsWith("+"))) return danger("Overwrites what is on the server");
  return (args.has("d", "delete", "prune") || args.names.slice(2).some((name) => /^:./.test(name))) && danger("Deletes a branch on the server");
};
const UNSAVED = "Throws away changes that are not committed";
const GIT: Record<string, Rule> = {
  push: pushes,
  reset: (args) => args.has("", "hard", "merge") && danger(UNSAVED),
  clean: (args) => args.has("f", "force") && !args.has("n", "dry-run") && danger("Deletes files that are not in Git"),
  checkout: (args) => (args.has("f", "force") || args.names.slice(1).some((name) => /^(?:\.|:\/)$/.test(name)) ? danger(UNSAVED) : args.list.includes("--") && warning(UNSAVED)),
  switch: (args) => args.has("f", "force", "discard-changes") && danger(UNSAVED),
  restore: (args) => (!args.has("S", "staged") || args.has("W", "worktree")) && (args.names.slice(1).some((name) => /^(?:\.|:\/)$/.test(name)) ? danger(UNSAVED) : warning(UNSAVED)),
  branch: (args) => (args.list.includes("-D") || (args.has("d", "delete") && args.has("f", "force"))) && warning("Deletes a branch, also when it is not merged"),
  tag: (args) => args.has("d", "delete") && warning("Deletes a tag"),
  stash: (args) => (args.is(/./, /^clear$/) ? danger("Throws away everything that was stashed") : args.is(/./, /^drop$/) && warning("Throws away something that was stashed")),
  reflog: (args) => args.is(/./, /^(?:expire|delete)$/) && danger("Deletes what Git keeps to bring things back"),
  gc: (args) => args.some(/^--prune=(?:now|all)/) && danger("Deletes what Git keeps to bring things back"),
  "filter-branch": () => danger("Rewrites the whole history"),
  "filter-repo": () => danger("Rewrites the whole history"),
  worktree: (args) => args.is(/./, /^remove$/) && args.has("f", "force") && danger(UNSAVED),
  submodule: (args) => args.is(/./, /^deinit$/) && args.has("f", "force") && danger(UNSAVED),
};

const holds: Rule = (args) => {
  const [what = "", which = ""] = args.names;
  const verb = /^(?:system|volume|image|container|network|builder|compose)$/.test(what) ? which : what;
  if ((what === "volume" && /^(?:rm|remove|prune)$/.test(verb)) || (verb === "prune" && args.has("", "volumes")) || (/^(?:down|rm)$/.test(verb) && args.has("v", "volumes"))) return danger("Deletes the data that containers have stored");
  return /^(?:rm|rmi|remove|prune)$/.test(verb) && warning("Removes containers or images");
};

const node: Rule = (args, call) => publishes(/^publish$/)(args, call) || (args.has("g", "global") && uninstalls(/^(?:uninstall|remove|rm|un)$/)(args, call));
const python: Rule = (args, call) => publishes(/^publish$/)(args, call) || uninstalls(/^uninstall$/)(args, call);
const system = uninstalls(/^(?:remove|purge|autoremove|erase|uninstall|zap)$/);
const infra: Rule = (args) => (args.names.slice(0, 3).includes("destroy") ? danger("Takes down everything that it has set up") : args.some(/^--?auto-approve$/) && danger("Changes servers without asking"));

const RULES: Record<string, Rule> = {
  rm: removes, "remove-item": removes, ri: removes, rd: removes, rmdir: (args) => args.some(/^\/s$/i) && danger(GONE), del: removes, erase: removes,
  rimraf: () => danger(GONE), trash: () => null,
  shred: () => danger("Destroys files for good"), srm: () => danger("Destroys files for good"), cipher: (args) => args.some(/^\/w/i) && danger("Destroys files for good"),
  truncate: () => warning("Empties a file"), "clear-content": () => warning("Empties a file"),
  find: (args) => (args.list.includes("-delete") || args.some(/^-(?:exec|ok)(?:dir)?$/) && args.list.some((arg) => /(?:^|\/)(?:rm|unlink|shred)$/.test(arg))) && danger("Deletes everything that it finds"),
  fd: (args) => args.some(/^(?:-[xX]|--exec(?:-batch)?)$/) && args.list.includes("rm") && danger("Deletes everything that it finds"),
  mv: (args) => args.names.at(-1) === "/dev/null" && danger("Destroys what it moves"),
  rsync: (args) => args.some(/^--(?:delete|remove-source-files)/) && warning("Deletes files in one of the two folders"),
  robocopy: (args) => args.some(/^\/(?:mir|purge|move|mov)$/i) && warning("Deletes files in one of the two folders"),
  dd: (args) => args.some(/^of=/) && danger("Writes over a disk or a file, byte by byte"),
  mkfs: erases, newfs: erases, wipefs: erases, fdisk: erases, sfdisk: erases, parted: erases, diskpart: erases, "format-volume": erases, "clear-disk": erases, "initialize-disk": erases,
  format: (args) => args.some(/^[a-z]:/i) && danger("Erases a whole disk"),
  diskutil: (args) => args.some(/^(?:erase|partition|zero|random|secureerase|reformat|delete)/i) && danger("Erases a whole disk"),
  tee: (args) => !args.has("a", "append") && args.names.some((name) => SYSTEM.test(name)) && danger("Overwrites a file of the system"),
  crontab: (args) => args.has("r") && danger("Deletes everything that runs on a schedule"),
  tmutil: (args) => args.is(/^delete/) && danger("Deletes a backup"),
  vssadmin: (args) => args.is(/^delete$/i) && danger("Deletes a backup"),
  wsl: (args) => args.some(/^--unregister$/) && danger("Deletes a whole Linux with its files"),
  reg: (args) => args.is(/^delete$/i) && danger("Deletes settings of Windows"),
  "remove-itemproperty": () => danger("Deletes settings of Windows"), bcdedit: () => warning("Changes how Windows starts"),
  defaults: (args) => args.is(/^delete$/) && warning("Deletes settings of a program"),
  dscl: (args) => args.some(/^-delete$/) && danger("Deletes a user"), userdel: () => danger("Deletes a user"), deluser: () => danger("Deletes a user"),
  net: (args) => args.is(/^user$/i) && args.some(/^\/delete$/i) && danger("Deletes a user"),
  "set-executionpolicy": () => warning("Allows scripts that Windows would stop"),

  shutdown: powers, reboot: powers, halt: powers, poweroff: powers, "stop-computer": powers, "restart-computer": powers, init: (args) => args.is(/^[06]$/) && powers(args, null!),
  kill: (args) => args.list.slice(-1)[0] === "-1" && args.list.length > 1 && danger("Stops everything that runs"),
  killall: () => warning("Stops every program with that name"), pkill: () => warning("Stops every program that fits"),
  taskkill: (args) => args.some(/^\/f$/i) && warning("Stops a program by force"), "stop-process": (args) => args.some(/^-fo/i) && warning("Stops a program by force"),
  launchctl: (args) => args.is(/^(?:unload|remove|bootout|disable)$/) && warning("Turns off a service"),
  systemctl: (args) => (args.is(/^(?:poweroff|reboot|halt|kexec|suspend|hibernate)$/) ? powers(args, null!) : args.is(/^(?:disable|mask|stop)$/) && warning("Turns off a service")),
  service: (args) => args.names[1] === "stop" && warning("Turns off a service"), "stop-service": () => warning("Turns off a service"), sc: (args) => args.is(/^(?:delete|stop)$/i) && warning("Turns off a service"),
  chmod: (args) => (args.has("R", "recursive") || args.some(/^0?777$/)) && warning("Changes who may use many files, or lets everybody"),
  chown: (args) => args.has("R", "recursive") && warning("Changes who many files belong to"), icacls: (args) => args.some(/^\/t$/i) && warning("Changes who may use many files"), takeown: () => warning("Changes who files belong to"),
  iptables: (args) => args.has("F", "flush") && warning("Opens the firewall"), ufw: (args) => args.is(/^(?:disable|reset)$/) && warning("Opens the firewall"),

  git: (args, call) => {
    // `-C folder` and `-c name=value` stand before the verb.
    const at = args.list.findIndex((arg, i) => !/^-/.test(arg) && !/^-[cC]$/.test(args.list[i - 1] ?? ""));
    return at >= 0 && Object.hasOwn(GIT, args.list[at]) && GIT[args.list[at]](new Args(call.words.slice(-args.list.length + at)), call);
  },

  psql: asksDatabase, mysql: asksDatabase, mariadb: asksDatabase, sqlite3: asksDatabase, sqlcmd: asksDatabase, duckdb: asksDatabase, "clickhouse-client": asksDatabase, mongosh: asksDatabase, mongo: asksDatabase, "redis-cli": asksDatabase, bq: asksDatabase, cockroach: asksDatabase,
  dropdb: () => danger(EMPTIES), dropuser: () => danger("Deletes a user of the database"), mysqladmin: (args) => args.names.includes("drop") && danger(EMPTIES),
  prisma: (args) => (args.is(/^migrate$/, /^reset$/) || args.has("", "force-reset", "accept-data-loss")) && danger(EMPTIES),
  rails: (args) => args.is(/^db:(?:drop|reset|purge|truncate)/) && danger(EMPTIES), rake: (args) => args.is(/^db:(?:drop|reset|purge|truncate)/) && danger(EMPTIES),
  artisan: (args) => args.is(/^(?:migrate:(?:fresh|reset|refresh)|db:wipe)$/) && danger(EMPTIES), "manage.py": (args) => args.is(/^(?:flush|reset_db|sqlflush)$/) && danger(EMPTIES),
  sequelize: (args) => args.is(/^db:drop$/) && danger(EMPTIES), "sequelize-cli": (args) => args.is(/^db:drop$/) && danger(EMPTIES), typeorm: (args) => args.is(/^schema:drop$/) && danger(EMPTIES),

  npm: node, pnpm: node, yarn: node, bun: node, cargo: publishes(/^publish$/), gem: (args, call) => publishes(/^push$/)(args, call) || python(args, call), twine: publishes(/^upload$/), uv: publishes(/^publish$/), poetry: publishes(/^publish$/), hatch: publishes(/^publish$/),
  pip: python, pip3: python, pipx: python, brew: system, apt: system, "apt-get": system, dnf: system, yum: system, zypper: system, snap: system, flatpak: system, winget: system, choco: system, scoop: system,
  pacman: (args) => args.some(/^-R/) && warning("Removes a program"),

  docker: holds, podman: holds, nerdctl: holds, "docker-compose": holds, "podman-compose": holds,
  kubectl: (args) => args.names.includes("delete") && (args.some(/^(?:ns|namespaces?|pv|pvc|persistentvolume\w*|--all)(?:\/|$)/) ? danger : warning)("Deletes something in the cluster"),
  helm: (args) => args.is(/^(?:uninstall|delete)$/) && warning("Deletes something in the cluster"),
  terraform: infra, tofu: infra, pulumi: infra, cdk: infra, cdktf: infra, terragrunt: infra,
};
for (const name of ["aws", "gcloud", "gsutil", "az", "doctl", "fly", "flyctl", "heroku", "vercel", "netlify", "wrangler", "gh", "glab", "firebase", "supabase", "railway", "hcloud", "linode-cli", "oci", "eksctl", "kops"]) RULES[name] = reaches;

/** Only the program behind them counts. */
const LEADS_IN = new Set(["sudo", "doas", "env", "time", "nohup", "nice", "ionice", "command", "builtin", "exec", "caffeinate", "stdbuf", "timeout", "gtimeout", "arch", "noglob", "nocorrect", "setsid", "unbuffer", "xargs", "parallel", "then", "do", "else", "elif", "if", "while", "until", "!", "npx", "bunx", "pnpx", "bundle", "php", "start-process"]);
/** They start something in another place, and say where first. */
const ELSEWHERE = new Set(["docker", "podman", "nerdctl", "docker-compose", "kubectl", "ssh", "adb", "chroot", "su", "wsl"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "ash", "pwsh", "powershell", "cmd", "eval", "source", ".", "iex", "invoke-expression"]);
const CODE = /^(?:python[\d.]*|node|deno|bun|ruby|perl|php|osascript|tsx)$/;
const LOADS = new Set(["curl", "wget", "iwr", "irm", "invoke-webrequest", "invoke-restmethod", "fetch", "aria2c"]);
/** What stands in quotes there is a text, and nobody runs it. */
const ONLY_TEXT = new Set(["echo", "printf", "print", "say", "cowsay", "logger", "write-host", "write-output", "grep", "egrep", "fgrep", "zgrep", "rg", "ag", "ack", "git", "gh", "glab", "jq", "yq", "sed", "test", "[", "[[", "ls", "cat", "head", "tail", "wc", "diff", "cd", "mkdir", "touch", "cp", "open", "code", "man", "which", "select-string", "export", "alias", "curl", "wget"]);
/** They change nothing, also as the administrator. */
const LOOKS = /^(?:cat|ls|less|head|tail|e?grep|find|which|whoami|id|ps|top|df|du|lsof|stat|file|wc|sort|uniq|diff|true|echo|dmesg|journalctl|netstat|ss|powermetrics)$/;

/** `/usr/bin/rm`, `C:\Tools\rm.exe` and `\rm` are all rm. */
function nameOf(word = ""): string {
  const last = word.replace(/^.*\//, "");
  const bare = last.replaceAll("\\", "").toLowerCase();
  return Object.hasOwn(RULES, bare) ? bare : last.replace(/^.*\\/, "").replace(/\.(?:exe|cmd|bat|com)$/i, "").replace(/^mkfs\..*/, "mkfs").toLowerCase();
}
const isKnown = (word: string) => [RULES, LEADS_IN, SHELLS].some((names) => (names instanceof Set ? names.has(nameOf(word)) : Object.hasOwn(names, nameOf(word)))) || CODE.test(nameOf(word));
const textOf = ({ words, input }: Call) => [...words.slice(1).map(({ text }) => text), input].join(" ");

const DELETES_IN_CODE = /\brmtree\s*\(|\brm(?:dir)?(?:Sync)?\s*\([^)]*\brecursive\b|\brimraf\b|\b(?:system|popen|run|call|exec\w*|spawn\w*|check_\w+|do shell script)\b\s*\(?[^\n]*\brm\b[^\n]*-\w*[rRf]/;

const worst = (found: (DangerResult | null | undefined | false)[]): DangerResult | null =>
  found.find((one) => one && one.level === "danger") || found.find((one) => !!one) || null;

function judge(call: Call, depth: number): DangerResult | null {
  // `VAR=value` can stand before a program.
  const words = call.words.slice(Math.max(0, call.words.findIndex(({ text }) => !/^\w+\+?=/.test(text))));
  const [first, ...rest] = words;
  const name = nameOf(first?.text);
  const inner = (text: string) => (depth < 4 ? classify(text, depth + 1) : null);
  const behind = (from: typeof rest) => {
    const at = from.findIndex(({ text, quoted }) => !quoted && isKnown(text));
    return at < 0 ? null : judge({ ...call, words: from.slice(at), inside: [], writes: [] }, depth);
  };
  const found: Parameters<typeof worst>[0] = [
    call.writes.some((file) => DISK.test(file)) && danger("Writes over a whole disk"),
    call.writes.some((file) => SYSTEM.test(file)) && danger("Overwrites a file of the system"),
    call.writes.some((file) => /(?:^|\/)\.(?:bash|zsh|profile|gitconfig|ssh|config\/fish)/.test(file)) && warning("Overwrites the settings of a shell or of Git"),
  ];
  const args = new Args(rest);
  if (Object.hasOwn(RULES, name)) found.push(RULES[name](args, { ...call, words: rest }));
  if (LEADS_IN.has(name) || CODE.test(name)) found.push(behind(rest));
  if (ELSEWHERE.has(name)) found.push(inner(call.input), ...rest.map((word, i) => (!word.quoted && Object.hasOwn(RULES, nameOf(word.text)) && i > 0 ? behind(rest.slice(i)) : null)));
  if (name === "sudo" || name === "doas") found.push(!LOOKS.test(nameOf(args.names[0])) && warning("Runs as the administrator of the computer"));

  const isShell = SHELLS.has(name);
  const isCode = CODE.test(name);
  if (isShell || isCode) {
    // With a script or code of its own it reads what comes through the pipe, and does not run it.
    const isGiven = isShell ? args.names.length > 0 && !args.has("s") : args.names.length > 0 || args.some(/^-(?:m|c|e|p|-eval|-print)$/) || !!call.input;
    const loads = [...(isGiven ? [] : call.before), ...call.inside].some(({ words: [program] }) => LOADS.has(nameOf(program?.text)));
    if (loads) found.push(danger("Runs something from the internet that nobody has seen"));
    const texts = [call.input, ...(isGiven ? [] : call.before.filter((one) => !LOADS.has(nameOf(one.words[0]?.text))).map(textOf))];
    if (isShell) found.push(...texts.map(inner));
    if (DELETES_IN_CODE.test([...args.list, ...texts].join("\n"))) found.push(danger(GONE));
  }
  if (!ONLY_TEXT.has(name)) found.push(...rest.filter(({ text, quoted }) => quoted && /\s/.test(text)).map(({ text }) => (isCode ? null : inner(text))));
  return worst(found);
}

function classify(text: string, depth: number): DangerResult | null {
  if (/:\s*\(\)\s*\{\s*:\s*\|\s*:\s*&?\s*\}\s*;/.test(text)) return danger("Starts itself until the computer stands still");
  const sql = /^\s*(?:drop|truncate|delete|update)\s/i.test(text) && readSql(text);
  if (sql) return sql;
  const calls = callsIn(text);
  // A script can be written and started in one go.
  const written = calls.filter(({ words, input, writes }) => writes.length && (input || /^(?:echo|printf)$/.test(words[0]?.text)));
  const starts = ({ words }: Call, file: string) => words.slice(0, 3).some((word) => word.text.replace(/^\.\//, "") === file.replace(/^\.\//, ""));
  const scripts = written.filter(({ writes }) => calls.some((call) => (SHELLS.has(nameOf(call.words[0]?.text)) || call.words[0]?.text.includes("/")) && starts(call, writes[0])));
  return worst([...calls.map((call) => judge(call, depth)), ...(depth < 4 ? scripts.map((script) => classify(textOf(script), depth + 1)) : [])]);
}

/** Why a command deserves a second look, or null. */
export const classifyCommand = (command: string): DangerResult | null => classify(command, 0);

export const isDangerousCommand = (command: string): boolean => classifyCommand(command) !== null;

const RUNS = /run|exec|shell|bash|powershell|terminal|command|cmd|script|sql|query|eval|code/i;
/** The commands and queries among what a tool gets. The text of a mail or an issue is none. */
function commandsIn(value: unknown, isRun: boolean): string[] {
  if (typeof value === "string") return isRun ? [value] : [];
  if (!value || typeof value !== "object") return [];
  const { command, cmd = command, args } = value as Record<string, unknown>;
  const whole = typeof cmd === "string" && Array.isArray(args) ? [[cmd, ...args].join(" ")] : [];
  return [...whole, ...Object.entries(value).flatMap(([name, inner]) => commandsIn(inner, isRun || RUNS.test(name)))];
}
const TOOL_DESTROYS = /(?:^|[_.\s-])(?:delete|destroy|drop|erase|purge|remove|terminate|truncate|wipe)(?:$|[_.\s-])/i;
/** Why the use of a tool of another program deserves a second look: what it is called, or a command or a query among what it gets. */
export const classifyTool = (tool: string, args: unknown): DangerResult | null =>
  TOOL_DESTROYS.test(tool.replace(/([a-z])([A-Z])/g, "$1_$2")) ? danger("By its name it deletes something") : worst(commandsIn(args, RUNS.test(tool)).map(classifyCommand));
