import type { Attachment } from "../features/agent/assistant";
import type { AttachedImage } from "../types";

/** Something that was said elsewhere in Tron, for whoever is in a session. */
export interface Told {
  text: string;
  attachment: Attachment | null;
  images: AttachedImage[];
}

const PATIENCE_MS = 15_000;

/**
 * It goes through the box of the session, which knows whether anybody there can take it now. False when it only lies in
 * the box, because a question is open there for example.
 */
export const tellSession = (sessionId: string, what: Told) =>
  new Promise<boolean>((done) => {
    setTimeout(done, PATIENCE_MS, false);
    window.dispatchEvent(new CustomEvent("tron:tell", { detail: { sessionId, ...what, done } }));
  });
