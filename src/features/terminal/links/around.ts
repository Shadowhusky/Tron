import { getBlocks, type Block } from "../../../services/blocks";
import { isWindowsPath, pathFrom } from "../../../utils/platform";
import type { Around } from "./files";
import type { Row } from "./rows";

const LISTS = /^(?:g?ls|ll|la|l|dir|gci|get-childitem|eza|exa|lsd|tree|fd|find|du|wc|file|stat|git (?:status|diff|show|log|ls-files|stash|add|mv|rm))$/i;
const HEADINGS = 60;
const MOST = 6;

/** The words of each command in a line, without quotes. */
const commandsIn = (line: string) =>
  (line.match(/(?:\\.|"[^"]*"|'[^']*'|[^;&|\n\\"'])+/g) ?? []).map((command) =>
    (command.match(/(?:\\.|"[^"]*"|'[^']*'|[^\s\\"'])+/g) ?? []).map((word) => word.replace(/\\(.)|["']/g, "$1")).filter((word, i) => i > 0 || !/^(?:\w+=.*|sudo|command)$/.test(word)),
  );

/** `ls -R` writes the name of each folder above what is in it. */
function headingAbove(rows: Row[], row: number): string | null {
  for (let at = row - 1; at >= Math.max(0, row - HEADINGS); at--) {
    const heading = /^(\S.*):\s*$/.exec(rows[at].text)?.[1];
    if (heading) return heading;
  }
  return null;
}

/** Where a line of commands lists files, and the folders that it goes through: `cd web && ls src docs`. */
function followLine(line: string, start: string) {
  const folders: string[] = [];
  let at = start;
  let lists = false;
  for (const [program = "", ...words] of commandsIn(line)) {
    const named = words.filter((word) => !word.startsWith("-"));
    if (program === "cd") {
      at = pathFrom(at, named[0] ?? "~") ?? at;
      folders.push(at);
    } else if (LISTS.test(program === "git" ? `git ${named[0]}` : program)) {
      lists = true;
      if (program !== "git") folders.unshift(...named.flatMap((name) => pathFrom(at, name) ?? []));
    }
  }
  return { folders, lists };
}

/**
 * Where the paths in a row start from. A command prints them from the folder it ran in, which may be another one than
 * the session is in by now.
 */
export function around(sessionId: string, block: Block | null, cwd: string | null, rows: Row[], row: number): Around {
  const blocks = getBlocks(sessionId);
  const began = block ? blocks[blocks.indexOf(block) - 1]?.cwd : undefined;
  const base = began || block?.cwd || cwd || "";
  const { folders: named, lists } = followLine(block?.command ?? "", base);
  const heading = lists ? headingAbove(rows, row) : null;
  const folders = [heading && pathFrom(base, heading), ...named, began, block?.cwd, cwd].filter((folder): folder is string => !!folder);
  return { folders: [...new Set(folders)].slice(0, MOST), lists, windows: folders.some(isWindowsPath) };
}
