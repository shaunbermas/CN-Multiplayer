"""Jingle Rush snowy-mountain matte layers (decision 077; owner, 16 Dec 2026: "make the same matte painting background
same as stage 1 with the same fog effect to make it look natural ... Stage 3 should be snowy mountains. Let's remove
unecessary png flatten images in stage 3, let's incorporate the same treatment you did in stage 1 wherein we have a
matte painting as a background (Mountains), then there's middle ground assets where it's real 3d").

Painted the way Stage 01's layers are (tools/stage01/generate_matte_layers.py, whose helpers this reuses): seamless
panoramas on cylinders at different distances, so they slide against each other as you drive, each fading into the
fog. Snowy and clean instead of an industrial yard: no buildings, no lights, no dirt. Painted in daylight colours;
the game darkens and tints them for the night and mixes them toward the fog colour.

  RS01_Clouds    soft snow-cloud decks over the ranges (translucent, fades out at the top)
  RS02_FarPeaks  three ranges of high snowy peaks: sunlit snow faces, blue shadow faces, a few rock ribs
  RS03_Ridges    nearer rolling snowy ridges with snow-dusted pine woods on their slopes
  RS04_SnowWoods rows of snow-laden conifers at the edge of the valley, with mist pooling between the trunks

Every image is original procedural artwork with fixed seeds (no photographs, third-party or AI images).
Usage: python tools/stage03/snow_matte.py  (writes art/stage03/source/*.png, blender/exports/stage03/*.webp and the
placement manifest blender/exports/stage03/STAGE_03_MATTE.json)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "stage01"))
from generate_matte_layers import Mask, c, conifer, over, periodic_profile, tile_noise, bleed  # noqa: E402
from PIL import Image  # noqa: E402

ROOT = HERE.parents[1]
SRC = ROOT / "art/stage03/source"
RUN = ROOT / "blender/exports/stage03"

SNOW = c("#f3f6ff")
SNOW_SHADE = c("#b7c1ea")
ROCK = c("#6f78a8")
HAZE = c("#c9cbe9")          # daylight haze; the game re-tints toward the live fog colour
PINE = c("#2d4a5a")
PINE_FAR = c("#5d7590")


def save(name: str, rgba: np.ndarray, quality: int = 84) -> dict:
    rgba = bleed(rgba)
    img = Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), "RGBA")
    src = SRC / f"{name}.png"
    img.save(src, optimize=True)
    rt = RUN / f"{name}.webp"
    img.save(rt, quality=quality, alpha_quality=80, method=6, exact=False)
    return {"texture": str(rt.relative_to(ROOT)), "px": list(img.size), "runtime_bytes": rt.stat().st_size}


def clouds(seed: int = 7601) -> np.ndarray:
    W, H = 2048, 512
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W, 4), np.float32)
    y = (np.arange(H) / H)[:, None]
    hi = tile_noise(rng, H, W, 24.0, aniso=4.0)
    lo = tile_noise(rng, H, W, 38.0, aniso=3.0)
    det = tile_noise(rng, H, W, 5.0, aniso=2.0)
    hi_a = np.clip((hi - 0.5) * 3.0 + (det - 0.5) * 0.6, 0, 1) * np.exp(-((y - 0.3) / 0.18) ** 2)
    lo_a = np.clip((lo - 0.4) * 2.4 + (det - 0.5) * 0.5, 0, 1) * np.clip((y - 0.38) / 0.25, 0, 1)
    over(img, c("#e9ebfb") * (0.9 + 0.12 * det[..., None]), hi_a * 0.5)
    over(img, c("#d4d6f0") * (0.9 + 0.1 * det[..., None]), lo_a * 0.75)
    band = np.clip((y - 0.6) / 0.4, 0, 1) ** 1.3
    over(img, np.broadcast_to(HAZE, img[..., :3].shape).copy(), np.broadcast_to(band * 0.6, (H, W)).copy())
    f = np.clip(y / 0.6, 0, 1)
    img[..., 3] *= f * f * (3 - 2 * f)
    return img


def peaky_profile(rng, W: int, n: int, width: tuple[float, float]) -> np.ndarray:
    """Seamless skyline of sharp mountain peaks: the highest of many tent-shaped peaks, with a jagged edge."""
    x = np.arange(W, dtype=np.float32)
    prof = np.zeros(W, np.float32)
    for _ in range(n):
        cx, h = rng.uniform(0, W), rng.uniform(0.35, 1.0)
        w = rng.uniform(*width) * W * (0.6 + 0.4 * h)
        d = np.minimum(np.abs(x - cx), W - np.abs(x - cx))
        prof = np.maximum(prof, h * np.clip(1 - d / w, 0, 1) ** 1.15)
    prof += periodic_profile(rng, W, [(61, 1.0), (131, 0.5), (263, 0.25)]) * 0.05
    prof -= prof.min()
    return prof / prof.max()


def snowy_range(img, rng, W, H, base, amp, octs, pw, haze, tex, rib, peaks=0):
    """One range: a jagged top profile, sunlit and shadowed snow faces from the slope, rock ribs, haze."""
    y = (np.arange(H) / H)[:, None]
    prof = peaky_profile(rng, W, peaks, (0.02, 0.05)) if peaks else periodic_profile(rng, W, octs) ** pw
    top = base - amp * prof
    edge = np.clip((y - top[None, :]) * H / 1.3, 0, 1)
    # slope of the skyline; faces run diagonally down from it (left-lit: rising slopes are sunlit)
    slope = np.gradient(np.concatenate([prof[-8:], prof, prof[:8]]))[8:-8] * W
    depth_px = (y - top[None, :]) * H
    shift = np.clip(depth_px * 0.8, 0, None).astype(np.int32)
    xs = (np.arange(W)[None, :] + shift) % W
    face = slope[xs]
    lit = 1 / (1 + np.exp(np.clip(face * 2.0, -40, 40)))                            # 1 sunlit, 0 shadow
    lit = lit * 0.85 + 0.15 * tex
    rgb = SNOW_SHADE + (SNOW - SNOW_SHADE) * lit[..., None]
    # rock ribs where the face is steep, thinning out toward the foot (snow everywhere lower down)
    ribs = np.clip((np.abs(face) - 0.9) * 1.4, 0, 1) * np.clip(1 - depth_px / (H * 0.35), 0, 1) * np.clip((tex - 0.55) * 4, 0, 1) * rib
    rgb = rgb * (1 - ribs[..., None] * 0.55) + ROCK * ribs[..., None] * 0.55
    # aerial perspective: farther ranges and the valley floor dissolve into the haze
    fog = np.clip(haze + 0.5 * np.clip((y - 0.55) / 0.45, 0, 1), 0, 1)[..., None]
    rgb = rgb * (1 - fog) + HAZE * fog
    over(img, rgb, edge)


def far_peaks(seed: int = 7602) -> np.ndarray:
    W, H = 4096, 512
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W, 4), np.float32)
    tex = tile_noise(rng, H, W, 10.0)
    snowy_range(img, rng, W, H, 0.4, 0.36, [(2, 1.0), (5, 0.7), (11, 0.5), (23, 0.3), (47, 0.14), (97, 0.05)], 2.4, 0.42, tex, 0.5, peaks=70)
    snowy_range(img, rng, W, H, 0.52, 0.24, [], 1, 0.28, tex, 0.7, peaks=90)
    snowy_range(img, rng, W, H, 0.7, 0.16, [(3, 1.0), (8, 0.5), (19, 0.25), (47, 0.08)], 1.2, 0.16, tex, 1.0)
    return img


def ridges(seed: int = 7603) -> np.ndarray:
    W, H = 4096, 512
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W, 4), np.float32)
    tex = tile_noise(rng, H, W, 8.0)
    y = (np.arange(H) / H)[:, None]
    for base, amp, haze in ((0.5, 0.26, 0.3), (0.68, 0.2, 0.14)):
        snowy_range(img, rng, W, H, base, amp, [(2, 1.0), (4, 0.6), (9, 0.3), (21, 0.12)], 1.3, haze, tex, 0.0)
        # pine woods on the slopes: small snowy conifer silhouettes below the ridge line
        prof_top = base - amp * 0.5
        m = Mask(W, H)
        for x in rng.uniform(0, W, 900):
            yy = (prof_top + rng.uniform(0.02, 0.3)) * H
            h = rng.uniform(10, 26) * (1 + (yy / H - 0.4))
            conifer(m, float(x), float(yy), h, h * 0.42, rng)
        a = m.array() * np.clip((y - prof_top) / 0.08, 0, 1) * (img[..., 3] > 0.5)
        col = PINE_FAR * (1 - haze) + HAZE * haze
        over(img, np.broadcast_to(col, img[..., :3].shape).copy(), a * 0.8)
    return img


def snow_woods(seed: int = 7604) -> np.ndarray:
    W, H = 4096, 512
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W, 4), np.float32)
    tex = tile_noise(rng, H, W, 3.0)
    rows = ((300, (80, 150), 0.5, 5.0), (350, (100, 190), 0.36, 4.2), (400, (120, 230), 0.22, 3.4), (450, (140, 270), 0.1, 2.6))
    for base, (h0, h1), haze, dens in rows:
        m = Mask(W, H)
        p = periodic_profile(rng, W, [(2, 1), (5, 0.6), (13, 0.3)])
        for x in np.sort(rng.uniform(0, W, int(W / 100 * dens))):
            if rng.uniform() > 0.35 + 0.65 * p[int(x) % W]:
                continue
            h = rng.uniform(h0, h1) * (0.7 + 0.5 * p[int(x) % W])
            conifer(m, float(x), base + rng.uniform(-6, 6), h, h * rng.uniform(0.34, 0.46), rng)
        m.rect(0, base, W, H)
        a = m.array()
        # snow on every branch tier: where the silhouette has empty space just above it
        above = np.roll(a, 5, axis=0)
        yy = np.arange(H)[:, None].astype(np.float32)
        tiers = ((yy + tex * 9) % 15 < 5).astype(np.float32) * (tex[..., :] > 0.35)   # snow lying on each branch tier
        snow = np.clip(np.clip(a - above, 0, 1) * 3 + tiers * 0.85 + (yy >= base) * 1.0, 0, 1)
        pine = PINE * (0.9 + 0.2 * tex[..., None])
        rgb = pine * (1 - snow[..., None]) + SNOW * snow[..., None]
        rgb = rgb * (1 - haze) + HAZE * haze
        over(img, rgb, a)
    # mist pooling between the trunks, more toward the foot
    yy = (np.arange(H) / H)[:, None]
    mix = np.clip((yy - 0.6) / 0.4, 0, 1)[..., None] * 0.6
    img[..., :3] = img[..., :3] * (1 - mix) + HAZE * mix
    return img


# radius = metres past the course's half diagonal (the game measures it); distances grow as Stage 01's do
LAYERS = [
    ("RS01_Clouds", clouds, {"past": 1000, "height": 700, "bottom": -40, "fog": 0.35, "order": 0, "drift": 0.0012}),
    ("RS02_FarPeaks", far_peaks, {"past": 700, "height": 340, "bottom": -40, "fog": 0.42, "order": 1}),
    ("RS03_Ridges", ridges, {"past": 360, "height": 150, "bottom": -20, "fog": 0.34, "order": 2}),
    ("RS04_SnowWoods", snow_woods, {"past": 190, "height": 64, "bottom": -5, "fog": 0.26, "order": 3}),
]


def main() -> None:
    SRC.mkdir(parents=True, exist_ok=True)
    manifest = {
        "stage": "STAGE_03_CHRISTMAS_RUSH",
        "generator": "tools/stage03/snow_matte.py",
        "decision": "077 (owner, 16 Dec 2026): Stage 01's matte-painting treatment with snowy mountains",
        "licensing": "Original procedural artwork generated by the project's own script with fixed seeds. No photographs, third-party or AI-generated images.",
        "layers": [],
    }
    only = sys.argv[1:]
    for name, fn, place in LAYERS:
        if only and name not in only:
            continue
        info = save(name, fn())
        manifest["layers"].append({"id": name, **place, **info})
        print(name, info["runtime_bytes"])
    if not only:
        (RUN / "STAGE_03_MATTE.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
