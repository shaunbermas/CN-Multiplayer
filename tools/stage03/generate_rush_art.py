"""CN TRIAL Stage 03 · CHRISTMAS RUSH art pass (owner, 15 Dec 2026): painted backgrounds, tree sprites and detailed
textures for the course, made the same way as Stage 02's street art (tools/stage02/generate_street_art.py).

The owner asked to "make the environment outside the track a png to lessen the size of this stage similar to what we
did on stage 1 and 2", to make the track and everything in the players' view "more detailed in texture", and to "add
real trees or at least a png of it". Everything here is painted by code with fixed seeds (numpy + Pillow): no
photographs, no third-party or AI-generated images.

Matte layers (seamless panoramas on inward-facing cylinders around the whole course, like Stages 01 and 02):
  MP04_NorthPole     the snowy North Pole ranges at dusk: three mountain ranges with lit snow caps, pine-covered
                     foothills, log cabins and a little village with lit windows, a far lit Christmas tree
  MP05_Candyland     (decision 066) the candyland midground just outside the course: gingerbread village, frozen
                     lake, lollipop forest, Sugarplum City, a candy river with a cane bridge, pine woods
                     (tools/stage03/candyland_band.py; its light layer is half size)
Each matte layer has a light layer (the same picture's window and string lights only), which the game adds on top as
the evening turns to night in the course's night section.

Sprites and textures:
  T03_Trees          four tree sprites (snowy pine, slim spruce, heavy fir, a decorated tree) for the roadside
  T03_Asphalt, T03_Cobble, T03_Planks, T03_SnowRoad, T03_Snow, T03_Ice, T03_Metal (+ *_N normal maps), T03_Glaze
  and T03_Frost: decision 074 surface textures, painted by candy_textures.py (see surface_textures(); re-paint only
  them with `python tools/stage03/generate_rush_art.py textures`). The 512 px versions below are kept for reference.
  (T03_Rock retired: the cliff is a snow mountain now; rock() is kept for reference)

Output:
  art/stage03/source/<id>.png        full-resolution PNG sources (not committed: rerun this script)
  blender/exports/stage03/<id>.webp  runtime textures (sRGB) loaded by the game
  blender/exports/stage03/STAGE_03_ART.json  manifest: layer placement and sprite cells

Usage: python tools/stage03/generate_rush_art.py
"""
from __future__ import annotations

import json
import math
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools/stage02"))
from generate_street_art import Canvas, mix, rgb, shade, tile_noise  # noqa: E402  (Stage 02's painting kit)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from candyland_band import candyland_band  # noqa: E402  (decision 066 midground)

SRC = ROOT / "art/stage03/source"
RUN = ROOT / "blender/exports/stage03"
SRC.mkdir(parents=True, exist_ok=True)
RUN.mkdir(parents=True, exist_ok=True)

def C(c) -> tuple[int, int, int]:
    """A colour as an RGB tuple (hex strings or tuples)."""
    return tuple(c[:3]) if isinstance(c, tuple) else rgb(c)


WARM = ["#ffd27a", "#ffc35e", "#ffe2a6", "#ffb86b", "#fff0c8"]
BULB = ["#ffd27a", "#ff5b5b", "#6be2ff", "#9dff7a", "#ff9ef0", "#fff4d6"]


def save(name: str, rgba: np.ndarray, quality: int = 84, alpha: bool = True) -> dict:
    arr = (np.clip(rgba if alpha else rgba[..., :3], 0, 1) * 255).astype(np.uint8)
    img = Image.fromarray(arr, "RGBA" if alpha else "RGB")
    src = SRC / f"{name}.png"
    img.save(src, optimize=True)
    rt = RUN / f"{name}.webp"
    img.save(rt, quality=quality, alpha_quality=88, method=6)
    return {"texture": str(rt.relative_to(ROOT)), "source": str(src.relative_to(ROOT)), "px": list(img.size), "runtime_bytes": rt.stat().st_size}


def periodic_ridge(rng: np.random.Generator, w: int, octaves: list[tuple[int, int, float]]) -> np.ndarray:
    """A seamless 1D ridge line: sums of sines with whole-number cycles round the panorama, sharpened into peaks."""
    x = np.arange(w) / w
    h = np.zeros(w, np.float32)
    for lo, hi, amp in octaves:
        for _ in range(3):
            f = rng.integers(lo, hi + 1)
            h += amp * np.sin(2 * np.pi * (f * x + rng.random()))
    h = (h - h.min()) / (h.max() - h.min())
    return 1 - np.abs(np.sin(h * np.pi * 0.5 + 0.0)) ** 1.0 * 0 + h  # keep simple: normalised


def peaks(rng: np.random.Generator, w: int, n: int, wmin: float, wmax: float, hmin: float, hmax: float) -> np.ndarray:
    """A seamless mountain profile: n triangular-ish peaks with jagged shoulders (height 0..1 per column)."""
    x = np.arange(w, dtype=np.float32)
    h = np.zeros(w, np.float32)
    for _ in range(n):
        c = rng.random() * w
        half = (wmin + rng.random() * (wmax - wmin)) * w
        top = hmin + rng.random() * (hmax - hmin)
        skew = 0.7 + rng.random() * 0.6
        d = (x - c + w / 2) % w - w / 2  # wrapped distance
        side = np.where(d < 0, half * skew, half / skew)
        prof = np.clip(1 - np.abs(d) / side, 0, 1)
        prof = prof ** (1.1 + rng.random() * 0.5)
        h = np.maximum(h, top * prof)
    # jagged detail along the ridge (periodic)
    t = np.arange(w) / w
    j = np.zeros(w, np.float32)
    for f, a in [(37, 0.012), (91, 0.008), (173, 0.005), (311, 0.003)]:
        j += a * np.sin(2 * np.pi * (f * t + rng.random()))
    return np.clip(h + j * (h > 0.02), 0, 1)


