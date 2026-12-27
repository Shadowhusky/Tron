/** So much of its end stays. That tells `Order.tsx` from `Order.test.tsx`. */
const END = 12;
/** Here the letter before would lose a part of itself: a mark, its second half, or what is joined to it. */
const isWithin = (name: string, at: number) => /^[\p{M}\u200d\udc00-\udfff]/u.test(name.slice(at)) || name[at - 1] === "\u200d";

/** The name of a file. Where it has no room, its middle goes. */
export function FileName({ name }: { name: string }) {
  let at = name.length > 2 * END ? name.length - END : name.length;
  while (at > 0 && isWithin(name, at)) at--;
  return (
    <span className="file-name">
      <span>{name.slice(0, at)}</span>
      {at < name.length && <span>{name.slice(at)}</span>}
    </span>
  );
}
