/** Leave code, existing links and URLs literal when making paths clickable.
 * In particular, link syntax inside code is displayed verbatim by Markdown.
 */
export function linkifyPaths(markdown: string) {
  const literal =
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|``[^`]+``|`[^`\n]*`|\[[^\]\n]*\]\([^)\n]*\)|(?:https?|file):\/\/[^\s<>`]+)/gi;
  return markdown
    .split(literal)
    .map((text, i) => (i % 2 ? text : linkifyPlainPaths(text)))
    .join("");
}

/** Pre-process text to linkify absolute file paths for markdown rendering.
 *  Aligned with Terminal.tsx link provider — supports ~, $, @, +, [], {},
 *  spaces in interior path segments, and trailing punctuation cleanup.
 *  Also joins paths that wrap across lines (newline + optional whitespace
 *  between path segments). */
function linkifyPlainPaths(text: string): string {
  // Step 0: Join paths broken across lines.
  // A path segment ending at EOL followed by optional whitespace + continuation
  // that starts with a valid path char (not a new sentence) is rejoined.
  // e.g. "src/services/\n  league/file.ts" → "src/services/league/file.ts"
  // Only join when the line ends with "/" or "\" (clear path continuation).
  const joined = text.replace(/([/\\])[ \t]*\n[ \t]*/g, "$1");

  // Segment chars: \w . $ @ + ~ - [ ] { } '
  // Deliberately excludes ( ) to avoid matching wrapper syntax like Update(path)
  // Includes ' for possessives/names like "Husky's SSD"
  const S = "[\\w.$@+~\\-\\[\\]{}']";
  const interiorSeg = "/" + S + "+(?:\\s+" + S + "+)*(?=/)";
  const finalSeg = "/" + S + "+";
  const absUnixRe = new RegExp(
    "(?<![\\[:@\\w/])" + // skip markdown links, URLs, word chars, prior slash
      "(?:" +
      interiorSeg +
      ")+" +
      finalSeg +
      "(?:\\.\\w+)?",
    "g",
  );
  const winRe = new RegExp(
    "(?<![\\[\\w])" + "[A-Z]:\\\\(?:" + S + "+\\\\)*" + S + "+(?:\\.\\w+)?",
    "gi",
  );
  // Relative paths: must contain a slash and end with an extension.
  // Since ( ) are excluded from S, the match can't swallow wrapper syntax
  // like "Update(src/path.ts)" — it correctly extracts just "src/path.ts".
  const relRe = new RegExp(
    "(?<![\\[:@\\w])" + "(?:\\.\\/)?(?:" + S + "+\\/){1,}" + S + "+\\.\\w+",
    "g",
  );

  const knownExts = new Set([
    "js",
    "mjs",
    "cjs",
    "jsx",
    "ts",
    "mts",
    "cts",
    "tsx",
    "py",
    "pyw",
    "json",
    "jsonc",
    "c",
    "h",
    "cpp",
    "cc",
    "cxx",
    "hpp",
    "hxx",
    "html",
    "htm",
    "svg",
    "xml",
    "css",
    "scss",
    "less",
    "md",
    "mdx",
    "rs",
    "java",
    "yaml",
    "yml",
    "toml",
    "ini",
    "cfg",
    "conf",
    "sh",
    "bash",
    "zsh",
    "fish",
    "txt",
    "log",
    "env",
    "sql",
    "vue",
    "svelte",
    "rb",
    "php",
    "go",
    "swift",
    "kt",
    "kts",
    "app",
    "dmg",
    "exe",
    "pkg",
    "deb",
    "rpm",
    "zip",
    "tar",
    "gz",
    "bz2",
    "xz",
    "7z",
    "rar",
    "iso",
    "img",
    "bin",
    "so",
    "dylib",
    "dll",
    "o",
    "a",
    "wasm",
    "map",
    "lock",
    "pid",
  ]);

  const cleanTrailing = (p: string): string => {
    let cleaned = p;
    // Strip trailing punctuation and balanced wrappers that aren't part of the path
    while (/[.,;:!?)\]}>]$/.test(cleaned)) {
      const ext = cleaned.split(".").pop()?.toLowerCase() || "";
      if (knownExts.has(ext)) break;
      cleaned = cleaned.slice(0, -1);
    }
    return cleaned;
  };

  // Collect all matches with offsets, deduplicate overlaps
  const rawMatches: { start: number; end: number; text: string }[] = [];
  for (const regex of [absUnixRe, winRe, relRe]) {
    regex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(joined)) !== null) {
      let matched = m[0];
      if (/^https?:\/\//i.test(matched)) continue;
      matched = cleanTrailing(matched);
      if (matched.length < 3) continue;
      const segments = matched.split(/[/\\]/).filter(Boolean);
      if (segments.length < 2) continue;
      rawMatches.push({
        start: m.index,
        end: m.index + matched.length,
        text: matched,
      });
    }
  }

  // Deduplicate: overlapping matches keep longest
  rawMatches.sort((a, b) => a.start - b.start || b.end - a.end);
  const deduped: typeof rawMatches = [];
  for (const m of rawMatches) {
    const prev = deduped[deduped.length - 1];
    if (prev && m.start < prev.end) {
      if (m.end - m.start > prev.end - prev.start)
        deduped[deduped.length - 1] = m;
    } else {
      deduped.push(m);
    }
  }

  // Build result by replacing matches with markdown links (right-to-left to preserve offsets)
  let result = joined;
  for (let i = deduped.length - 1; i >= 0; i--) {
    const { start, text: matched } = deduped[i];
    const end = start + matched.length;
    // Skip if already inside a markdown link
    const before = result.slice(Math.max(0, start - 2), start);
    if (before.endsWith("](") || before.endsWith("](file://")) continue;
    const isWin = /^[A-Z]:\\/i.test(matched);
    const encodePath = (p: string) => encodeURI(p).replace(/'/g, "%27");
    const uri = isWin
      ? `file:///${encodePath(matched.replace(/\\/g, "/"))}`
      : `file://${encodePath(matched)}`;
    result =
      result.slice(0, start) + `[${matched}](${uri})` + result.slice(end);
  }
  return result;
}