def mountain_range(img: np.ndarray, rng, ridge_px: np.ndarray, base_y: int, rock: str, rock_dark: str, snow: str, snow_shadow: str, rim: str, snowline: float, haze: tuple, haze_k: float):
    """Paints one range into img (H x W x 4, float): faces toward the sunset (left) lit, the others in shade, snow
    caps that follow the slopes, gullies running down the fall line, and a haze toward the foot."""
    H, W = img.shape[:2]
    ys = np.arange(H, dtype=np.float32)[:, None]
    top = ridge_px[None, :]
    depth = np.clip((ys - top) / max(1.0, float(base_y) - float(ridge_px.min())), 0, 1)
    # pseudo-3D lighting: blur the range's silhouette into a soft height field; its slope across x tells which faces
    # turn toward the sunset (left, lit) and which turn away (shade), and the seams follow the shape, not the columns
    from generate_street_art import _wrap_blur
    mask = Image.fromarray(((ys >= top) * 255).astype(np.uint8))
    hf = np.asarray(_wrap_blur(mask, 26, True), np.float32) / 255
    hf2 = np.asarray(_wrap_blur(mask, 9, True), np.float32) / 255
    dx = np.roll(hf, -1, axis=1) - np.roll(hf, 1, axis=1)
    dx2 = np.roll(hf2, -1, axis=1) - np.roll(hf2, 1, axis=1)
    face = np.tanh(dx * 40 + dx2 * 18)  # +1 a face sloping down to the left (toward the light)
    face = -face
    # gullies along the fall line: noise sheared one way on lit faces and the other on shaded ones
    base_n = tile_noise(rng, H, W, 3.0, aniso=1.0)
    fine = tile_noise(rng, H, W, 14.0)
    rows = np.arange(H)
    sh_l = np.stack([np.roll(base_n[r], int(r * 0.9)) for r in rows])
    sh_r = np.stack([np.roll(base_n[r], -int(r * 0.9)) for r in rows])
    gully = np.where(face > 0, sh_l, sh_r)
    gully = (gully - 0.5) * 2
    light = np.clip(0.5 + face * 0.45 + gully * 0.22, 0, 1)
    cR, cD, cS, cSS, cRim = [np.array(C(c), np.float32) / 255 for c in (rock, rock_dark, snow, snow_shadow, rim)]
    rockc = cD[None, None, :] + (cR - cD)[None, None, :] * light[..., None]
    rockc *= (0.9 + fine[..., None] * 0.2)
    snow_amt = np.clip((snowline - depth + gully * 0.2 + (fine - 0.5) * 0.1) * 10, 0, 1)
    snowc = cSS[None, None, :] + (cS - cSS)[None, None, :] * np.clip(light * 1.25, 0, 1)[..., None]
    col = rockc * (1 - snow_amt[..., None]) + snowc * snow_amt[..., None]
    edge = np.clip(1 - (ys - top) / 5.0, 0, 1) * (ys >= top) * (face > 0.2)
    col = col * (1 - edge[..., None] * 0.55) + cRim[None, None, :] * edge[..., None] * 0.55
    hz = np.clip(depth * haze_k, 0, 1)[..., None]
    col = col * (1 - hz) + np.array(haze, np.float32)[None, None, :] * hz
    a = np.clip(ys - top + 1.0, 0, 1) * (ys <= base_y)
    img[..., :3] = img[..., :3] * (1 - a[..., None]) + col * a[..., None]
    img[..., 3] = np.maximum(img[..., 3], a)


def pine(cv: Canvas, x: float, y: float, h: float, rng, dark: str, snow: str, light_side: str | None = None, tiers: int | None = None):
    """A snowy pine silhouette standing at (x, y) (its foot), h tall: stacked tiers with snow on each shelf."""
    w = h * (0.34 + rng.random() * 0.08)
    tiers = tiers or max(3, int(h / 7) + 3)
    cv.rect(x - h * 0.03, y - h * 0.12, x + h * 0.03, y + 0.5, shade("#3b2a20", 0.8) + (255,))
    for i in range(tiers):
        t0 = i / tiers
        yb = y - h * 0.1 - (h * 0.88) * t0
        yt = yb - h * 0.88 / tiers * 1.7
        ww = w * (1 - t0 * 0.85)
        jag = [(x - ww, yb), (x - ww * 0.55, yb - h * 0.02), (x, yt), (x + ww * 0.55, yb - h * 0.02), (x + ww, yb)]
        cv.poly(jag, C(dark) + (255,))
        if light_side:
            cv.poly([(x - ww * 0.95, yb - 0.2), (x, yt + 0.5), (x - ww * 0.15, yb - h * 0.03)], C(light_side) + (255,))
        # snow on the shelf: a lumpy band along the tier's lower edge and on its top side
        sh = max(1.0, h * 0.035)
        cv.poly([(x - ww * 0.92, yb - sh * 0.2), (x - ww * 0.45, yb - sh * 1.3), (x - ww * 0.1, yb - (yb - yt) * 0.22), (x + ww * 0.25, yb - sh * 1.1), (x + ww * 0.8, yb - sh * 0.3), (x + ww * 0.8, yb + sh * 0.2), (x - ww * 0.92, yb + sh * 0.3)], C(snow) + (255,))
    cv.poly([(x - w * 0.12, y - h * 0.92), (x, y - h), (x + w * 0.12, y - h * 0.92)], C(snow) + (255,))


