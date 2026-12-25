import { LOCAL_MACHINE } from "./machines";

// Common English glue words that never appear as shell arguments
const NL_INDICATORS = new Set([
  "the",
  "a",
  "an",
  "my",
  "me",
  "i",
  "you",
  "your",
  "we",
  "our",
  "its",
  "his",
  "her",
  "their",
  "all",
  "some",
  "any",
  "how",
  "what",
  "where",
  "why",
  "when",
  "which",
  "who",
  "if",
  "is",
  "are",
  "was",
  "were",
  "be",
  "been",
  "being",
  "am",
  "do",
  "does",
  "did",
  "has",
  "have",
  "had",
  "will",
  "would",
  "could",
  "should",
  "shall",
  "might",
  "may",
  "can",
  "cannot",
  "and",
  "or",
  "but",
  "for",
  "to",
  "in",
  "of",
  "on",
  "at",
  "by",
  "with",
  "from",
  "about",
  "into",
  "that",
  "this",
  "these",
  "those",
  "it",
  "out",
  "up",
  "not",
  "don't",
  "doesn't",
  "didn't",
  "isn't",
  "aren't",
  "won't",
  "can't",
  "couldn't",
  "shouldn't",
  "wouldn't",
  "there",
  "then",
  "than",
  "also",
  "just",
  "like",
  "still",
  "already",
  "currently",
  "please",
  "need",
  "want",
  "try",
  "know",
  "think",
  "look",
  "see",
  "give",
  "get",
  "let",
  "something",
  "anything",
  "everything",
  "nothing",
  // Prepositions commonly used in file/code requests
  "under",
  "inside",
  "within",
  "below",
  "above",
  "near",
  "between",
  "through",
  "without",
  "before",
  "after",
  "during",
  "behind",
  "beside",
  // Common request verbs/adverbs
  "every",
  "each",
  "make",
  "ensure",
  "maybe",
  "probably",
  "called",
  "named",
]);

// Words that almost always start a natural language question/request,
// even though some (e.g. "what") are real executables on macOS/BSD.
const QUESTION_STARTERS = new Set([
  "what",
  "why",
  "how",
  "where",
  "when",
  "who",
  "can",
  "could",
  "should",
  "would",
  "will",
  "does",
  "do",
  "is",
  "are",
  "was",
  "were",
  "has",
  "have",
  "please",
  "tell",
  "explain",
  "describe",
  "show",
  "help",
  "list",
]);

