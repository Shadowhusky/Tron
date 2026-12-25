import { useEffect, useReducer } from "react";
import { pictureFromApp } from "../../services/conversationPictures";
import type { AttachedImage } from "../../types";
import { base64Of, blobOf } from "../../utils/droppedFiles";

/** Models look at no more detail than this, and providers refuse what is much larger. */
const LONGEST = 2048;
/** Up to this size a picture goes as it is. Above it a JPEG is smaller. */
const LIGHT = 1024 * 1024;
/** What every provider and every server on somebody's own computer can read. */
const READ_EVERYWHERE = ["image/png", "image/jpeg"];
/** Pictures that browsers often give no type. */
const BY_NAME = /\.(hei[cf]|tiff?|avif|bmp|svg|jxl)$/i;

export const isPicture = ({ type, name }: { type: string; name: string }) => type.startsWith("image/") || (!type && BY_NAME.test(name));

/** The size a picture is sent in. Its proportions stay. */
export function sizeToSend(width: number, height: number) {
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function load(source: Blob) {
  const address = URL.createObjectURL(source);
  const picture = new Image();
  picture.src = address;
  try {
    await picture.decode();
    return { picture, address };
  } catch (e) {
    URL.revokeObjectURL(address);
    throw e;
  }
}

/** The system can read photos of phones and more that the window cannot. It needs the place of the file for that. */
async function loadWithSystem(file: File) {
  const path = window._electronBridge?.pathOf?.(file);
  const png = path && (await window.electron?.ipcRenderer?.invoke("file.readPicture", { path, longest: LONGEST }));
  if (!png) throw new Error("This picture cannot be read");
  return load(blobOf(png, "image/png"));
}

const encode = (canvas: HTMLCanvasElement, type: string, quality?: number) =>
  new Promise<Blob>((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("The picture is too large"))), type, quality));

async function shrink(picture: HTMLImageElement, width: number, height: number): Promise<Blob> {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  const brush = canvas.getContext("2d")!;
  brush.imageSmoothingQuality = "high";
  brush.drawImage(picture, 0, 0, width, height);
  const whole = await encode(canvas, "image/png");
  if (whole.size <= LIGHT) return whole;
  // A JPEG knows no transparency.
  brush.globalCompositeOperation = "destination-over";
  brush.fillStyle = "#fff";
  brush.fillRect(0, 0, width, height);
  return encode(canvas, "image/jpeg", 0.9);
}

const addresses = new WeakMap<AttachedImage, string>();
const unused = new FinalizationRegistry<string>((address) => URL.revokeObjectURL(address));
function keepAddress(image: AttachedImage, address: string) {
  addresses.set(image, address);
  unused.register(image, address);
}

/** An address for an `<img>`. With the picture itself in the attribute, the page would hold it twice. */
export function addressOf(image: AttachedImage): string | undefined {
  if (!addresses.has(image) && image.base64) keepAddress(image, URL.createObjectURL(blobOf(image.base64, image.mediaType)));
  return addresses.get(image);
}

/** A phone loses its connection now and then. */
const TRIES_MS = [0, 2_000, 10_000, 30_000];

/** The addresses of pictures in a conversation. Those that are still in the app come when they are shown. */
export function useAddresses(sessionId: string, images: AttachedImage[]) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const stop = new AbortController();
    const { signal } = stop;
    const get = async (image: AttachedImage, at: string) => {
      for (const wait of TRIES_MS) {
        await new Promise((resolve) => setTimeout(resolve, wait));
        const blob = !signal.aborted && (await pictureFromApp(sessionId, at, signal).catch(() => null));
        if (signal.aborted) return;
        if (!blob) continue;
        keepAddress(image, URL.createObjectURL(blob));
        return redraw();
      }
    };
    for (const image of images) if (image.at && !addressOf(image)) void get(image, image.at);
    return () => stop.abort();
  }, [sessionId, images]);
  return images.map(addressOf);
}

/** Opens a picture to show it at once. `send` makes it small enough, in a format that every server knows. */
export async function openPicture(file: File) {
  const { picture, address } = await load(file).catch(() => loadWithSystem(file));
  const { width, height } = sizeToSend(picture.naturalWidth || LONGEST / 2, picture.naturalHeight || LONGEST / 2);
  const send = async (): Promise<AttachedImage> => {
    const asIs = READ_EVERYWHERE.includes(file.type) && width === picture.naturalWidth && file.size <= LIGHT;
    const blob = asIs ? file : await shrink(picture, width, height);
    const image = { base64: await base64Of(blob), mediaType: blob.type, name: file.name, width, height };
    keepAddress(image, address);
    return image;
  };
  return { address, width, height, send };
}
