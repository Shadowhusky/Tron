"""Draws every icon of the app: python3 scripts/icon/make.py

Needs macOS, Pillow and Blender. The husky comes from TronMark.tsx.
"""

import os
import re
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

root = Path(__file__).resolve().parents[2]
blender = os.environ.get("BLENDER", "/Applications/Blender.app/Contents/MacOS/Blender")
head, *_, face = re.findall(r'<path d="([^"]+)"', (root / "src/components/layout/TronMark.tsx").read_text())
GREEN, INK = "#1b7a4c", "#f3eddf"
SHEET = 2048
# The middle of the key's top is a little above the middle of the icon.
RAISE = 0.034


def strokes(path):
    """The points of a path that only has straight lines."""
    lines, x, y = [], 0, 0
    for command, values in re.findall(r"([MLHVZ]?)\s*([\d.\s]*)", path):
        numbers = [float(n) for n in values.split()]
        if command == "Z":
            lines[-1].append(lines[-1][0])
        elif command == "H":
            x = numbers[0]
            lines[-1].append((x, y))
        elif command == "V":
            y = numbers[0]
            lines[-1].append((x, y))
        for i in range(0, len(numbers) - 1, 2):
            x, y = numbers[i : i + 2]
            if command == "M" and i == 0:
                lines.append([])
            lines[-1].append((x, y))
    return lines


def legend(file, share, weight, solid=False):
    sheet = Image.new("L", (SHEET * 2, SHEET * 2))
    draw = ImageDraw.Draw(sheet)
    scale = share * SHEET * 2 / 1024
    left, top = SHEET * (1 - share), SHEET * (1 - share - 2 * RAISE)
    place = lambda points: [(left + x * scale, top + y * scale) for x, y in points]

    def line(points, width, tone):
        r = width * scale / 2
        draw.line(points, fill=tone, width=round(2 * r))
        for x, y in points:
            draw.ellipse((x - r, y - r, x + r, y + r), fill=tone)

    if solid:
        for points in strokes(head):
            draw.polygon(place(points), fill=255)
            line(place(points), weight, 255)
        line(place(strokes(face)[0]), weight * 1.15, 0)
    else:
        for points in strokes(head) + strokes(face):
            line(place(points), weight, 255)
    sheet.resize((SHEET, SHEET), Image.LANCZOS).save(file)


def photograph(folder, name, pixels, **how):
    print_, out = folder / f"{name}-legend.png", folder / f"{name}.png"
    legend(print_, **how)
    command = [blender, "-b", "--factory-startup", "--python-exit-code", "1", "-P", str(root / "scripts/icon/key.py")]
    return out, subprocess.Popen([*command, "--", print_, out, str(pixels)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def main():
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name)
        shots = {
            "large": photograph(folder, "large", 1024, share=0.635, weight=64),
            "small": photograph(folder, "small", 288, share=0.70, weight=90),
            "tiny": photograph(folder, "tiny", 144, share=0.80, weight=70, solid=True),
            # The same picture at every size, so its lines have to last down to 16 pixels.
            "mac": photograph(folder, "mac", 1024, share=0.68, weight=78),
        }
        for _, process in shots.values():
            if process.wait():
                raise SystemExit("Blender failed")
        keys = {kind: Image.open(file).convert("RGBA") for kind, (file, _) in shots.items()}

        def key(size):
            return keys["large" if size >= 100 else "small" if size >= 26 else "tiny"].resize((size, size), Image.LANCZOS)

        def icon(size, share, shadow=False):
            """Small icons get more of the square, or nothing is left of them."""
            tile = round(size * (share if size >= 64 else max(share, 0.875)) / 2) * 2
            canvas = Image.new("RGBA", (size, size))
            at = ((size - tile) // 2,) * 2
            cap = key(tile)
            if shadow and size >= 64:
                shade = Image.new("RGBA", (size, size))
                shade.paste((0, 0, 0, 255), (at[0], at[1] + round(size * 0.012)), cap.getchannel("A").point(lambda a: a * 77 // 255))
                canvas = shade.filter(ImageFilter.GaussianBlur(size * 0.012))
            canvas.alpha_composite(cap, at)
            return canvas

        def full(size, kind="large"):
            """iOS and macOS 26 cut the corners themselves, so they have to be filled."""
            wide = round(size * 1.3)
            back = keys[kind].resize((wide, wide), Image.LANCZOS)
            edge = (wide - size) // 2
            canvas = back.crop((edge, edge, edge + size, edge + size)).filter(ImageFilter.GaussianBlur(size * 0.02))
            canvas.alpha_composite(keys[kind].resize((size, size), Image.LANCZOS))
            return canvas.convert("RGB")

        build, public = root / "build", root / "public"
        icon(1024, 0.90).save(build / "icon.png", optimize=True)
        sizes = [16, 24, 32, 48, 64, 128, 256]
        windows = [icon(size, 0.97) for size in sizes]
        windows[-1].save(build / "icon.ico", sizes=[(size, size) for size in sizes], append_images=windows[:-1])
        iconset = folder / "icon.iconset"
        iconset.mkdir()
        for size in (16, 32, 128, 256, 512):
            icon(size, 0.8047, True).save(iconset / f"icon_{size}x{size}.png")
            icon(size * 2, 0.8047, True).save(iconset / f"icon_{size}x{size}@2x.png")
        subprocess.run(["iconutil", "-c", "icns", iconset, "-o", build / "icon.icns"], check=True)
        full(1024, "mac").save(build / "Tron.icon" / "Assets" / "key.png", optimize=True)

        for size in (16, 32):
            icon(size, 1).save(public / f"favicon-{size}x{size}.png", optimize=True)
        full(180).save(public / "apple-touch-icon.png", optimize=True)
        for size in (192, 512):
            icon(size, 0.97).save(public / f"icon-{size}.png", optimize=True)

    scale = 0.74
    (public / "logo.svg").write_text(
        f"""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <rect width="1024" height="1024" rx="230" fill="{GREEN}"/>
  <g transform="translate({512 * (1 - scale):.0f} {512 * (1 - scale):.0f}) scale({scale})" fill="none" stroke="{INK}" stroke-width="84" stroke-linejoin="round" stroke-linecap="round">
    <path d="{head}"/>
    <path d="{face}"/>
  </g>
</svg>
"""
    )


main()
