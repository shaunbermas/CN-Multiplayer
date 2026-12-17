"""CN TRIAL Stage 02 · AGAWAN BASE surface detail (decision 079, owner 17 Dec 2026: the textures on the houses "and
every part of the map ... looks low quality, stretched").

The street's walls were one 256 px plaster cell stretched across a whole facade (up to 30 m). This script paints ONE
seamless, high-resolution detail tile that the game projects in world space (box-mapped, 1.6 m per tile, 320 px per
metre) over every solid surface, so nothing is stretched and nothing gets blurry up close:

  RGB  tangent-space normal (x right, y up) from a height field: sand-and-cement render grain, trowel sweeps,
       hairline cracks, chipped patches and pitting
  A    albedo detail (0.5 = no change): the same features as light and dark variation, plus faint repaint patches

Painted by code with a fixed seed (numpy + Pillow): no photographs, third-party or AI-generated images.

Output: art/stage02/source/T02_SurfaceDetail.png and blender/exports/stage02/T02_SurfaceDetail.webp (linear data).
Usage: python tools/stage02/generate_surface_detail.py
"""
from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("street_art", HERE / "generate_street_art.py")
street = importlib.util.module_from_spec(spec)
spec.loader.exec_module(street)  # type: ignore[union-attr]
tile_noise = street.tile_noise
SRC, RUN = street.SRC, street.RUN

S = 512


def wrap_lines(seed: int, n: int, step: tuple[float, float], jitter: float, width: tuple[int, int], val: int) -> np.ndarray:
    """Hairline cracks that wrap around the tile edges (drawn on a 3x3 canvas, centre cropped)."""
    rng = np.random.default_rng(seed)
    img = Image.new("L", (S * 3, S * 3), 0)
    d = ImageDraw.Draw(img)
    for _ in range(n):
        x, y = rng.uniform(0, S), rng.uniform(0, S)
        pts = [(x, y)]
        ang = rng.uniform(0, np.pi * 2)
        for _k in range(int(rng.integers(6, 16))):
            ang += rng.uniform(-jitter, jitter)
            L = rng.uniform(*step)
            x += np.cos(ang) * L; y += np.sin(ang) * L
            pts.append((x, y))
        w = int(rng.integers(width[0], width[1] + 1))
        for ox in (-S, 0, S):
            for oy in (-S, 0, S):
                d.line([(px + S + ox, py + S + oy) for px, py in pts], fill=val, width=w)
    return np.asarray(img.crop((S, S, S * 2, S * 2)), np.float32) / 255.0


def main() -> None:
    rng = np.random.default_rng(7901)
    # height field
    grain = tile_noise(rng, S, S, 0.7)                    # sand in the cement render (very fine)
    fine = tile_noise(rng, S, S, 2.5)
    trowel = tile_noise(rng, S, S, 7.0, aniso=3.5)        # sweeping trowel marks, wider than tall
    broad = tile_noise(rng, S, S, 30.0)
    pits = (tile_noise(rng, S, S, 1.2) > 0.82).astype(np.float32)
    chips = np.clip((tile_noise(rng, S, S, 11.0) - 0.78) * 8.0, 0, 1)   # spots where the render chipped off
    cracks = wrap_lines(7902, 9, (6, 18), 0.7, (1, 2), 255)
    cracks = np.asarray(Image.fromarray((cracks * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6)), np.float32) / 255.0
    h = (grain - 0.5) * 0.45 + (fine - 0.5) * 0.35 + (trowel - 0.5) * 0.55 + (broad - 0.5) * 0.25
    h -= pits * 0.35 + cracks * 0.9 + chips * 0.5
    # normal from the height field (wrapping gradient)
    k = 5.0
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    n = np.stack([-dx, dy, np.ones_like(h)], -1)   # image rows run down, so +y (up) is the negative row gradient
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    # albedo detail around 0.5
    repaint = tile_noise(rng, S, S, 45.0)
    alb = 0.5 + (grain - 0.5) * 0.18 + (fine - 0.5) * 0.14 + (trowel - 0.5) * 0.12 + (repaint - 0.5) * 0.22
    alb -= cracks * 0.16 + pits * 0.08 + chips * 0.16
    alb = np.clip(alb, 0, 1)
    rgba = np.concatenate([n * 0.5 + 0.5, alb[..., None]], -1)
    arr = (np.clip(rgba, 0, 1) * 255).astype(np.uint8)
    img = Image.fromarray(arr, "RGBA")
    src = SRC / "T02_SurfaceDetail.png"
    img.save(src, optimize=True)
    rt = RUN / "T02_SurfaceDetail.webp"
    img.save(rt, quality=70, alpha_quality=80, method=6)
    print(rt, rt.stat().st_size)


if __name__ == "__main__":
    main()
