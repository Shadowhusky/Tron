"""Makes the symbols of Nerd Fonts fit Tron Mono: the separators of prompts go into src/assets/fonts/tron-box.woff2,
all others into tron-symbols.woff2, which a page only fetches when it needs one.

    uv run --no-project --with 'fonttools[woff]' scripts/fonts/symbols.py SymbolsNerdFontMono-Regular.ttf

The font is in NerdFontsSymbolsOnly.tar.xz of https://github.com/ryanoasis/nerd-fonts/releases (3.5.1).
"""
import sys
from pathlib import Path

from fontTools import subset
from fontTools.misc.transform import Transform
from fontTools.pens.transformPen import TransformPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

FONTS = Path(__file__).parents[2] / "src/assets/fonts"

# Tron Mono at 1000 units: a cell is 600 wide, a row of the terminal reaches from -335 to 1045.
CELL, BOTTOM, ROW, MIDDLE = 600, -335, 1380, 355
# There every symbol fills a square of 2048 units, from 410 below the line.
SQUARE, BELOW, CENTRE = 2048, -410, 614
# Wide enough to read, and with the space that usually follows a symbol inside of two cells.
ICON = 820

SEPARATORS = range(0xE0B0, 0xE0C0)  # one cell wide
# Triangles and half circles leave a part of the square empty.
WIDTHS = {**dict.fromkeys(range(0xE0B0, 0xE0B4), 1434), **dict.fromkeys(range(0xE0B4, 0xE0B8), 1097)}
SHAPES = range(0xE0C0, 0xE0D8)  # flames, pixels and the like, two cells wide
ICONS = [range(0xE000, 0xE00B), range(0xE200, 0xF534), range(0xF0001, 0xF1AF1)]


def onto_the_row(code: int, right: bool) -> Transform:
    """Exactly as high as a row. What stands out at the side covers the seam to the next cell."""
    width = CELL if code in SEPARATORS else 2 * CELL
    across = width / WIDTHS.get(code, SQUARE)
    left = CELL - SQUARE * across if right else 0
    up = ROW / SQUARE
    return Transform(across, 0, 0, up, left, BOTTOM - BELOW * up)


def onto_the_letters() -> Transform:
    scale = ICON / SQUARE
    return Transform(scale, 0, 0, scale, 10, MIDDLE - CENTRE * scale)


font = TTFont(sys.argv[1])
glyphs, names, table = font.getGlyphSet(), font.getBestCmap(), font["glyf"]
wanted = [code for span in (SEPARATORS, SHAPES, *ICONS) for code in span if code in names]

done = {}
for code in wanted:
    name = names[code]
    if name in done:
        continue
    box = table[name]
    if code in SEPARATORS or code in SHAPES:
        # Those that open a segment stand at the right edge of their cell.
        right = getattr(box, "xMin", 0) > 500 or getattr(box, "xMax", 0) > SQUARE + 60
        move = onto_the_row(code, right)
    else:
        move = onto_the_letters()
    pen = TTGlyphPen(None)
    glyphs[name].draw(TransformPen(pen, move))
    done[name] = pen.glyph()

for name, glyph in done.items():
    glyph.recalcBounds(table)
    table[name] = glyph
    font["hmtx"][name] = (CELL, getattr(glyph, "xMin", 0))

box_font = TTFont(FONTS / "tron-box.woff2")
for code in SEPARATORS:
    name = f"separator{code:X}"
    box_font["glyf"][name] = done[names[code]]
    box_font["hmtx"][name] = font["hmtx"][names[code]]
    for cmap in box_font["cmap"].tables:
        if cmap.isUnicode():
            cmap.cmap[code] = name
wanted = [code for code in wanted if code not in SEPARATORS]

font["head"].unitsPerEm = 1000
font["hhea"].ascent, font["hhea"].descent, font["hhea"].lineGap = 1005, -295, 0
about = font["OS/2"]
about.sTypoAscender, about.sTypoDescender, about.sTypoLineGap, about.usWinAscent, about.usWinDescent = 1005, -295, 0, 1005, 295

options = subset.Options(flavor="woff2", hinting=False, glyph_names=False, layout_features=[], name_IDs=[0, 1, 2, 5, 13, 14])
options.drop_tables += ["FFTM", "PfEd", "GSUB", "GPOS", "GDEF"]
for file, made, codes in (("tron-box.woff2", box_font, sorted(box_font.getBestCmap())), ("tron-symbols.woff2", font, wanted)):
    cut = subset.Subsetter(options)
    cut.populate(unicodes=codes)
    cut.subset(made)
    subset.save_font(made, FONTS / file, options)
    print(f"{file}: {len(codes)} characters, {(FONTS / file).stat().st_size / 1024:.1f} KB")
