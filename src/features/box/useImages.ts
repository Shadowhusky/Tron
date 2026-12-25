import { useRef, useState, type ClipboardEvent } from "react";
import type { AttachedImage } from "../../types";
import { blobOf, meansText, placesOf, type AtShell } from "../../utils/droppedFiles";
import { typedPaths } from "../../utils/shellPaths";
import { addressOf, isPicture, openPicture } from "./pictures";

/** As many as Claude Code and Codex get from Tron. */
const MOST = 8;
const LARGEST = 60 * 1024 * 1024;
const PASTED = "Pasted image";

export interface Shown {
  id: number;
  name: string;
  address: string;
  width?: number;
  height?: number;
  /** Missing while it is made smaller. */
  image?: AttachedImage;
}

/** A screenshot on the clipboard reaches the app, but not always the paste event. */
async function clipboardPicture(): Promise<File | null> {
  const png = await window.electron?.ipcRenderer?.readClipboardImage?.().catch(() => null);
  if (png) return new File([blobOf(png, "image/png")], PASTED, { type: "image/png" });
  const items = await navigator.clipboard?.read?.().catch(() => []);
  for (const item of items ?? []) {
    const type = item.types.find((t) => t.startsWith("image/"));
    if (type) return new File([await item.getType(type)], PASTED, { type });
  }
  return null;
}

/** What browsers call a picture that has no file. */
const named = (file: File) => (file.name === "image.png" ? new File([file], PASTED, { type: file.type }) : file);

let last = 0;
const asShown = (image: AttachedImage): Shown => ({ id: ++last, name: image.name, address: addressOf(image)!, width: image.width, height: image.height, image });

/** The pictures that go along with the next request. Other files go into the text as their place on the disk. */
export function useImages(shell: AtShell, onPlaces: (typed: string) => void, onProblem: (problem: string) => void) {
  const [shown, setShown] = useState<Shown[]>([]);
  const [waiting, setWaiting] = useState(0);
  /** One after the other, since each takes as much memory as it has pixels. */
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const remove = (id: number) => setShown((was) => was.filter((one) => one.id !== id));
  const take = async (file: File) => {
    const id = ++last;
    try {
      const { send, ...seen } = await openPicture(file);
      setShown((was) => [...was, { id, name: file.name, ...seen }].slice(0, MOST));
      const image = await send();
      setShown((was) => was.map((one) => (one.id === id ? { ...one, image } : one)));
    } catch {
      remove(id);
      onProblem(`${file.name} can’t be read here. Save it as a PNG or a JPEG, then add it again.`);
    } finally {
      setWaiting((n) => n - 1);
    }
  };

  const add = (files: File[]) => {
    const pictures = files.filter((file) => isPicture(file) && file.size <= LARGEST);
    const others = files.filter((file) => !isPicture(file));
    if (pictures.length + others.length < files.length) onProblem("Images over 60 MB can’t be added.");
    const room = MOST - shown.length - waiting;
    if (pictures.length > room) onProblem(`Up to ${MOST} images go along with a request.`);
    const more = pictures.slice(0, Math.max(0, room));
    setWaiting((n) => n + more.length);
    for (const file of more) line.current = line.current.then(() => take(named(file)));
    if (others.length) void placesOf(others, shell).then(({ paths, problem }) => {
      const typed = typedPaths(paths);
      if (typed) onPlaces(typed);
      if (problem) onProblem(problem);
    });
  };

  /** Takes pictures and files from a paste, and leaves text to the box. True when there is nothing left for it. */
  const paste = ({ clipboardData: data }: ClipboardEvent): boolean => {
    const files = [...data.files];
    const text = data.getData("text/plain");
    if (files.length && !meansText(text, files)) {
      add(files);
      return true;
    }
    if (!text && !data.types.includes("text/uri-list")) void clipboardPicture().then((file) => file && add([file])).catch(() => {});
    return false;
  };

  return {
    shown,
    images: shown.flatMap(({ image }) => image ?? []),
    /** Some are not ready to be sent. */
    busy: waiting > 0,
    add,
    paste,
    remove,
    /** Puts back what could not be sent. */
    put: (images: AttachedImage[]) => setShown((was) => (was.length ? was : images.map(asShown))),
    clear: () => setShown([]),
  };
}
