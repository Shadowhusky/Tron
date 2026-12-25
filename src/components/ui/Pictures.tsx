import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from "framer-motion";
import { X } from "lucide-react";
import { useZoom } from "../../hooks/useZoom";
import { returnFocus } from "../../services/keys";
import { spring } from "../../utils/motion";

export interface Picture {
  key: string | number;
  name: string;
  /** Missing while it is on its way. */
  address?: string;
  /** Without it a picture tells its size once it is there. */
  width?: number;
  height?: number;
}

/** What is taller or wider than this loses its ends in the row, not on the way to its full size. */
const [NARROWEST, WIDEST] = [0.62, 2.4];
const shape = ({ width, height }: Picture) => (width && height ? Math.min(WIDEST, Math.max(NARROWEST, width / height)) : 1);

const MARGIN = 28;
const CORNER = { thumb: 9, whole: 10 };
/** So far a picture is pulled away before it goes back into its row. */
const LET_GO = 90;

interface WholeProps {
  pictures: Picture[];
  at: number;
  thumb: () => HTMLImageElement | undefined;
  onMove: (step: number) => void;
  onClose: () => void;
}

/** One picture as large as it fits, and larger with two fingers. It comes out of its place in the row and goes back there. */
function Whole({ pictures, at, thumb, onMove, onClose }: WholeProps) {
  const still = useReducedMotion();
  const panel = useRef<HTMLDivElement>(null);
  const [first] = useState(at);
  const { address, name, ...known } = pictures[at];

  // On its way back the keys belong to what was there before.
  const present = useIsPresent();
  useEffect(() => {
    if (!present) return;
    const before = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => returnFocus(before);
  }, [present]);

  const own = { width: thumb()?.naturalWidth || known.width || 1, height: thumb()?.naturalHeight || known.height || 1 };
  const fit = Math.min(1, (innerWidth - 2 * MARGIN) / own.width, (innerHeight - 2 * MARGIN) / own.height);
  const [width, height] = [own.width * fit, own.height * fit];
  const zoom = useZoom(panel, { width, height, most: Math.max(3, 1.5 / fit) });
  const close = () => {
    zoom.reset();
    onClose();
  };
  /** A tap on a large one makes it whole again, the next one puts it back. */
  const onTap = () => {
    if (zoom.isTap()) (zoom.isLarge ? zoom.reset : close)();
  };
  const move = (step: number) => {
    zoom.reset();
    onMove(step);
  };
  /** The same picture where and how the row shows it. */
  const inRow = () => {
    const place = thumb()?.getBoundingClientRect();
    if (still || !place?.width) return { opacity: 0 };
    const scale = Math.max(place.width / width, place.height / height);
    const [down, across] = [(height - place.height / scale) / 2, (width - place.width / scale) / 2];
    return {
      x: place.left + place.width / 2 - innerWidth / 2,
      y: place.top + place.height / 2 - innerHeight / 2,
      scale,
      clipPath: `inset(${down}px ${across}px round ${CORNER.thumb / scale}px)`,
    };
  };

  const onKeyDown = (e: KeyboardEvent) => {
    e.stopPropagation();
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (step) move(step);
    else if (["Escape", "Enter", " "].includes(e.key)) close();
    else return;
    e.preventDefault();
  };

  return (
    <div
      ref={panel}
      className="picture-whole"
      role="dialog"
      aria-modal
      aria-label={name}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onPointerDown={zoom.onPointerDown}
      onPointerMove={zoom.onPointerMove}
      onPointerUp={zoom.onPointerUp}
      onPointerCancel={zoom.onPointerUp}
    >
      <motion.div className="picture-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} onClick={onTap} />
      <motion.div className="picture-zoom" style={zoom.style}>
        <motion.img
          key={address}
          src={address}
          alt={name}
          draggable={false}
          data-large={zoom.isLarge || undefined}
          style={{ width, height }}
          variants={{ inRow, whole: { x: 0, y: 0, scale: 1, opacity: 1, clipPath: `inset(0px 0px round ${CORNER.whole}px)` } }}
          initial={at === first ? "inRow" : { opacity: 0 }}
          animate="whole"
          exit="inRow"
          transition={still ? { duration: 0.15 } : spring}
          drag={still || zoom.isLarge ? false : "y"}
          dragSnapToOrigin
          dragElastic={0.9}
          dragConstraints={{ top: 0, bottom: 0 }}
          onDragEnd={(_, { offset, velocity }) => !zoom.isLarge && (Math.abs(offset.y) > LET_GO || Math.abs(velocity.y) > 600) && close()}
          onTap={onTap}
        />
      </motion.div>
    </div>
  );
}

interface PicturesProps {
  pictures: Picture[];
  onRemove?: (key: Picture["key"]) => void;
}

/** Pictures in a row, in their own proportions. A press shows one in full. */
export function Pictures({ pictures, onRemove }: PicturesProps) {
  const row = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(null);
  /** Its place in the row stays empty until it is back. */
  const [away, setAway] = useState<number | null>(null);
  const [sizes, setSizes] = useState<Record<Picture["key"], { width: number; height: number }>>({});
  const at = open !== null && open < pictures.length ? open : null;
  const show = (i: number) => {
    setOpen(i);
    setAway(i);
  };

  return (
    <>
      <div ref={row} className="pictures">
        {pictures.map((picture, i) => (
          <span key={picture.key} className="picture" style={{ "--shape": shape({ ...picture, ...sizes[picture.key] }) } as CSSProperties} data-away={away === i || undefined}>
            <button type="button" aria-label={`Show ${picture.name}`} title={picture.name} disabled={!picture.address} onPointerDown={(e) => e.preventDefault()} onClick={() => show(i)}>
              {picture.address && (
                <img
                  src={picture.address}
                  alt={picture.name}
                  draggable={false}
                  onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => !picture.width && setSizes((was) => ({ ...was, [picture.key]: { width, height } }))}
                />
              )}
            </button>
            {onRemove && (
              <button type="button" className="picture-remove" aria-label={`Remove ${picture.name}`} title="Remove" onPointerDown={(e) => e.preventDefault()} onClick={() => onRemove(picture.key)}>
                <X aria-hidden />
              </button>
            )}
          </span>
        ))}
      </div>
      {createPortal(
        <AnimatePresence onExitComplete={() => setAway(null)}>
          {at !== null && (
            <Whole
              key="whole"
              pictures={pictures}
              at={at}
              thumb={() => row.current?.querySelectorAll("img")[at]}
              onMove={(step) => show((at + step + pictures.length) % pictures.length)}
              onClose={() => setOpen(null)}
            />
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
