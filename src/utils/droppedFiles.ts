/** Larger things that are not a file on this computer are not copied. */
export const MOST_COPIED = 25 * 1024 * 1024;

export function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(",") + 1));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

const extension = (blob: Blob) =>
  (blob instanceof File && /\.([a-z0-9]{1,8})$/i.exec(blob.name)?.[1]) || blob.type.split("/")[1]?.replace("jpeg", "jpg") || "bin";

/** Saves a copy where the shell can open it, on the computer the shell runs on. */
export async function copyForShell(blob: Blob): Promise<string | null> {
  const base64 = await base64Of(blob);
  return (await window.electron?.ipcRenderer?.invoke("file.saveTempImage", { base64, ext: extension(blob) })) ?? null;
}

/**
 * Where dropped or pasted files are: their own place on this computer, otherwise a copy.
 * Copies over the limit are left out and counted.
 */
export async function placesOf(files: (Blob | File)[]): Promise<{ paths: string[]; tooLarge: number }> {
  const paths: string[] = [];
  let tooLarge = 0;
  for (const file of files) {
    const own = file instanceof File ? window._electronBridge?.pathOf?.(file) : undefined;
    if (own) {
      paths.push(own);
      continue;
    }
    if (file.size > MOST_COPIED) {
      tooLarge++;
      continue;
    }
    const copy = await copyForShell(file).catch(() => null);
    if (copy) paths.push(copy);
  }
  return { paths, tooLarge };
}
