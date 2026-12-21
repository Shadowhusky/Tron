import { useState, type ClipboardEvent } from "react";
import type { AttachedImage } from "../../types";

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];
const MOST = 5;
const LARGEST = 20 * 1024 * 1024;

const isImage = (file: File) => IMAGE_TYPES.includes(file.type);

const read = (file: File) =>
  new Promise<AttachedImage>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ base64: String(reader.result).split(",")[1], mediaType: file.type, name: file.name });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** A screenshot on the clipboard reaches the app, but not always the paste event. */
async function clipboardImage(): Promise<AttachedImage | null> {
  const png = await window.electron?.ipcRenderer?.readClipboardImage?.().catch(() => null);
  if (png) return { base64: png, mediaType: "image/png", name: "Pasted image" };
  const items = await navigator.clipboard?.read?.().catch(() => []);
  for (const item of items ?? []) {
    const type = item.types.find((t) => IMAGE_TYPES.includes(t));
    if (type) return read(new File([await item.getType(type)], "Pasted image", { type }));
  }
  return null;
}

/** The pictures that go along with the next request. */
export function useImages(onProblem: (problem: string) => void) {
  const [images, setImages] = useState<AttachedImage[]>([]);

  const keep = (more: AttachedImage[]) => {
    if (images.length + more.length > MOST) onProblem(`Up to ${MOST} images go along with a request.`);
    setImages((was) => [...was, ...more].slice(0, MOST));
  };
  const add = async (files: Iterable<File>) => {
    const all = [...files];
    const good = all.filter((f) => isImage(f) && f.size <= LARGEST);
    if (good.length < all.length) onProblem("Only JPEG, PNG, WebP and GIF images up to 20 MB can be attached.");
    const loaded = await Promise.allSettled(good.map(read));
    keep(loaded.flatMap((r) => (r.status === "fulfilled" ? [r.value] : [])));
  };

  /** Takes pictures from a paste and leaves text to the browser. */
  const paste = (e: ClipboardEvent) => {
    const data = e.clipboardData;
    const files = [...data.items].flatMap((item) => (item.kind === "file" && IMAGE_TYPES.includes(item.type) ? (item.getAsFile() ?? []) : []));
    if (files.length) {
      e.preventDefault();
      return void add(files);
    }
    // A copied file also puts its icon on the clipboard.
    if (data.getData("text/plain") || data.types.includes("Files") || data.types.includes("text/uri-list")) return;
    void clipboardImage().then((image) => image && keep([image])).catch(() => {});
  };

  return {
    images,
    add,
    paste,
    remove: (index: number) => setImages((was) => was.filter((_, i) => i !== index)),
    put: setImages,
  };
}
