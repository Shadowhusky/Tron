/** The old way, which also works on a page that came over plain http, as long as somebody has just pressed something. */
function copyAsBefore(text: string): boolean {
  const field = document.createElement("textarea");
  field.value = text;
  field.style.cssText = "position:fixed;left:-9999px;top:-9999px;opacity:0";
  document.body.append(field);
  field.focus({ preventScroll: true });
  field.select();
  try {
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    field.remove();
  }
}

/** Copies a text, and says whether that worked. */
export async function writeClipboardText(text: string): Promise<boolean> {
  if (!navigator.clipboard?.writeText) return copyAsBefore(text);
  return navigator.clipboard.writeText(text).then(() => true, () => copyAsBefore(text));
}