def cabin(cv: Canvas, x: float, y: float, s: float, rng, wall: str, roof: str):
    """A small log cabin with a snowy roof and warm windows (lit on the light layer)."""
    w, h = s * 1.6, s
    cv.rect(x - w / 2, y - h, x + w / 2, y, C(wall) + (255,))
    for k in range(1, 5):
        cv.line([(x - w / 2, y - h * k / 5), (x + w / 2, y - h * k / 5)], shade(wall, 0.7) + (255,), max(0.5, s * 0.04))
    cv.poly([(x - w / 2 - s * 0.25, y - h), (x, y - h - s * 0.75), (x + w / 2 + s * 0.25, y - h)], C(roof) + (255,))
    cv.poly([(x - w / 2 - s * 0.3, y - h + s * 0.05), (x, y - h - s * 0.82), (x + w / 2 + s * 0.3, y - h + s * 0.05), (x + w / 2 + s * 0.2, y - h - s * 0.08), (x, y - h - s * 0.66), (x - w / 2 - s * 0.2, y - h - s * 0.08)], (246, 250, 255, 255))
    for wx in (-0.25, 0.25):
        c = WARM[int(rng.integers(len(WARM)))]
        cv.rect(x + wx * w - s * 0.16, y - h * 0.68, x + wx * w + s * 0.16, y - h * 0.3, C(c) + (255,))
        cv.rect(x + wx * w - s * 0.16, y - h * 0.68, x + wx * w + s * 0.16, y - h * 0.3, C(c), light=True)
        cv.glow(x + wx * w, y - h * 0.5, s * 0.6, c, 0.4)
    cv.rect(x + w * 0.3, y - h - s * 0.6, x + w * 0.42, y - h - s * 0.1, shade(wall, 0.6) + (255,))
    # a string of lights under the eaves
    n = max(4, int(w / 1.4))
    for i in range(n + 1):
        bx = x - w / 2 + w * i / n
        by = y - h + s * 0.08 + math.sin(i / n * math.pi) * s * 0.06
        c = BULB[i % len(BULB)]
        cv.ellipse(bx - 0.6, by - 0.6, bx + 0.6, by + 0.6, mix(c, "#ffffff", 0.4) + (255,))
        cv.ellipse(bx - 0.9, by - 0.9, bx + 0.9, by + 0.9, C(c), light=True)


def light_finish(cv: Canvas, blur: float, gain: float) -> tuple[np.ndarray, np.ndarray]:
    """Downsampled paint (RGBA) and the blurred light layer alone (RGB), for the night layer."""
    paint = cv.finish(blur, gain * 0.25, bloom_alpha=0.0)
    from generate_street_art import _wrap_blur
    light = cv.light.resize((cv.w, cv.h), Image.BILINEAR)
    tight = np.asarray(_wrap_blur(light, blur * 1.2, cv.wrap), np.float32) / 255
    wide = np.asarray(_wrap_blur(light, blur * 4.0, cv.wrap), np.float32) / 255
    return paint, np.clip((tight * 0.8 + wide * 0.9) * gain, 0, 1)


