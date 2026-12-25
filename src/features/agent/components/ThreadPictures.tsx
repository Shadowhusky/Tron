import { Pictures } from "../../../components/ui/Pictures";
import type { AttachedImage } from "../../../types";
import { useAddresses } from "../../box/pictures";
import { useThread } from "../threadContext";

/** The pictures of a request, or those that a step has brought. Each comes when it is shown. */
export function ThreadPictures({ images }: { images: AttachedImage[] }) {
  const { sessionId } = useThread();
  const addresses = useAddresses(sessionId, images);
  return <Pictures pictures={images.map(({ name, width, height }, key) => ({ key, name: name || "Attached image", address: addresses[key], width, height }))} />;
}
