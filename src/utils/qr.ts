import { encode } from "uqr";

/** A QR code as one path, one unit per module, for an SVG that is filled with the colour of the text. */
export function qrPath(text: string) {
  const { size, data } = encode(text, { ecc: "M", border: 0 });
  let d = "";
  data.forEach((row, y) => {
    for (let x = 0; x < size; x++) {
      if (!row[x]) continue;
      const start = x;
      while (row[x + 1]) x++;
      d += `M${start} ${y}h${x - start + 1}v1h-${x - start + 1}z`;
    }
  });
  return { size, d };
}
