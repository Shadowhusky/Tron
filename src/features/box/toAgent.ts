import { pasteInto } from "../../services/keys";
import { readViewportText } from "../../services/terminalBuffer";
import type { AttachedImage } from "../../types";
import { blobOf, placesOf, type AtShell } from "../../utils/droppedFiles";
import { sendAsPaste } from "../../utils/pasteToTerminal";
import { typedPaths } from "../../utils/shellPaths";
import type { Attachment } from "../agent/assistant";

/** Reading a picture takes an agent a moment, and a Return in the meantime would leave it behind. */
const LONGEST_MS = 2500;

/** Without the breaks and frames that a narrow screen puts into a path. What has left the screen does not count: on Windows every redrawing leaves a copy there. */
const shown = (sessionId: string) => readViewportText(sessionId).replace(/[\s│┃|]/g, "");
const countPictures = (sessionId: string) => shown(sessionId).match(/\[Image/g)?.length ?? 0;

const pause = () => new Promise((done) => setTimeout(done, 50));

/** Until so many pictures stand there. Claude Code and Codex put `[Image #1]` or the like in the place of a path. Others keep the path. */
async function taken(sessionId: string, path: string, pictures: number) {
  const folder = path.split(/[/\\]/).at(-2)!;
  for (const until = Date.now() + LONGEST_MS; Date.now() < until; ) {
    await pause();
    if (countPictures(sessionId) >= pictures || shown(sessionId).includes(folder)) return;
  }
}

/** Programs in a terminal open pictures as files, so each becomes one on the computer of the shell. */
export const copiesOf = (images: AttachedImage[], shell: AtShell) =>
  placesOf(images.map(({ base64, mediaType }) => new File([blobOf(base64, mediaType)], mediaType === "image/jpeg" ? "image.jpg" : "image.png", { type: mediaType })), { ...shell, isHere: false });

/** Gives an agent that runs in a terminal what stood in the box: each picture in a paste of its own, and then the text. */
export async function tellAgent(sessionId: string, paths: string[], typed: string, attachment: Attachment | null) {
  // A program that is just drawing its screen again shows fewer for a moment.
  let pictures = 0;
  for (let i = 0; paths.length && i < 3; i++) {
    pictures = Math.max(pictures, countPictures(sessionId));
    await pause();
  }
  for (const path of paths) {
    pasteInto(sessionId, typedPaths([path]));
    await taken(sessionId, path, ++pictures);
  }
  sendAsPaste(sessionId, [typed.trim(), attachment && `${attachment.label}\n${attachment.text}`].filter(Boolean).join("\n\n"));
}
