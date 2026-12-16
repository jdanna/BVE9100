#!/usr/bin/env python3
"""
Draws the desktop app's icon: the REC key (desktop/icon-key.png) on the dark gradient tile of MAXINE Studio's icon, with
its red glow. Writes desktop/icon.png, icon.ico and icon.icns. Only needs rerunning if the design changes. Needs
Pillow and numpy.

    python3 scripts/make-icon.py
"""
import os
import numpy as np
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DESKTOP = os.path.join(ROOT, "desktop")
SIZE = 1024
AA = 4          # the tile's edge is drawn this much larger, then reduced
CORNER = 230    # the same tile as MAXINE Studio's and Luminary's icons
KEY = 0.66      # the key's share of the tile
GLOW = [(0, "#d0322a", 0.42), (0.55, "#8a2420", 0.16), (1, "#060e17", 0)]


def rgb(color):
    return np.array([int(color[i:i + 2], 16) for i in (1, 3, 5)], np.float64)


def ramp(t, stops):
    """Color and opacity along `t`, from (offset, color, opacity) stops."""
    offsets = [s[0] for s in stops]
    colors = np.stack([rgb(s[1]) for s in stops])
    return np.stack([np.interp(t, offsets, colors[:, i]) for i in range(3)], axis=-1), np.interp(t, offsets, [s[2] for s in stops])


def over(base, color, alpha):
    return base * (1 - alpha[..., None]) + color * alpha[..., None]


def radial(base, cx, cy, r, stops):
    y, x = np.mgrid[0:SIZE, 0:SIZE] + 0.5
    return over(base, *ramp(np.clip(np.hypot(x / SIZE - cx, y / SIZE - cy) / r, 0, 1), stops))


def tile():
    """MAXINE Studio's background: a diagonal gradient, a blue light at the left, the red glow in the middle."""
    y, x = np.mgrid[0:SIZE, 0:SIZE] + 0.5
    img, _ = ramp((x + y) / (2 * SIZE), [(0, "#202e3b", 1), (0.42, "#14222f", 1), (1, "#060e17", 1)])
    img = radial(img, 0.42, 0.50, 0.58, [(0, "#1a4a7a", 0.55), (1, "#060e17", 0)])
    img = radial(img, 0.50, 0.50, 0.44, GLOW)
    mask = Image.new("L", (SIZE * AA, SIZE * AA), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, SIZE * AA - 1, SIZE * AA - 1), CORNER * AA, fill=255)
    alpha = np.asarray(mask.resize((SIZE, SIZE), Image.BOX), np.float64)
    return Image.fromarray(np.clip(np.rint(np.dstack((img, alpha))), 0, 255).astype(np.uint8))


def main():
    out = tile()
    key = Image.open(os.path.join(DESKTOP, "icon-key.png")).convert("RGBA")
    box = key.getchannel("A").point(lambda a: 255 if a > 8 else 0).getbbox()   # the key and its shadow
    key = key.crop(box)
    scale = KEY * SIZE / max(key.size)
    key = key.resize((round(key.width * scale), round(key.height * scale)), Image.LANCZOS)
    layer = Image.new("RGBA", out.size)
    layer.paste(key, ((SIZE - key.width) // 2, (SIZE - key.height) // 2))
    out = Image.alpha_composite(out, layer)
    out.putalpha(tile().getchannel("A"))   # nothing outside the tile
    out.resize((512, 512), Image.LANCZOS).save(os.path.join(DESKTOP, "icon.png"))
    out.save(os.path.join(DESKTOP, "icon.ico"), sizes=[(s, s) for s in (16, 24, 32, 48, 64, 128, 256)])
    out.save(os.path.join(DESKTOP, "icon.icns"))


if __name__ == "__main__":
    main()
