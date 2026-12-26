import { useEffect, type RefObject } from "react";
import { diskOf } from "../terminal/links/disk";
import { findFiles, type Disk, type FileLink } from "../terminal/links/files";
import { makeRow } from "../terminal/links/rows";
import { isWindowsPath } from "../../utils/platform";

/** What stands in one line of thought: a path does not go on in the next paragraph. */
const PARAGRAPHS = "p, li, td, th, h1, h2, h3, h4, h5, h6, blockquote";

const files = new WeakMap<Element, FileLink>();
/** The file that a link in an answer leads to. */
export const fileOf = (link: Element) => files.get(link);

const readFiles = (text: string, cwd: string, disk: Disk, taken?: (at: number) => boolean) =>
  findFiles([makeRow([...text].map((chars) => ({ chars, width: 1 })))], 0, { folders: cwd ? [cwd] : [], windows: isWindowsPath(cwd) }, disk, taken && (({ at }) => taken(at)));

/** The file at a path, if it is there. */
export async function fileAt(path: string, cwd: string, disk: Disk): Promise<FileLink | null> {
  const [file] = await readFiles(path, cwd, disk);
  return file?.spots[0].at === 0 ? file : null;
}

/** The path in the address of a link. Models write `src/a.ts` there as well as `file:///a.ts`. */
export function pathIn(href: string): string {
  const path = href.replace(/^file:\/\//i, "").replace(/^\/(?=[A-Za-z]:)/, "");
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // a stray % in a file name
  }
}

function mark(node: Text, from: number, to: number, file: FileLink) {
  const part = node.splitText(from);
  part.splitText(to - from);
  const link = document.createElement("a");
  link.href = `file://${encodeURI(file.path)}`;
  files.set(link, file);
  part.replaceWith(link);
  link.append(part);
}

/** Makes links of the files that a paragraph names. */
async function markIn(paragraph: Element, cwd: string, disk: Disk) {
  const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
  const texts: { node: Text; from: number; isLink: boolean }[] = [];
  let text = "";
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement!.closest(`${PARAGRAPHS}, pre`) !== paragraph) continue;
    // What is set as code begins and ends there, also without a space.
    const edge = node.parentElement!.localName === "code" ? "`" : "";
    texts.push({ node, from: text.length + edge.length, isLink: !!node.parentElement!.closest("a") });
    text += edge + node.data + edge;
  }
  if (!/[./\\]/.test(text)) return;
  const taken = texts.filter(({ isLink }) => isLink).map(({ node, from }) => [from, from + node.length]);
  const found = await readFiles(text, cwd, disk, (at) => taken.some(([from, to]) => at >= from && at < to));
  if (!paragraph.isConnected) return;
  // From the end on, so that the places before stay where they are.
  for (const file of found.reverse()) {
    const [start, end] = [file.spots[0].at, file.spots.at(-1)!.at + 1];
    for (const { node, from, isLink } of [...texts].reverse()) {
      const [first, last] = [Math.max(0, start - from), Math.min(node.length, end - from)];
      if (!isLink && first < last) mark(node, first, last, file);
    }
  }
}

/** Where the files are still listed, or the computer does not answer, it is looked again after so long. Then the rest stays plain text. */
const AGAIN_MS = [1_000, 4_000, 15_000];

/** Once an answer is finished and on screen, the files that it names become links, as far as they are there. */
export function useFileLinks(answer: RefObject<HTMLElement | null>, { text, growing, sessionId, isSsh, cwd = "" }: { text: string; growing: boolean; sessionId: string; isSsh: boolean; cwd?: string }) {
  useEffect(() => {
    if (growing) return;
    const stop = new AbortController();
    const { follow, named } = diskOf(sessionId, () => isSsh);
    let isAll = true;
    const disk: Disk = {
      follow,
      named: async (...about) => {
        const known = await named(...about);
        if (known.later) isAll = false;
        return known;
      },
    };
    /** Whether that was all. */
    const look = async (isLast: boolean) => {
      isAll = true;
      for (const link of answer.current!.querySelectorAll<HTMLAnchorElement>('a[href^="file:"]')) {
        const file = files.get(link) ?? (await fileAt(pathIn(link.getAttribute("href")!), cwd, disk));
        if (file) files.set(link, file);
        else if (isAll || isLast) link.removeAttribute("href");
      }
      for (const paragraph of answer.current!.querySelectorAll(PARAGRAPHS)) if (!stop.signal.aborted) await markIn(paragraph, cwd, disk);
      return isAll;
    };
    const seen = new IntersectionObserver((entries) => {
      // Several come at once when the page was busy, and only the last one holds.
      if (!entries.at(-1)!.isIntersecting) return;
      seen.disconnect();
      void (async () => {
        for (const wait of [...AGAIN_MS, 0]) {
          if (stop.signal.aborted || (await look(!wait).catch(() => false)) || !wait) return;
          await new Promise((resolve) => setTimeout(resolve, wait));
        }
      })();
    });
    seen.observe(answer.current!);
    return () => {
      stop.abort();
      seen.disconnect();
    };
  }, [answer, text, growing, sessionId, isSsh, cwd]);
}
