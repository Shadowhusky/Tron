import type { OpenFile } from "../../services/drafts";

/** The editor only knows \n, so the line ends of the file are put back when it is saved. Null if it is not text. */
export function readText(raw: string): OpenFile | null {
  if (raw.includes("\0") || raw.includes("\uFFFD")) return null;
  const text = raw.replace(/\r\n/g, "\n");
  const lines = text.split("\n").length - 1;
  const eol = lines > 0 && raw.length - text.length === lines ? "\r\n" : "\n";
  return { text, saved: text, eol };
}

export const writeText = ({ text, eol }: OpenFile) => (eol === "\n" ? text : text.replace(/\n/g, eol));

/** Media and documents. Many of the files people edit have no ending, or one that nobody listed, so only these are none. */
const NOT_TEXT = new Set(
  ("app dmg exe pkg deb rpm zip tar gz bz2 xz 7z rar iso img bin so dylib dll o a wasm png jpg jpeg gif webp pdf " +
    "heic ico icns bmp tiff avif mp3 wav flac m4a ogg mp4 mov mkv avi webm doc docx xls xlsx ppt pptx pages numbers key " +
    "ttf otf woff woff2 sqlite db class jar pyc").split(" "),
);

/** Whether the editor can open it, as far as its name tells. */
export const isTextFile = (path: string) => !NOT_TEXT.has(/\.([A-Za-z0-9]{1,10})$/.exec(path)?.[1].toLowerCase() ?? "");