# ======================================================================================== matte layers
def north_pole(seed: int = 3301) -> tuple[np.ndarray, np.ndarray]:
    """The ranges round the North Pole at dusk (4096 x 1024, seamless). Sky left transparent: the game's sky shows."""
    W, H = 4096, 1024
    rng = np.random.default_rng(seed)
    img = np.zeros((H, W, 4), np.float32)
    # far range: pale violet-blue, high, pink-lit snow
    far = peaks(rng, W, 26, 0.035, 0.08, 0.35, 0.95)
    mountain_range(img, rng, 640 - far * 470, H, "#8487bf", "#3f4479", "#fdeef3", "#9ea8d8", "#ffd3dc", 0.3, (0.55, 0.6, 0.82), 0.9)
    # middle range: bluer, closer
    mid = peaks(rng, W, 34, 0.025, 0.06, 0.25, 0.75)
    mountain_range(img, rng, 760 - mid * 360, H, "#6676ad", "#2e3866", "#f6f8ff", "#8b9bcf", "#ffe2e6", 0.26, (0.48, 0.55, 0.78), 0.75)
    # near ridge: dark blue-green, lower, mostly forested (snowline low)
    near = peaks(rng, W, 48, 0.02, 0.05, 0.15, 0.45)
    mountain_range(img, rng, 880 - near * 230, 1024, "#4c6787", "#1f3150", "#eef4fb", "#8ea3c4", "#fbe7e2", 0.14, (0.42, 0.5, 0.72), 0.25)
    base = Image.fromarray((np.clip(img, 0, 1) * 255).astype(np.uint8), "RGBA")
    cv = Canvas(W, H, ss=1)
    cv.img = base.copy()
    cv.d = ImageDraw.Draw(cv.img)
    # forested foothills: rows of small pines following the near ridge, denser lower down
    ridge = 880 - near * 230
    for row in range(8):
        for _ in range(900 + row * 300):
            x = rng.random() * W
            y0 = ridge[int(x) % W] + 8 + row * 26 + rng.random() * 20
            if y0 > H + 20:
                continue
            h = 10 + row * 5 + rng.random() * 9
            dark = mix("#1f3a3e", "#2b4a52", rng.random())
            pine(cv, x, y0, h, rng, mix(dark, "#41597a", 0.35 - row * 0.06) if row < 2 else dark, mix("#e6eef8", "#c5d3e8", rng.random() * 0.6), tiers=3 + row // 2)
    # cabins and a little village on the foothills
    for _ in range(26):
        x = rng.random() * W
        y = ridge[int(x) % W] + 40 + rng.random() * 90
        if y < H - 30:
            cabin(cv, x, y, 7 + rng.random() * 5, rng, mix("#6b4a34", "#8a5d3d", rng.random()), "#5a3b2c")
    for vx in (W * 0.18, W * 0.61):
        for i in range(9):
            x = vx + (i - 4) * 26 + rng.random() * 8
            y = ridge[int(x) % W] + 70 + abs(i - 4) * 6 + rng.random() * 8
            cabin(cv, x, y, 9 + rng.random() * 4, rng, mix("#8a5a3c", "#b0703f", rng.random()), mix("#b03a3a", "#5a3b2c", rng.random()))
        # the village tree, lit
        tx, ty = vx + 4, ridge[int(vx) % W] + 64
        pine(cv, tx, ty, 46, rng, "#1d4a35", "#f2f6fb", tiers=6)
        for k in range(40):
            t = k / 40
            bx = tx + math.sin(t * 25) * (1 - t) * 13
            by = ty - 6 - t * 38
            c = BULB[k % len(BULB)]
            cv.ellipse(bx - 0.8, by - 0.8, bx + 0.8, by + 0.8, mix(c, "#ffffff", 0.4) + (255,))
            cv.glow(bx, by, 2.0, c, 0.6)
        cv.poly([(tx + math.cos(-math.pi / 2 + i * math.pi / 5) * (5 if i % 2 == 0 else 2.2), ty - 46 + math.sin(-math.pi / 2 + i * math.pi / 5) * (5 if i % 2 == 0 else 2.2)) for i in range(10)], (255, 214, 90, 255))
        cv.glow(tx, ty - 46, 9, "#ffd65a", 0.8)
    paint, lights = light_finish(cv, 2.0, 1.6)
    return paint, lights


def forest_band(seed: int = 3402) -> tuple[np.ndarray, np.ndarray]:
    """The forest just outside the course (4096 x 512, seamless): snowy pines and firs on a snowbank, a few cabins."""
    W, H = 4096, 512
    rng = np.random.default_rng(seed)
    cv = Canvas(W, H, ss=1)
    # snowbank the trees stand on
    t = np.arange(W) / W
    bank = 430 + 14 * np.sin(2 * np.pi * (3 * t + 0.2)) + 8 * np.sin(2 * np.pi * (11 * t + 0.6))
    for x in range(0, W, 4):
        cv.rect(x, bank[x], x + 4, H, (232, 240, 250, 255))
    # back row (bluish), then two rows of bigger, darker trees
    for row, (n, hmin, hmax, dark, light) in enumerate([(260, 120, 210, "#2d4b60", "#3e6079"), (200, 170, 300, "#1e3d40", "#2f5658"), (130, 230, 380, "#173330", "#26504a")]):
        for _ in range(n):
            x = rng.random() * W
            y = bank[int(x) % W] + 8 + row * 10 + rng.random() * 10
            h = hmin + rng.random() * (hmax - hmin)
            pine(cv, x, y, h, rng, mix(dark, "#1a2f36", rng.random() * 0.4), mix("#eef4fb", "#cfdcec", rng.random() * 0.5), light_side=light, tiers=int(5 + h / 50))
        if row == 1:
            for _ in range(7):
                x = rng.random() * W
                cabin(cv, x, bank[int(x) % W] + 22, 26 + rng.random() * 8, rng, mix("#6b4a34", "#8a5d3d", rng.random()), "#4f3427")
    # snow on the ground in front of the trunks
    for x in range(0, W, 3):
        y = bank[x] + 18 + 6 * math.sin(x * 0.05)
        cv.rect(x, y, x + 3, H, (238, 244, 252, 255))
    paint, lights = light_finish(cv, 2.5, 1.4)
    return paint, lights


# ======================================================================================== sprites
def tree_sprites(seed: int = 3503) -> tuple[np.ndarray, dict]:
    """Four tree sprites, 256 x 512 each, side by side (1024 x 512): feet on the bottom edge, centred."""
    rng = np.random.default_rng(seed)
    W, H, S = 1024, 512, 2
    img = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    def P(pts):
        return [(x * S, y * S) for x, y in pts]

    def fir(cx, h, w, dark, mid, light, snow, tiers, slim=False, heavy=False):
        y = H - 2
        d.rectangle(P([(cx - 7, y - 40), (cx + 7, y)]), fill=C("#4a3324"))
        d.rectangle(P([(cx - 7, y - 40), (cx - 2, y)]), fill=C("#5d412e"))
        for i in range(tiers):
            t0 = i / tiers
            yb = y - 28 - (h - 40) * t0
            yt = yb - (h - 40) / tiers * (1.9 if not slim else 2.1)
            ww = w * (1 - t0 * 0.86) * (0.75 if slim else 1)
            # branches: a jagged skirt with droopy tips
            pts = [(cx - ww, yb)]
            n = 9
            for k in range(1, n):
                fx = -ww + 2 * ww * k / n
                pts.append((cx + fx, yb - (6 if k % 2 else -4) - abs(fx) * 0.05))
            pts += [(cx + ww, yb), (cx + ww * 0.3, yt + (yb - yt) * 0.35), (cx, yt), (cx - ww * 0.3, yt + (yb - yt) * 0.35)]
            d.polygon(P(pts), fill=C(dark))
            # light from the upper left, shadow lower right
            d.polygon(P([(cx - ww * 0.95, yb - 2), (cx - ww * 0.25, yt + (yb - yt) * 0.3), (cx, yt + 2), (cx - ww * 0.1, yb - 8)]), fill=C(mid))
            d.polygon(P([(cx - ww * 0.75, yb - 6), (cx - ww * 0.3, yt + (yb - yt) * 0.45), (cx - ww * 0.18, yb - 12)]), fill=C(light))
            # needle texture strokes
            for _ in range(int(ww * 1.2)):
                sx = cx + (rng.random() * 2 - 1) * ww * 0.9
                sy = yb - rng.random() * (yb - yt) * (1 - abs(sx - cx) / max(1, ww))
                c = mix(dark, light, rng.random() * 0.8)
                d.line(P([(sx, sy), (sx + (sx - cx) * 0.08, sy + 5)]), fill=c, width=S)
            # snow lying on the tier: lumpy cap along the upper face
            sn = 9 if heavy else 6
            cap = [(cx - ww * 0.9, yb - 3)]
            for k in range(1, 8):
                fx = -ww * 0.9 + 1.8 * ww * k / 8
                cap.append((cx + fx, yb - sn - (yb - yt) * 0.2 * (1 - abs(fx) / ww) - rng.random() * 4))
            cap += [(cx + ww * 0.9, yb - 2), (cx + ww * 0.6, yb + 1), (cx - ww * 0.6, yb + 2)]
            d.polygon(P(cap), fill=C(snow))
            d.polygon(P([(c[0], c[1] + 3) for c in cap[1:8]] + [(cx + ww * 0.5, yb), (cx - ww * 0.5, yb)]), fill=mix(snow, "#9fb4d2", 0.35))
            # icicle-ish drips of snow off the branch tips
            for k in range(int(ww / 10)):
                fx = cx + (rng.random() * 2 - 1) * ww * 0.85
                d.ellipse(P([(fx - 3, yb - 3), (fx + 3, yb + 3)]), fill=C(snow))
        # snowy top
        d.polygon(P([(cx - 10, y - h + 30), (cx, y - h), (cx + 10, y - h + 30)]), fill=C(snow))

    def bauble_tree(cx):
        fir(cx, 470, 112, "#14442b", "#1d5c39", "#2f7a4b", "#f4f8fc", 7)
        y = H - 2
        # gold garland and baubles (the real bulbs are added in the game as lights)
        for k in range(160):
            t = k / 160
            hh = 470 - 60
            yy = y - 50 - hh * t
            ww = 100 * (1 - t * 0.85)
            xx = cx + math.sin(t * 34) * ww * 0.85
            d.ellipse(P([(xx - 2.2, yy - 2.2), (xx + 2.2, yy + 2.2)]), fill=(236, 194, 72))
        for k in range(28):
            t = rng.random() * 0.85
            yy = y - 60 - (470 - 70) * t
            ww = 100 * (1 - t * 0.85)
            xx = cx + (rng.random() * 2 - 1) * ww * 0.8
            c = ["#d62f3b", "#e8b33a", "#3d7fd6", "#c9c9d6", "#d6409b"][k % 5]
            d.ellipse(P([(xx - 6, yy - 6), (xx + 6, yy + 6)]), fill=C(c))
            d.ellipse(P([(xx - 4, yy - 4), (xx - 1, yy - 1)]), fill=(255, 255, 255))
        # star
        pts = []
        for i in range(10):
            a = -math.pi / 2 + i * math.pi / 5
            r = 18 if i % 2 == 0 else 8
            pts.append((cx + math.cos(a) * r, y - 470 - 4 + math.sin(a) * r))
        d.polygon(P(pts), fill=(255, 216, 92))

    fir(128, 480, 108, "#1b3f33", "#255443", "#3a6f57", "#f3f7fc", 7)               # snowy pine
    fir(384, 500, 74, "#173b37", "#21504a", "#336b62", "#eef4fb", 9, slim=True)    # slim spruce
    fir(640, 430, 124, "#1e4a34", "#2a5f44", "#40795a", "#f6f9fd", 6, heavy=True)   # heavy fir, lots of snow
    bauble_tree(896)
    out = img.resize((W, H), Image.LANCZOS)
    a = np.asarray(out, np.float32) / 255
    cells = {"pine": [0, 0, 0.25, 1], "spruce": [0.25, 0, 0.5, 1], "fir": [0.5, 0, 0.75, 1], "decorated": [0.75, 0, 1, 1]}
    return a, cells


# ======================================================================================== tiling textures
def _rgbf(c: str) -> np.ndarray:
    return np.array(rgb(c), np.float32) / 255


def _out(rgbarr: np.ndarray) -> np.ndarray:
    o = np.ones(rgbarr.shape[:2] + (4,), np.float32)
    o[..., :3] = np.clip(rgbarr, 0, 1)
    return o


def _wrapdraw(size: int, fn) -> np.ndarray:
    """Draws with PIL on a 3x3 tiled canvas so strokes wrap seamlessly; returns the centre tile as a float mask."""
    im = Image.new("L", (size * 3, size * 3), 0)
    d = ImageDraw.Draw(im)
    fn(d, size)
    big = np.asarray(im, np.float32) / 255
    m = np.zeros((size, size), np.float32)
    for oy in range(3):
        for ox in range(3):
            m = np.maximum(m, big[oy * size:(oy + 1) * size, ox * size:(ox + 1) * size])
    return m


def _crack(d, s, rng, n: int, step: float, width: int):
    """A wandering crack: n short steps from a random start (drawn on the 3x3 tiled canvas)."""
    x, y = s + rng.random() * s, s + rng.random() * s
    a = rng.random() * math.tau
    pts = [(x, y)]
    for _ in range(n):
        a += (rng.random() - 0.5) * 1.4
        x += math.cos(a) * step * (0.5 + rng.random())
        y += math.sin(a) * step * (0.5 + rng.random())
        pts.append((x, y))
        if rng.random() < 0.18:  # a short branch
            b = a + (rng.random() - 0.5) * 2.4
            d.line([(x, y), (x + math.cos(b) * step * 1.5, y + math.sin(b) * step * 1.5)], fill=255, width=max(1, width - 1))
    d.line(pts, fill=255, width=width)


def asphalt(seed: int = 3601, S: int = 512) -> np.ndarray:
    """Candyland road (decision 063 revision, owner: "glossy ... candyland feel and not a realistic feel"): smooth
    blueberry-licorice surface with a fine sugar sparkle, white edge lines and a candy-red dashed centre line.
    One tile = the road's width across, 9 m along."""
    rng = np.random.default_rng(seed)
    n1, n3 = tile_noise(rng, S, S, 2.0), tile_noise(rng, S, S, 60.0)
    base = _rgbf("#4b5a86")
    col = base[None, None, :] * (0.96 + (n1[..., None] - 0.5) * 0.06 + (n3[..., None] - 0.5) * 0.06)
    sp = rng.random((S, S))
    col += ((sp > 0.992) * 0.22)[..., None]  # sugar sparkle
    u = np.arange(S)[None, :] / S
    vv = np.arange(S)[:, None] / S
    edge = (np.abs(u - 0.07) < 0.012) | (np.abs(u - 0.93) < 0.012)
    col = np.where(edge[..., None], np.array([0.97, 0.97, 1.0]), col)
    dash = (np.abs(u - 0.5) < 0.014) & ((vv * 3) % 1 < 0.55)
    col = np.where(dash[..., None], _rgbf("#ff4d6d"), col)
    return _out(col)


def cobble(seed: int = 3602, S: int = 512) -> np.ndarray:
    """Gingerbread cobbles: caramel and toffee bricks with white icing joints, clean and bright."""
    rng = np.random.default_rng(seed)
    n2 = tile_noise(rng, S, S, 6.0)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    N = 8
    cell = S / N
    row = np.floor(yy / cell)
    xo = xx + (row % 2) * cell * 0.5
    fx, fy = (xo % cell) / cell, (yy % cell) / cell
    idx = (np.floor(xo / cell) % N) + row * 13
    tint = np.sin(idx * 12.9898) * 43758.5453
    tint = tint - np.floor(tint)
    edge = np.minimum(np.minimum(fx, 1 - fx), np.minimum(fy, 1 - fy))
    stone = np.clip(edge * 14, 0, 1) ** 0.7
    pal = np.array([_rgbf("#c9874a"), _rgbf("#b8713a"), _rgbf("#d99a5a"), _rgbf("#a8622f")])
    base = pal[(tint * 4).astype(int) % 4] * (0.95 + n2[..., None] * 0.1)
    dome = np.clip(1.08 - ((fx - 0.4) ** 2 + (fy - 0.35) ** 2) * 1.4, 0.8, 1.1)
    col = base * dome[..., None] * stone[..., None] + np.array([0.98, 0.96, 0.93])[None, None, :] * (1 - stone[..., None])
    return _out(col)


def planks(seed: int = 3603, S: int = 512) -> np.ndarray:
    """Peppermint deck: clean glossy red and white candy stripes across the deck, a thin sugar groove between."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    N = 8
    ph = S / N
    k = np.floor(yy / ph)
    fy = (yy % ph) / ph
    n = tile_noise(rng, S, S, 4.0)
    red = (k % 2 == 0)
    paint = np.where(red[..., None], _rgbf("#e8364a")[None, None, :], _rgbf("#fff6f2")[None, None, :])
    col = paint * (0.97 + n[..., None] * 0.05)
    shine = np.exp(-((fy - 0.3) / 0.12) ** 2) * 0.08  # a soft highlight along each stripe
    col = col + shine[..., None]
    gap = np.clip(1 - np.minimum(fy, 1 - fy) * 40, 0, 1)
    col = col * (1 - gap[..., None] * 0.25)
    return _out(col)


def snow_road(seed: int = 3604, S: int = 512) -> np.ndarray:
    """Packed snow road with ruts and tyre tread marks."""
    rng = np.random.default_rng(seed)
    n1, n2, n3 = tile_noise(rng, S, S, 2.0), tile_noise(rng, S, S, 10.0), tile_noise(rng, S, S, 40.0)
    u = np.arange(S)[None, :] / S
    v = 0.86 + (n1 - 0.5) * 0.08 + (n2 - 0.5) * 0.06 + (n3 - 0.5) * 0.05
    col = np.stack([v * 0.95, v * 0.97, v * 1.02], -1)
    for c in (0.18, 0.38, 0.62, 0.82):
        rut = np.exp(-((u - c) / 0.03) ** 2)
        tread = (np.sin(np.arange(S)[:, None] / S * np.pi * 2 * 48) > 0.3) * rut * 0.5
        col *= (1 - rut * 0.13 - tread * 0.06)[..., None]
        col[..., 2:3] += (rut * 0.02)[..., None]
    return _out(col)


def fresh_snow(seed: int = 3605, S: int = 512) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n1, n2, n3 = tile_noise(rng, S, S, 1.0), tile_noise(rng, S, S, 6.0), tile_noise(rng, S, S, 24.0)
    v = 0.9 + (n1 - 0.5) * 0.1 + (n2 - 0.5) * 0.06 + (n3 - 0.5) * 0.03
    # wind ripples (drifts)
    yy = np.arange(S)[:, None] / S
    rip = np.sin((yy * 22 + n1 * 3) * np.pi * 2) * 0.02
    col = np.stack([v * 0.96 + rip, v * 0.98 + rip, v * 1.03 + rip], -1)
    sp = rng.random((S, S)) > 0.997
    col[sp] = 1.0
    return _out(col)


def ice(seed: int = 3606, S: int = 512) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n1, n2 = tile_noise(rng, S, S, 2.0), tile_noise(rng, S, S, 12.0)
    base = _rgbf("#8fc9e6")[None, None, :] * (0.85 + n1[..., None] * 0.25) + (n2[..., None] - 0.5) * 0.08
    cracks = _wrapdraw(S, lambda d, s: [_crack(d, s, rng, 18, 12, 1 + int(rng.random() * 2)) for _ in range(12)])
    soft = np.asarray(Image.fromarray((cracks * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(3)), np.float32) / 255
    col = base * (1 + soft[..., None] * 0.3) + cracks[..., None] * 0.35
    # trapped bubbles
    bub = _wrapdraw(S, lambda d, s: [d.ellipse([s + x - r, s + y - r, s + x + r, s + y + r], outline=255) for x, y, r in [(rng.random() * s, rng.random() * s, 1 + rng.random() * 3) for _ in range(160)]])
    col += bub[..., None] * 0.25
    return _out(col)


def metal(seed: int = 3607, S: int = 512) -> np.ndarray:
    """Diamond-plate floor, warm workshop grime, a painted yellow lane stripe at both edges."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    n1 = tile_noise(rng, S, S, 4.0)
    c = 32
    a = ((xx + yy) % c) / c
    b = ((xx - yy) % c) / c
    dia = (np.abs(a - 0.5) < 0.08) & (np.abs(b - 0.5) < 0.3) | (np.abs(b - 0.5) < 0.08) & (np.abs(a - 0.5) < 0.3)
    v = 0.48 + n1 * 0.12 + dia * 0.12
    col = np.stack([v * 1.02, v * 0.98, v * 0.95], -1)
    u = xx / S
    stripe = (np.abs(u - 0.05) < 0.025) | (np.abs(u - 0.95) < 0.025)
    hazard = ((xx + yy) // 24 % 2 == 0)
    col = np.where(stripe[..., None], np.where(hazard[..., None], _rgbf("#f2c12e"), _rgbf("#2b2b2b")), col)
    grime = np.clip((tile_noise(rng, S, S, 10.0) - 0.55) * 2, 0, 1) * 0.25
    col *= (1 - grime[..., None])
    return _out(col)


def rock(seed: int = 3608, S: int = 512) -> np.ndarray:
    """Cliff rock: broken facets (tileable Voronoi), each lit by its own slope from the upper left, dark cracks
    between them, warm grey and blue-grey stone, snow resting on the up-facing facets (v = up the cliff)."""
    rng = np.random.default_rng(seed)
    N = 70
    pts = rng.random((N, 2))
    # stretch the cells sideways a little so the cliff reads as stacked slabs
    yy, xx = np.mgrid[0:S, 0:S] / S
    d1 = np.full((S, S), 9.0); d2 = np.full((S, S), 9.0); idx = np.zeros((S, S), np.int32)
    for i, (px, py) in enumerate(pts):
        for ox in (-1, 0, 1):
            for oy in (-1, 0, 1):
                d = np.sqrt(((xx - px - ox) * 0.75) ** 2 + (yy - py - oy) ** 2)
                closer = d < d1
                d2 = np.where(closer, d1, np.minimum(d2, d))
                idx = np.where(closer, i, idx)
                d1 = np.where(closer, d, d1)
    # per facet: a random slope (normal) and a stone colour
    nx = rng.uniform(-0.8, 0.8, N); ny = rng.uniform(-0.6, 0.9, N)
    tones = np.array([_rgbf(c) for c in ("#857f77", "#7d7f86", "#807b74", "#7a8089")])
    base = tones[rng.integers(0, len(tones), N)] * rng.uniform(0.93, 1.05, (N, 1))
    # inside a facet the slope bends toward its edge (a chiselled look)
    gx = np.gradient(d1, axis=1) * S; gy = np.gradient(d1, axis=0) * S
    lx, ly = -0.6, -0.75  # light from the upper left (image y grows downward)
    lit = 0.66 + 0.34 * (nx[idx] * lx + (-ny[idx]) * ly) + 0.06 * (gx * lx + gy * ly)
    n1 = tile_noise(rng, S, S, 6.0); n2 = tile_noise(rng, S, S, 1.5); n3 = tile_noise(rng, S, S, 0.6)
    big = tile_noise(rng, S, S, 40.0)
    col = base[idx] * np.clip(lit, 0.3, 1.25)[..., None] * (0.9 + 0.2 * n1[..., None]) * (0.95 + 0.1 * n2[..., None]) * (0.75 + 0.45 * big[..., None])
    # cracks: where two facets meet, thin and broken (not every edge is a crack)
    edge = np.clip((d2 - d1) * S / 1.6, 0, 1)
    crack = 1 - (1 - edge) * np.clip((n3 - 0.25) * 2.5, 0.25, 1)
    col = col * (0.5 + 0.5 * crack[..., None])
    # snow on the facets that face up, soft edged, in drifts (large-scale noise)
    up = np.clip((ny[idx] - 0.45) * 2.5, 0, 1) * np.clip((big - 0.45) * 4, 0, 1) * np.clip((n1 - 0.25) * 3, 0, 1) * edge
    col = col * (1 - up[..., None] * 0.85) + np.array([0.9, 0.93, 0.98]) * up[..., None] * 0.85
    return _out(col)


def surface_textures(manifest: dict) -> None:
    """decision 074: the road, ground and power-up textures come from candy_textures.py (1024 px, clean candy, each
    with a normal map; a shared glaze roughness map; the Frost Trail patch). The older 512 px functions above
    (asphalt(), cobble() ...) are kept for reference only."""
    import candy_textures as CT  # noqa: PLC0415 (same folder)
    for name, fn in [("T03_Asphalt", CT.asphalt), ("T03_Cobble", CT.cobble), ("T03_Planks", CT.planks), ("T03_SnowRoad", CT.snow_road),
                     ("T03_Snow", CT.fresh_snow), ("T03_Ice", CT.ice), ("T03_Metal", CT.metal)]:
        col, nrm = fn()
        manifest["textures"][name] = save(name, col, 86, alpha=False)
        manifest["textures"][name + "_N"] = save(name + "_N", nrm, 86, alpha=False)
    manifest["textures"]["T03_Glaze"] = save("T03_Glaze", CT.glaze(), 86, alpha=False)
    manifest["textures"]["T03_Frost"] = save("T03_Frost", CT.frost(), 88)


def textures_only() -> None:
    """Re-paint only the surface textures and update their manifest entries (python generate_rush_art.py textures)."""
    path = RUN / "STAGE_03_ART.json"
    manifest = json.loads(path.read_text())
    manifest["textures"] = {}
    surface_textures(manifest)
    path.write_text(json.dumps(manifest, indent=2) + "\n")


def main() -> None:
    manifest = {
        "stage": "STAGE_03_CHRISTMAS_RUSH",
        "generator": "tools/stage03/generate_rush_art.py",
        "decision": "063 (owner, 15 Dec 2026): painted backgrounds outside the track, detailed track textures, tree images",
        "licensing": "Original procedural artwork generated by the project's own script with fixed seeds. No photographs, third-party or AI-generated images.",
        "layers": [], "textures": {}, "sprites": {},
    }
    paint, light = north_pole()
    info = save("MP04_NorthPole", paint, 82)
    linfo = save("MP04_NorthPole_Lights", np.concatenate([light, np.ones(light.shape[:2] + (1,), np.float32)], -1), 70, alpha=False)
    manifest["layers"].append({"id": "MP04_NorthPole", "lights": "MP04_NorthPole_Lights", "repeat": 1, "role": "the ranges, foothill forests and villages round the course", **info, "lights_bytes": linfo["runtime_bytes"]})
    # decision 066: the candyland midground (village, lake, lollipop forest, city, river, pine woods) replaces the
    # old forest band (forest_band() is kept for reference)
    paint, light = candyland_band()
    info = save("MP05_Candyland", paint, 80)
    linfo = save("MP05_Candyland_Lights", np.concatenate([light, np.ones(light.shape[:2] + (1,), np.float32)], -1), 70, alpha=False)
    manifest["layers"].append({"id": "MP05_Candyland", "lights": "MP05_Candyland_Lights", "repeat": 3, "role": "the candyland midground just outside the course: gingerbread village, frozen lake, lollipop forest, Sugarplum City, candy river, pine woods", **info, "lights_bytes": linfo["runtime_bytes"]})
    trees, cells = tree_sprites()
    manifest["sprites"]["T03_Trees"] = {"cells": cells, **save("T03_Trees", trees, 86)}
    surface_textures(manifest)
    (RUN / "STAGE_03_ART.json").write_text(json.dumps(manifest, indent=2) + "\n")
    total = sum(p.stat().st_size for p in RUN.glob("*.webp"))
    print(f"wrote {len(list(RUN.glob('*.webp')))} textures, {total / 1024:.0f} KB")


if __name__ == "__main__":
    import sys
    textures_only() if sys.argv[1:] == ["textures"] else main()
