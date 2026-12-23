import { pasteInto } from "../../services/keys";
import { readScreenBuffer } from "../../services/terminalBuffer";
import type { AttachedImage } from "../../types";
import { blobOf, placesOf, type AtShell } from "../../utils/droppedFiles";
import { sendAsPaste } from "../../utils/pasteToTerminal";
import { typedPaths } from "../../utils/shellPaths";
import type { Attachment } from "../agent/assistant";

const ROWS = 60;
/** Reading a picture takes an agent a moment, and a Return in the meantime would leave it behind. */
const LONGEST_MS = 2500;

/** The bottom of the screen, without the breaks and frames that a narrow one puts into a path. */
const shown = (sessionId: string) => (readScreenBuffer(sessionId, ROWS) ?? "").replace(/[\s│┃|]/g, "");
const countPictures = (sessionId: string) => shown(sessionId).match(/\[Image/g)?.length ?? 0;

/** Claude Code and Codex put `[Image #1]` or the like in the place of the path. Others keep the path. */
async function pastePicture(sessionId: string, path: string) {
  const before = countPictures(sessionId);
  const folder = path.split(/[/\\]/).at(-2)!;
  pasteInto(sessionId, typedPaths([path]));
  for (const until = Date.now() + LONGEST_MS; Date.now() < until; ) {
    await new Promise((done) => setTimeout(done, 50));
    if (countPictures(sessionId) > before || shown(sessionId).includes(folder)) return;
  }
}

/** Programs in a terminal open pictures as files, so each becomes one on the computer of the shell. */
export const copiesOf = (images: AttachedImage[], shell: AtShell) =>
  placesOf(images.map(({ base64, mediaType }) => new File([blobOf(base64, mediaType)], mediaType === "image/jpeg" ? "image.jpg" : "image.png", { type: mediaType })), { ...shell, isHere: false });

/** Gives an agent that runs in a terminal what stood in the box: each picture in a paste of its own, and then the text. */
export async function tellAgent(sessionId: string, pictures: string[], typed: string, attachment: Attachment | null) {
  for (const path of pictures) await pastePicture(sessionId, path);
  sendAsPaste(sessionId, [typed.trim(), attachment && `${attachment.label}\n${attachment.text}`].filter(Boolean).join("\n\n"));
}
