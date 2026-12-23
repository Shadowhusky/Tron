/**
 * Cross-platform path utilities.
 * Works in both Electron renderer (browser) and Node.js (main process) contexts.
 * Does NOT import Node.js modules — uses only universal APIs.
 */

/** Detect if running on Windows. */
export function isWindows(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (g.process?.platform) return g.process.platform === "win32";
  if (typeof navigator !== "undefined") {
    return navigator.platform?.startsWith("Win") ?? false;
  }
  return false;
}

/** Whether a path is one of Windows. The form says it, wherever the path comes from; one without a start counts as one of this computer. */
export const isWindowsPath = (path: string) => /^(?:[A-Za-z]:[\\/]|\\\\)/.test(path) || (!/^[/~]/.test(path) && isWindows());

/** Detect if running on macOS. */
export function isMacOS(): boolean {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const g = globalThis as any;
  if (g.process?.platform) return g.process.platform === "darwin";
  if (typeof navigator !== "undefined") {
    return /Mac/.test(navigator.platform ?? "");
  }
  return false;
}

/** Detect if running inside Electron (vs. plain browser / web mode). */
export function isElectronApp(): boolean {
  if (typeof navigator !== "undefined") {
    return navigator.userAgent.includes("Electron");
  }
  return false;
}

/** The page is open on the computer that Tron runs on. */
export const onSameComputer = () => isElectronApp() || /^(localhost|127(\.\d+){3}|\[::1\])$/.test(location.hostname);

/** Detect if running on a touch device (mobile/tablet). Cached at module load. */
const _isTouch =
  typeof window !== "undefined"
    ? "ontouchstart" in window || navigator.maxTouchPoints > 0
    : false;

export function isTouchDevice(): boolean {
  return _isTouch;
}

/** Extract filename from a path, handling both / and \ separators. */
export function extractFilename(filePath: string): string {
  const lastSlash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return lastSlash >= 0 ? filePath.substring(lastSlash + 1) : filePath;
}

/** Extract parent directory from a path, handling both / and \ separators. */
export function extractDirectory(filePath: string): string {
  const lastSlash = Math.max(filePath.lastIndexOf("/"), filePath.lastIndexOf("\\"));
  return lastSlash >= 0 ? filePath.substring(0, lastSlash) : "";
}

/** Returns true if the string looks like an absolute file path (Unix or Windows). */
export function isAbsolutePath(p: string): boolean {
  if (p.startsWith("/") || p.startsWith("\\\\")) return true;
  // Windows drive letter: C:\ or C:/
  if (/^[a-zA-Z]:[/\\]/.test(p)) return true;
  return false;
}

const HOME = /^(\/Users\/[^/]+|\/home\/[^/]+|\/root|[a-zA-Z]:\\Users\\[^\\]+)(?=[/\\]|$)/;

/** The full path of something named from inside a folder, or null when the folder does not tell. */
export function pathFrom(folder: string | null | undefined, path: string): string | null {
  if (isAbsolutePath(path)) return path;
  const atHome = /^~(?=$|[/\\])/.test(path);
  const start = atHome ? HOME.exec(folder ?? "")?.[1] : folder;
  if (!start || !isAbsolutePath(start)) return null;
  const full = normalizePath(`${start}/${atHome ? path.slice(1) : path}`);
  return isAbsolutePath(full) ? full : null;
}

/**
 * Normalize a file path by resolving `.` and `..` segments.
 * Works in browser context (no Node.js path module).
 * Handles both Unix (/) and Windows (\) separators.
 */
export function normalizePath(p: string): string {
  const isWin = p.includes("\\");
  const sep = isWin ? "\\" : "/";
  const parts = p.split(/[/\\]/);
  const resolved: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") {
      // Keep empty first part for absolute paths (leading /)
      if (resolved.length === 0 && !isWin) resolved.push("");
      continue;
    }
    if (part === ".." && resolved.length > 0 && resolved[resolved.length - 1] !== "..") {
      // Don't pop past root
      if (resolved.length === 1 && resolved[0] === "") continue;
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  const result = resolved.join(sep);
  // Ensure Unix absolute paths start with /
  if (!isWin && p.startsWith("/") && !result.startsWith("/")) return "/" + result;
  if (p.startsWith("\\\\")) return "\\\\" + result;
  return result || (isWin ? "." : "/");
}

/**
 * Abbreviate home directory in a path for display.
 * Handles macOS (/Users/foo), Linux (/home/foo), and Windows (C:\Users\foo).
 */
export function abbreviateHome(fullPath: string): string {
  // macOS: /Users/username
  const mac = fullPath.replace(/^\/Users\/[^/]+/, "~");
  if (mac !== fullPath) return mac;
  // Linux: /home/username
  const linux = fullPath.replace(/^\/home\/[^/]+/, "~");
  if (linux !== fullPath) return linux;
  // Windows: C:\Users\username (any drive letter)
  const win = fullPath.replace(/^[a-zA-Z]:\\Users\\[^\\]+/, "~");
  if (win !== fullPath) return win;
  return fullPath;
}

/** Returns true if the token looks like the start of a file path (Unix or Windows). */
export function isPathLikeToken(token: string): boolean {
  return (
    token.startsWith("/") ||
    token.startsWith("./") ||
    token.startsWith("../") ||
    token.startsWith("~/") ||
    /^[a-zA-Z]:[/\\]/.test(token) || // C:\foo or C:/foo
    token.startsWith(".\\") ||        // .\foo
    token.startsWith("..\\") ||       // ..\foo
    token.startsWith("~\\")           // ~\foo
  );
}

/** The path in a `file://` address. The computer in it is left out. */
export function fileUrlToPath(url: string): string | null {
  const m = /^file:\/\/([^/]*)(\/.*)?$/i.exec(url.trim());
  if (!m) return null;
  let p = m[2] ?? "";
  try { p = decodeURIComponent(p); } catch { /* keep raw */ }
  if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1);
  return p || null;
}