/** What no shell reads: data and pages, lists, lines of a log, and "zsh: command not found". A letter with a colon is a drive. */
const NO_COMMAND = [
  /^\{\s*(?:(["'])[^"'\n]*\1\s*:|\}$)/,
  /^\[(?:["'{\]]|-?\d|\[(?=["'{\d-]))/,
  /^(["'])[^"'\n]*\1\s*[:,]/,
  /^<(?:\/?[a-z][\w-]*(?:\s[^<>]*)?\/?>|!|\?xml)/i,
  /^(?:[-*•–]|\d+[.)])\s+\S/,
  /^\d[\d.,:/-]*(?:T[\d:.]+Z?)?(?:\s|$)/,
  /^[^\s:=/\\$"'`({[]{2,}:(?:\s|$)/,
  /^(?:p?npm|yarn|bun) (?:ERR!|(?:error|warn)\b)/i,
  /^diff --git /,
];
/** What only a shell reads: loops and conditions, functions, assignments, groups, and signs that stand for something else. */
const ONLY_SHELL = [
  /^(?:for|select)\s+\w+\s+in\b[^]*[;\n]\s*do\b/,
  /^(?:while|until)\s[^]*[;\n]\s*do\b/,
  /^if\s[^]*[;\n]\s*then\b/,
  /^case\s[^]*\sin\b[^]*\)/,
  /^(?:for|foreach|if|while|switch)\s*\(/,
  // fish
  /^(?:for|while|if|switch|begin|function)\b[^]*[;\n]\s*end\s*(?:[|&;>]|$)/,
  /^(?:function\s+[\w-]+|[\w-]+\s*\(\))\s*\{/,
  /^[A-Za-z_]\w*\+?=/,
  /^[$`]\S/,
  /^!(?:\s\w|\S)/,
  /^(?:\[\[?\s|\(\(|\{\s|\((?=\w)[^]*\)\s*(?:[|&;>]|$))/,
  /^(?:\.{2,}|~|-)$/,
  // Whatever a here-document says, it is a command.
  /^\S[^\n]*<<-?\s*(["']?)([A-Za-z_]\w*)\1[^\n]*\n(?:[^]*\n)?\s*\2\s*$/,
  // PowerShell
  /@(["'])\r?\n[^]*\n\1@/,
  /^[A-Z][a-z]+-[A-Z]\w+(?:\s|$)/,
  /^\[[\w.]+\]::/,
];

/** They mean nothing to a shell without the others that belong to them, as above. Everywhere else they are words. */
const HALF_SHELL = new Set(["for", "while", "until", "if", "then", "elif", "else", "fi", "case", "esac", "do", "done", "in", "continue", "break", "return"]);

/** Programs whose names are words of a sentence too, so what follows them has to look like a command. */
const ALSO_WORDS = new Set([
  "as", "at", "batch", "cancel", "capture", "check", "clear", "code", "command", "compare", "compress", "convert", "cut", "date", "disable", "display", "dot", "enable", "env", "erase", "exit", "expand",
  "export", "false", "fetch", "file", "find", "finger", "fold", "free", "group", "groups", "head", "help", "history", "host", "hub", "import", "info", "install", "jobs", "join", "kill", "last", "leave",
  "less", "link", "local", "locate", "lock", "log", "login", "look", "mail", "make", "man", "map", "merge", "more", "mount", "nice", "open", "paste", "patch", "play", "print", "read", "rename", "reset", "route",
  "run", "screen", "script", "search", "see", "select", "set", "sleep", "sort", "source", "split", "start", "stop", "strip", "sum", "switch", "tail", "test", "time", "top", "trace", "trap", "true",
  "type", "update", "users", "view", "wait", "watch", "what", "where", "which", "who", "write", "yes",
]);

/** So are these, but only some words can follow them. */
const THEIR_OWN: Record<string, RegExp> = {
  go: /^(?:bug|build|clean|doc|env|fix|fmt|generate|get|help|install|list|mod|run|telemetry|test|tool|version|vet|work)$/,
  next: /^(?:analyze|build|dev|help|info|lint|start|telemetry|typegen|upgrade)$/,
};

/** They take any words at all. */
const TAKES_WORDS = new Set(["echo", "printf", "say", "cowsay", "figlet", "write-host", "write-output"]);

/** They run the command that follows. */
const RUNS_OTHERS = new Set(["sudo", "doas", "time", "nohup", "nice", "env", "exec", "command", "builtin", "watch", "caffeinate", "arch"]);

/** Words that tell of a sentence even behind the name of a program, where "a", "up" or "all" may well be arguments. */
const TELLING = new Set([
  "the", "an", "my", "me", "you", "your", "we", "our", "its", "his", "her", "their", "them", "how", "what", "where", "why", "when", "which", "who", "is", "are", "was", "were", "be", "been", "being",
  "does", "did", "has", "have", "had", "would", "could", "should", "might", "cannot", "and", "but", "with", "from", "about", "that", "this", "these", "those", "it", "not", "there", "then", "than", "also",
  "because", "instead", "again", "something", "anything", "everything", "nothing", "every", "each", "called", "named", "to", "into", "onto", "for", "of", "by", "in", "inside", "within", "without",
  "between", "through", "during", "under", "below", "above", "near", "behind", "before", "after", "until",
]);

/** Behind the name of a program they say something about it. */
const ABOUT_IT = /^(?:is|are|was|does|did|has|will|would|should|can|could|cannot|not|keeps?|fails?|failed|says?|gives?|gave|throws?|crash(?:es|ed)?|hangs?|needs?|seems?|stopped|broke|\w+n['’]t|all|some|any|every|each|everything)$/;

const POLITE = /\b(?:please|thanks|thank you)\b/i;
/** Particles that a Chinese request has and a file name hardly ever. */
const CHINESE_REQUEST = /[帮请吗呢]|怎么|什么|如何|一下|为何/;

/** What stands in quotes can be anything. A quote inside of a word is an apostrophe. */
const withoutQuotes = (text: string) => text.replace(/(^|[\s=(;|&])(["'])(?:\\[^]|(?!\2)[^\\])*\2/g, "$1''");

/** A program given by its path is always a command, in quotes too, and in PowerShell after an &. */
const BY_PATH = /^(?:&\s*)?["']?(?:~|\.{1,2}|[a-zA-Z]:)?[/\\]/;

const isProgram = (word: string) => isKnownExecutable(word) || isScannedCommand(word) || !!programExists(word) || BY_PATH.test(word);
const isAny = (patterns: RegExp[], text: string) => patterns.some((pattern) => pattern.test(text));
/** Programs are lower case, but for a few that everybody knows. In capitals only, like DIR, it can be one again. */
const startsSentence = (word: string) => /^[A-Z][a-z'’]+[,.!?]?$/.test(word) && !UNAMBIGUOUS_COMMANDS.has(word);

/** Whether one line, or a part of it, has the words of a sentence. Its quotes are empty already. */
function isSentence(text: string): boolean {
  const words = text.split(/\s+/);
  const [first, second] = words.map((word) => word.toLowerCase());
  if (HALF_SHELL.has(first)) return true;
  // Alone it would never end. It is an answer.
  if (first === "yes") return !/[|>&;]/.test(text);
  if (words.length < 2) return false;

  // A capital starts a sentence.
  const program = isProgram(first) && words[0] === first;
  if (program && TAKES_WORDS.has(first)) return false;
  const others = words.slice(1).join(" ");
  if (program && RUNS_OTHERS.has(first) && (isProgram(second) || isAny(ONLY_SHELL, others))) return isDefinitelyNaturalLanguage(others);

  // If the first word is a question/request starter, it's natural language
  if (QUESTION_STARTERS.has(first)) return true;
  if (POLITE.test(text) || CHINESE_REQUEST.test(text)) return true;
  if (program && /^--?\w/.test(second)) return false;

  if (program && !ALSO_WORDS.has(first)) {
    if (first === "cd") return /^(?:in)?to$|^back$/.test(second);
    if (THEIR_OWN[first] && !THEIR_OWN[first].test(second)) return true;
    if (words.length > 2 && ABOUT_IT.test(second)) return true;
    const telling = words.slice(1).filter((word) => word === "I" || TELLING.has(word.toLowerCase().replace(/[,.?!]$/, ""))).length;
    return telling >= 2 || (telling === 1 && words.length >= (THEIR_OWN[first] ? 3 : 4));
  }

  // Check if any word (after the first) is a natural language indicator
  let nlCount = 0;
  for (let i = 1; i < words.length; i++) {
    if (NL_INDICATORS.has(words[i].toLowerCase())) nlCount++;
  }
  // If 2+ NL words, or if the second word is NL, it's natural language.
  // For longer inputs (4+ words), even a single NL word is strong evidence
  // e.g. "Find json file under /path" — "under" alone signals NL intent.
  if (nlCount >= 2) return true;
  if (NL_INDICATORS.has(second)) return true;
  if (words.length >= 4 && nlCount >= 1) return true;
  return false;
}

/** Words of a sentence anywhere. Behind a program and a semicolon another one can follow, whatever it gets: `clear; echo the end of it`. */
function hasNaturalLanguagePattern(input: string): boolean {
  const text = withoutQuotes(input.trim());
  const [start, ...others] = text.split(/\s*(?:[;|\n]+|&&)\s*/);
  const first = (part: string) => part.split(/\s/, 1)[0];
  if (!isProgram(first(start)) || RUNS_OTHERS.has(first(start)) || first(start) === "yes") return isSentence(text);
  const loops = /\b(?:do\b[^]*\bdone|then\b[^]*\bfi)\b/.test(text);
  return isSentence(start) || others.some((other) => !isProgram(first(other)) && !(loops && HALF_SHELL.has(first(other))) && isSentence(other));
}

/**
 * Returns true if the input has shell command syntax (flags, paths, pipes, etc.)
 */
function hasCommandSyntax(input: string, words: string[]): boolean {
  // Pipe, redirect, chain, semicolon
  if (/[|><;&]/.test(input)) return true;
  // Any word starts with - (flag), path prefix (./  ../  ~/  /), or Windows path (C:\)
  for (let i = 1; i < words.length; i++) {
    if (/^[-./~$]/.test(words[i])) return true;
    if (/^[a-zA-Z]:[/\\]/.test(words[i]) || words[i].startsWith(".\\") || words[i].startsWith("..\\")) return true;
  }
  return false;
}

const WENT_WRONG =
  /command not found|no such file or directory|permission denied|connection refused|fatal error|syntax error|uncaught exception|traceback \(most recent call last\)|error:|fatal:|exception:|stack trace:|npm (?:ERR!|error)/i;

/** `2>/dev/null`, `&&`, `--flag`, `$HOME`: no sentence has these. A lone `>`, `|` or `;` can stand in one. */
const SURELY_SHELL = /(?:^|\s)\d?>{1,2}\s*(?:&\d|["']?[~.\w-]*[/.])|&&|\|\||\s--?[A-Za-z][\w-]*(?=[\s=]|$)|\$[\w({]/;
const leadsToProgram = (input: string) => [...input.matchAll(/[|;]\s*([\w./~-]+)/g)].some(([, word]) => isProgram(word));

/** A pasted error. In the line of a program and in quotes such words are what somebody looks for or writes down. */
function isErrorPaste(input: string): boolean {
  const lines = withoutQuotes(input).split("\n");
  return WENT_WRONG.test(lines.slice(isProgram(lines[0].split(/\s/, 1)[0]) ? 1 : 0).join("\n"));
}

// Imperative verbs: words that exist in PATH (e.g. /usr/bin/install) but are
// almost always natural-language requests when followed by a plain noun.
const IMPERATIVE_VERBS = new Set([
  "install", "uninstall", "reinstall",
  "setup", "configure",
  "deploy", "upgrade", "downgrade",
  "enable", "disable",
  "update", "add", "remove",
  "fix", "debug", "troubleshoot",
  "create", "init", "initialize",
  "start", "stop", "restart",
  "build", "compile", "run",
]);

/**
 * Returns true if the input looks like an imperative natural-language request
 * (e.g. "install nvm", "setup docker") rather than a real shell command.
 * Single-word inputs return false (let shell decide).
 * Inputs with shell syntax (flags, pipes, paths) return false.
 */
export function isLikelyImperative(input: string): boolean {
  const words = input.trim().split(/\s+/);
  if (words.length < 2) return false;
  if (!IMPERATIVE_VERBS.has(words[0].toLowerCase())) return false;
  // If remaining args have shell syntax (flags, paths, pipes), it's a real command
  return !hasCommandSyntax(input, words);
}

// Unambiguous commands — names that are never English verbs/nouns in common
// usage.  This is the fast-path baseline; the dynamic scan (phase 2) and live
// `which` check (phase 3) cover everything else.
const UNAMBIGUOUS_COMMANDS = new Set([
  // ── Shell builtins & core POSIX ────────────────────────────────────────
  "cd", "ls", "pwd", "mkdir", "rmdir", "rm", "cp", "mv", "ln",
  "touch", "cat", "less", "more", "head", "tail", "tee",
  "echo", "printf", "readlink", "realpath", "basename", "dirname",
  "find", "grep", "egrep", "fgrep", "sed", "awk", "sort", "uniq",
  "wc", "tr", "cut", "paste", "xargs", "tee",
  "chmod", "chown", "chgrp", "chflags", "umask",
  "diff", "comm", "cmp", "patch",
  "source", "export", "unset", "alias", "unalias",
  "history", "clear", "exit", "logout", "exec",
  "env", "printenv", "which", "whence", "whereis", "type",
  "man", "info", "apropos",
  "true", "false", "yes", "test",
  "sleep", "date", "cal", "bc",
  "whoami", "id", "groups", "hostname", "uname",
  "sudo", "su", "doas",

  // ── File & Disk ────────────────────────────────────────────────────────
  "tar", "zip", "unzip", "gzip", "gunzip", "bzip2", "xz", "zstd",
  "file", "stat", "dd", "df", "du", "mount", "umount",
  "rsync", "scp", "sftp",
  "mdls", "mdfind", "xattr",                  // macOS
  "lsblk", "fdisk", "mkfs",                   // Linux

  // ── Process & System ───────────────────────────────────────────────────
  "ps", "kill", "killall", "pkill", "pgrep",
  "top", "htop", "btop", "atop",
  "lsof", "fuser", "nohup", "disown", "jobs", "fg", "bg", "wait",
  "nice", "renice", "ionice",
  "strace", "dtrace", "ltrace",               // tracing
  "dmesg", "journalctl", "sysctl", "systemctl", "launchctl",
  "crontab", "at",
  "uptime", "free", "vmstat", "iostat",

  // ── Network ────────────────────────────────────────────────────────────
  "curl", "wget", "httpie",
  "ssh", "ssh-keygen", "ssh-add", "ssh-agent",
  "ping", "traceroute", "mtr", "dig", "nslookup", "host",
  "nc", "ncat", "netcat", "socat",
  "netstat", "ss", "ip", "ifconfig", "route", "arp",
  "iptables", "nft", "ufw",
  "telnet", "ftp",
  "openssl",

  // ── Git & VCS ──────────────────────────────────────────────────────────
  "git", "gh", "hub",
  "svn", "hg",

  // ── Editors ────────────────────────────────────────────────────────────
  "vi", "vim", "nvim", "nano", "emacs", "pico",
  "code", "subl", "atom", "zed",
  "ed", "ex",

  // ── JavaScript / TypeScript ────────────────────────────────────────────
  "node", "npm", "npx", "yarn", "pnpm", "bun", "bunx",
  "deno", "tsx", "ts-node",
  "esbuild", "vite", "webpack", "rollup", "parcel", "turbo",
  "eslint", "prettier", "tsc", "swc",
  "jest", "vitest", "mocha", "cypress", "playwright",
  "next", "nuxt", "astro", "svelte-kit", "remix",

  // ── Python ─────────────────────────────────────────────────────────────
  "python", "python3", "python2",
  "pip", "pip3", "pipx",
  "poetry", "pipenv", "pdm", "uv", "hatch",
  "pytest", "mypy", "ruff", "black", "isort", "flake8",
  "jupyter", "ipython",
  "django-admin", "flask", "uvicorn", "gunicorn", "celery",

  // ── Ruby ───────────────────────────────────────────────────────────────
  "ruby", "gem", "bundle", "bundler",
  "rails", "rake", "rspec", "irb",

  // ── Go ─────────────────────────────────────────────────────────────────
  "go", "gofmt", "golint", "gopls",

  // ── Rust ───────────────────────────────────────────────────────────────
  "cargo", "rustc", "rustfmt", "clippy",

  // ── Java / JVM ─────────────────────────────────────────────────────────
  "java", "javac", "jar", "jshell",
  "gradle", "gradlew", "mvn", "ant", "sbt",
  "kotlin", "kotlinc", "scala", "scalac", "groovy", "clojure",

  // ── C / C++ ────────────────────────────────────────────────────────────
  "gcc", "g++", "cc", "c++", "clang", "clang++",
  "make", "cmake", "ninja", "meson", "autoconf", "automake",
  "gdb", "lldb", "valgrind",
  "ld", "ldd", "nm", "objdump", "strip",

  // ── Other languages ────────────────────────────────────────────────────
  "php", "composer", "artisan",
  "perl", "cpan",
  "lua", "luarocks",
  "r", "Rscript",
  "swift", "swiftc", "xcodebuild", "xcrun",
  "elixir", "mix", "iex",
  "erlang", "erl", "rebar3",
  "haskell", "ghc", "ghci", "cabal", "stack",
  "zig", "nim", "crystal", "v",
  "dart", "pub",
  "dotnet", "csc",
  "julia",
  "ocaml", "opam",

  // ── Package managers (system) ──────────────────────────────────────────
  "brew", "apt", "apt-get", "dpkg",
  "yum", "dnf", "rpm", "zypper",
  "pacman", "yay", "paru",
  "snap", "flatpak", "nix", "nix-env",
  "port",                                       // macOS MacPorts
  "choco", "scoop", "winget",                   // Windows
  "pkg",                                         // FreeBSD / Termux

  // ── Containers & Orchestration ─────────────────────────────────────────
  "docker", "docker-compose", "podman", "buildah", "skopeo",
  "kubectl", "k9s", "minikube", "kind", "microk8s",
  "helm", "kustomize", "istioctl", "argocd",
  "vagrant",

  // ── Cloud & IaC ────────────────────────────────────────────────────────
  "aws", "gcloud", "az", "doctl", "linode-cli",
  "terraform", "tofu", "pulumi", "cdktf",
  "ansible", "ansible-playbook",
  "packer", "vault", "consul", "nomad",
  "serverless", "sam", "cdk",
  "fly", "vercel", "netlify", "heroku", "railway", "render",
  "wrangler",                                    // Cloudflare

  // ── Databases ──────────────────────────────────────────────────────────
  "mysql", "psql", "sqlite3", "mongosh", "mongo", "redis-cli",
  "pgcli", "mycli", "litecli",
  "prisma", "drizzle-kit", "sequelize",

  // ── DevOps & CI tools ──────────────────────────────────────────────────
  "nginx", "caddy", "apache2", "httpd",
  "pm2", "forever", "supervisor",
  "tmux", "screen", "byobu",
  "jq", "yq", "xq", "fx",                      // JSON/YAML/XML
  "fzf", "rg", "fd", "bat", "eza", "exa", "zoxide",  // modern CLI
  "tree", "watch", "entr", "parallel",
  "age", "gpg", "ssh-keygen",
  "certbot", "mkcert",

  // ── AI / ML ────────────────────────────────────────────────────────────
  "ollama",
  "transformers-cli", "huggingface-cli",
  // AI coding agents / CLIs — common single-word commands users launch
  "claude", "codex", "gemini", "aider", "cursor", "cursor-agent",
  "llm", "aichat", "goose", "opencode", "crush", "amp", "qwen",
  // Tron's own, see shared/tron.cjs
  "tron",

  // ── Interactive TUIs (git / file / monitor) ────────────────────────────
  "lazygit", "lazydocker", "gitui", "tig",
  "ranger", "nnn", "mc", "yazi", "lf", "broot",
  "ncdu", "duf", "gdu", "dust",
  "zellij", "helix", "hx", "neovim",

  // ── Version / environment managers (often shell functions) ─────────────
  "nvm", "fnm", "n",
  "pyenv", "virtualenv", "venv",
  "rbenv", "rvm", "chruby",
  "sdkman", "jabba",
  "asdf", "mise", "rtx",
  "volta", "rustup",
  "conda", "mamba", "micromamba",
  "goenv", "nodenv",
  "direnv",

  // ── Mobile ─────────────────────────────────────────────────────────────
  "flutter", "dart",
  "react-native", "expo",
  "adb", "fastboot", "emulator",
  "pod", "xcodebuild", "xcrun",
  "gradle", "gradlew",

  // ── Misc tools ─────────────────────────────────────────────────────────
  "ffmpeg", "ffprobe", "imagemagick", "convert",
  "pandoc", "latex", "pdflatex",
  "graphviz", "dot",
  "gh", "hub", "gitlab",
  "stripe", "twilio",
  "ngrok", "localtunnel",
]);

// Dynamic command set populated by system scan
let scannedCommands: Set<string> | null = null;

/** Load scanned commands from a system scan result. */
export function loadScannedCommands(commands: string[]) {
  scannedCommands = new Set(commands.map((c) => c.toLowerCase()));
}

/** Clear the scanned commands cache so next scan starts fresh. */
export function invalidateScannedCommands() {
  scannedCommands = null;
}

/** Names that were looked for one by one, by computer. */
const lookedFor = new Map<string, Map<string, boolean>>();
/** The functions and aliases that somebody has made meanwhile. */
const made = new Set<string>();
let machine = LOCAL_MACHINE;

/** Reads a text as the computer it is meant for would. The scan only knows this one. */
export function onMachine<T>(key: string, read: () => T): T {
  const before = machine;
  machine = key;
  try {
    return read();
  } finally {
    machine = before;
  }
}

/** Keeps the answer to whether a program exists on a computer. */
export function rememberProgram(name: string, exists: boolean, on = LOCAL_MACHINE) {
  lookedFor.set(on, (lookedFor.get(on) ?? new Map()).set(name, exists));
}
export const rememberMade = (name: string) => void made.add(name);

/** Something may have been installed. */
export const forgetPrograms = () => lookedFor.clear();

/** Undefined for a name that nobody has looked for. */
export const programExists = (name: string) => made.has(name) || lookedFor.get(machine)?.get(name);

const scannedHere = () => (machine === LOCAL_MACHINE ? scannedCommands : null);

/** Check if a word is in the scanned commands list. */
export function isScannedCommand(word: string): boolean {
  return scannedHere()?.has(word.toLowerCase()) ?? false;
}

export function isKnownExecutable(word: string): boolean {
  return UNAMBIGUOUS_COMMANDS.has(word) || UNAMBIGUOUS_COMMANDS.has(word.toLowerCase());
}

/** The names most people know and, on this computer, the ones the scan found. */
export const programNames = (scanned: boolean): string[] => [...UNAMBIGUOUS_COMMANDS, ...((scanned && scannedCommands) || [])];

/** Return commands matching a prefix from the static list + scanned cache. */
export function getCommandCompletions(prefix: string, limit = 10): string[] {
  if (!prefix) return [];
  const lower = prefix.toLowerCase();
  const matches: string[] = [];
  // Exact match first — so the user can just Tab/Enter to confirm
  const scanned = scannedHere();
  if (UNAMBIGUOUS_COMMANDS.has(lower) || scanned?.has(lower)) {
    matches.push(lower);
  }
  // Static list (instant, most common)
  for (const cmd of UNAMBIGUOUS_COMMANDS) {
    if (cmd.startsWith(lower) && cmd !== lower) matches.push(cmd);
    if (matches.length >= limit) return matches;
  }
  // Then scanned commands
  if (scanned) {
    for (const cmd of scanned) {
      if (cmd.startsWith(lower) && cmd !== lower && !UNAMBIGUOUS_COMMANDS.has(cmd)) {
        matches.push(cmd);
      }
      if (matches.length >= limit) return matches;
    }
  }
  return matches;
}

export function isCommand(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return false;

  const words = trimmed.split(/\s+/);
  const firstWord = words[0].replace(/(.)[;|&].*$/, "$1");

  if (BY_PATH.test(trimmed)) return true;
  if (isAny(NO_COMMAND, trimmed)) return false;
  if (isAny(ONLY_SHELL, trimmed)) return true;
  if (isErrorPaste(trimmed)) return false;
  if (startsSentence(firstWord) && !/^--?\w/.test(words[1] ?? "")) return false;

  // Natural language check BEFORE command syntax — inputs like
  // "Find json file under /path" contain paths but are clearly NL requests.
  if (hasNaturalLanguagePattern(trimmed)) return false;

  // Explicit command syntax (pipes, redirects, flags, paths). In "header > nav overlaps" it is none, and a shell would write a file.
  // A program can also be unknown because it belongs to a shell inside of this one.
  const isSure = isProgram(firstWord) || SURELY_SHELL.test(withoutQuotes(trimmed)) || leadsToProgram(withoutQuotes(trimmed));
  if (isSure && hasCommandSyntax(trimmed, words)) return true;

  if (isKnownExecutable(firstWord)) {
    // Special handling for ambiguous words that are technically commands but often used as natural language
    // e.g. "find ollama", "check status", "search for file"
    const AMBIGUOUS_VERBS = new Set(["find", "check", "search"]);

    if (AMBIGUOUS_VERBS.has(firstWord.toLowerCase())) {
      // If ambiguous verb, ONLY treat as command if it has clear shell syntax (flags or paths)
      // Otherwise assume it's a natural language query for the agent
      const hasFlags = words.some((w) => w.startsWith("-"));
      const hasPaths = words.some(
        (w) => w.includes("/") || w.includes("\\") || w === "." || w === "~" || /^[a-zA-Z]:[/\\]/.test(w),
      );
      if (!hasFlags && !hasPaths) {
        return false; // Treat as agent prompt
      }
    }
    return true;
  }

  // Single unknown word — could be a command; let shell check decide
  if (words.length === 1) {
    // Heuristic: words with dashes (kebab-case) or underscores (snake_case)
    // or scoped packages (@scope/pkg) are likely commands/tools, not natural language.
    // e.g. "create-react-app", "docker-compose", "apt-get", "@antigravity/cli"
    if (/^@?[a-zA-Z0-9]+[-_][a-zA-Z0-9-_]+/.test(firstWord)) return true;

    return false;
  }

  // Multi-word with unknown first word — almost certainly a prompt
  return false;
}

/**
 * Exported for the auto-mode fallback: even if `which` finds the word
 * as an executable, this returns true if the input is clearly NL.
 */
export function isDefinitelyNaturalLanguage(input: string): boolean {
  const text = input.trim();
  return isAny(NO_COMMAND, text) || (!isAny(ONLY_SHELL, text) && hasNaturalLanguagePattern(text));
}

// Commands that need a real terminal for interactive use (TUI, REPL, editor, etc.)
const INTERACTIVE_EXECUTABLES = new Set([
  // Editors
  "vi", "vim", "nvim", "nano", "emacs", "pico", "ed", "ex",
  // Pagers / TUI
  "less", "more", "man", "top", "htop", "btop", "atop", "k9s",
  // REPLs
  "python", "python3", "node", "irb", "ruby", "lua", "ghci", "iex",
  "ipython", "julia", "erl", "r",
  // DB shells
  "mysql", "psql", "sqlite3", "mongosh", "mongo", "redis-cli",
  "pgcli", "mycli", "litecli",
  // Remote / network
  "ssh", "telnet", "ftp", "sftp",
  // Debuggers
  "gdb", "lldb",
  // Multiplexers
  "tmux", "screen", "byobu",
  // AI / TUI tools
  "claude", "aider", "lazygit", "lazydocker", "nnn", "ranger", "mc",
  "tig", "ncdu", "duf",
]);

const INTERACTIVE_PREFIXES = [
  // Scaffolding tools (prompt for input)
  "npm create", "npx create", "npm init", "yarn create", "pnpm create", "bun create",
  // Dev servers (long-running)
  "npm run dev", "npm start", "npm run start", "yarn dev", "yarn start",
  "pnpm dev", "pnpm start", "bun dev", "bun run dev",
  "npx vite", "npx next", "npx serve",
  // Docker interactive
  "docker run -it", "docker exec -it",
  // Docker compose up (long-running)
  "docker compose up", "docker-compose up",
];

/**
 * Returns true if the command likely needs an interactive terminal
 * (TUI editors, REPLs, dev servers, scaffolding tools, etc.)
 */
export function isInteractiveCommand(cmd: string): boolean {
  const trimmed = cmd.trim();
  const firstWord = trimmed.split(/\s+/)[0];
  if (INTERACTIVE_EXECUTABLES.has(firstWord)) return true;
  const lower = trimmed.toLowerCase();
  for (const prefix of INTERACTIVE_PREFIXES) {
    if (lower.startsWith(prefix)) return true;
  }
  return false;
}
