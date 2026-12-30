"""Packs the wear maps both renderers use into one tiling texture.

wear.webp    red = finger grease (where gloss turns dull), green = hairline scratches, blue = mould grain for slope faces
wear_n.webp  the scratches and the grain as a normal map: rg = scratches, ba = grain
scratch_n.webp, grain_n.webp  the same two apart, as the page loads them
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

T = Path(__file__).resolve().parent.parent / "data" / "textures"
N = 2048


def grey(name):
    a = np.asarray(Image.open(T / name).convert("L").resize((N, N), Image.LANCZOS), float) / 255
    lo, hi = np.percentile(a, (1, 99.7))
    return np.clip((a - lo) / max(hi - lo, 1e-6), 0, 1)


def blur(a, sigma):
    """Gaussian blur that wraps around, so the tile keeps its seamless edge."""
    f = np.fft.fftfreq(N)
    g = np.exp(-2 * (np.pi * sigma) ** 2 * (f[:, None] ** 2 + f[None] ** 2))
    return np.fft.ifft2(np.fft.fft2(a) * g).real


def slope(h, strength):
    return [np.clip((np.roll(h, 1, ax) - np.roll(h, -1, ax)) * strength * 0.5 + 0.5, 0, 1) for ax in (1, 0)]


def hairlines(rng, count):
    """Scratches from rubbing about in a bin of bricks: short, curved, in every direction, most of them faint."""
    sheet = Image.new("L", (N, N))
    draw = ImageDraw.Draw(sheet)
    for _ in range(count):
        at, turn, bend = rng.uniform(0, N, 2), rng.uniform(0, 2 * np.pi), rng.normal(0, 0.0012)
        steps = int(rng.gamma(2.0, 9)) + 4
        line = [at]
        for _ in range(steps):
            turn += bend * 12
            at = at + 12 * np.array([np.cos(turn), np.sin(turn)])
            line.append(at)
        shade = int(255 * min(1, rng.gamma(1.6, 0.2) + 0.08))
        for dx in (-N, 0, N):
            for dy in (-N, 0, N):
                draw.line([(x + dx, y + dy) for x, y in line], fill=shade, width=1 if rng.random() < 0.9 else 2)
    return np.asarray(sheet, float) / 255


rng = np.random.default_rng(7)
prints, smears, scratches = grey("raw_fingerprints_Opacity.jpg"), grey("raw_smudges_Opacity.jpg"), hairlines(rng, 1500)
grease = np.clip(prints * 0.75 + blur(smears, 2) * 0.5, 0, 1)
noise = rng.standard_normal((N, N))
grain = blur(noise, 2.2)
grain = grain / grain.std() * 0.6 + blur(noise[::-1], 5) / blur(noise[::-1], 5).std() * 0.4
grain01 = np.clip(grain / 6 + 0.5, 0, 1)
sx, sy = slope(blur(scratches, 0.7), 1.6)
gx, gy = slope(grain, 0.55)
u8 = lambda *c: np.round(np.stack(c, -1) * 255).astype(np.uint8)  # noqa: E731
Image.fromarray(u8(grease, scratches, grain01), "RGB").save(T / "wear.webp", quality=92, method=4)
Image.fromarray(u8(sx, sy, gx, gy), "RGBA").save(T / "wear_n.webp", lossless=False, quality=95, method=4, exact=True)
Image.fromarray(u8(sx, sy, np.sqrt(np.clip(1 - (sx * 2 - 1) ** 2 - (sy * 2 - 1) ** 2, 0, 1)) / 2 + .5), "RGB").resize((1024, 1024), Image.LANCZOS).save(T / "scratch_n.webp", quality=92, method=4)
Image.fromarray(u8(gx, gy, np.sqrt(np.clip(1 - (gx * 2 - 1) ** 2 - (gy * 2 - 1) ** 2, 0, 1)) / 2 + .5), "RGB").resize((1024, 1024), Image.LANCZOS).save(T / "grain_n.webp", quality=92, method=4)
