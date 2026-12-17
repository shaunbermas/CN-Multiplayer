"""CN TRIAL Stage 02 · AGAWAN BASE jeepney livery (decision 079, owner 17 Dec 2026: "make the textures more detailed,
like the jeepney ... some of it are still low quality and stretched").

One 2048 x 1024 texture for the parked jeepneys, painted by code with a fixed seed (numpy + Pillow; no photographs,
third-party or AI-generated images):

  top half      the body side, 4.9 m long x 1.6 m tall (about 420 px per metre): brushed stainless panels with rivet
                lines, a painted lower body with pinstripes and sweeping colour stripes, an airbrushed sunset mural
                with a painted name, a row of open passenger windows with a chrome frame and curtains, a route board
                along the top, wheel arches with mud, rust and road dust
  bottom left   the front: chrome grille, round headlights, bumper and plate, windscreen with a sun-visor greeting
  bottom right  the back: the open doorway with the benches inside, the chrome step, tail lights and stickers

The game maps the cells in STAGE_02_ART.json's "jeepney" entry. Usage: python tools/stage02/generate_jeepney_art.py
"""
from __future__ import annotations

import importlib.util
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("street_art", HERE / "generate_street_art.py")
street = importlib.util.module_from_spec(spec)
spec.loader.exec_module(street)  # type: ignore[union-attr]
tile_noise, SRC, RUN, ROOT = street.tile_noise, street.SRC, street.RUN, street.ROOT

W, H = 2048, 1024
SIDE_H = 512
rng = np.random.default_rng(7979)


def font(px: int, serif: bool = False, italic: bool = False) -> ImageFont.ImageFont:
    names = (["/usr/share/fonts/truetype/liberation/LiberationSerif-BoldItalic.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf"] if serif and italic else
             ["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"])
    for n in names:
        try:
            return ImageFont.truetype(n, px)
        except OSError:
            continue
    return ImageFont.load_default()


def brushed(w: int, h: int, base=(196, 198, 202), amp=26.0) -> Image.Image:
    """Brushed stainless: horizontal streaks plus soft dents and reflections."""
    streak = rng.normal(0, 1, (h, 1)) * 0.5 + rng.normal(0, 1, (h, w)) * 0.12
    streak = np.asarray(Image.fromarray(((streak - streak.min()) / (np.ptp(streak) + 1e-6) * 255).astype(np.uint8)).filter(ImageFilter.BoxBlur(0)).resize((w, h)), np.float32) / 255
    soft = np.asarray(Image.fromarray((tile_noise(rng, h, w, 40.0) * 255).astype(np.uint8)), np.float32) / 255
    v = (streak - 0.5) * amp + (soft - 0.5) * amp * 1.6
    # a broad sky reflection band
    yy = np.linspace(0, 1, h)[:, None]
    v += (np.exp(-((yy - 0.35) / 0.12) ** 2) * 28 - 10)
    arr = np.clip(np.array(base, np.float32)[None, None, :] + v[..., None], 0, 255).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def rivets(d: ImageDraw.ImageDraw, x0: float, x1: float, y: float, step: float = 22) -> None:
    x = x0
    while x < x1:
        d.ellipse([x - 3, y - 3, x + 3, y + 3], fill=(236, 238, 240))
        d.ellipse([x - 1, y + 1, x + 3, y + 3], fill=(120, 122, 126))
        x += step


def side() -> Image.Image:
    S = brushed(W, SIDE_H)
    d = ImageDraw.Draw(S)
    # route board along the top (y 0..60)
    d.rectangle([0, 0, W, 58], fill=(24, 26, 34))
    d.rectangle([0, 56, W, 62], fill=(210, 212, 216))
    f = font(40)
    d.text((W * 0.5, 30), "QUIAPO  •  CUBAO  •  DIVISORIA  •  LAWTON", fill=(250, 236, 120), font=f, anchor="mm")
    # window row (y 70..230): chrome pillars, open windows (dark interior with a bench back), curtains
    win_top, win_bot = 74, 228
    d.rectangle([40, win_top - 6, W - 260, win_bot + 6], fill=(214, 216, 220))
    n = 9
    span = (W - 300 - 60) / n
    for i in range(n):
        x0 = 60 + i * span + 6
        x1 = x0 + span - 18
        d.rectangle([x0, win_top, x1, win_bot], fill=(22, 22, 26))
        d.rectangle([x0, win_bot - 46, x1, win_bot - 30], fill=(70, 46, 36))  # the bench back seen inside
        c = [(180, 40, 50), (40, 90, 160), (230, 180, 60), (60, 130, 80)][i % 4]
        for k in range(10):  # gathered curtain
            cx = x0 + (x1 - x0) * k / 10
            d.rectangle([cx, win_top, cx + (x1 - x0) / 10 - 2, win_top + 26 + (k % 2) * 4], fill=tuple(int(v * (0.85 + 0.15 * (k % 2))) for v in c))
        d.rectangle([x0 - 3, win_top - 3, x1 + 3, win_bot + 3], outline=(240, 242, 245), width=3)
    # driver window (front end, right side of the panel)
    d.rectangle([W - 240, win_top, W - 70, win_bot], fill=(30, 34, 40))
    d.polygon([(W - 240, win_top), (W - 140, win_top), (W - 240, win_top + 60)], fill=(70, 80, 92))
    # painted lower body (y 244..470): body colour with stripes, a mural and a name
    body_top, body_bot = 246, 470
    body = Image.new("RGB", (W, body_bot - body_top), (162, 32, 38))
    bn = tile_noise(rng, body_bot - body_top, W, 30.0)
    ba = np.asarray(body, np.float32) * (0.9 + 0.2 * bn[..., None])
    body = Image.fromarray(np.clip(ba, 0, 255).astype(np.uint8))
    S.paste(body, (0, body_top))
    d = ImageDraw.Draw(S)
    # sweeping colour stripes (yellow, blue, white) along the body
    for off, col, wdt in ((0, (246, 196, 40), 18), (26, (36, 84, 168), 14), (46, (245, 245, 240), 6)):
        pts = [(x, body_top + 40 + off + 26 * math.sin(x / 260.0)) for x in range(0, W + 20, 20)]
        d.line(pts, fill=col, width=wdt)
    # mural panel (sunset over the sea and mountains), chrome framed
    mx0, mx1, my0, my1 = 700, 1420, body_top + 74, body_bot - 22
    mw, mh = mx1 - mx0, my1 - my0
    yy = np.linspace(0, 1, mh)[:, None, None]
    sky = (1 - yy) * np.array([250, 170, 70]) + yy * np.array([210, 80, 110])
    mural = np.repeat(sky, mw, axis=1).astype(np.float32)
    mimg = Image.fromarray(mural.clip(0, 255).astype(np.uint8))
    md = ImageDraw.Draw(mimg)
    md.ellipse([mw * 0.55, mh * 0.18, mw * 0.55 + 70, mh * 0.18 + 70], fill=(255, 236, 150))
    for k, col in enumerate([(70, 40, 90), (40, 30, 70)]):
        pts = [(0, mh * (0.62 + k * 0.08))] + [(x, mh * (0.62 + k * 0.08) - 40 * abs(math.sin(x / (90 + k * 40) + k))) for x in range(0, mw + 10, 10)] + [(mw, mh), (0, mh)]
        md.polygon(pts, fill=col)
    md.rectangle([0, mh * 0.82, mw, mh], fill=(30, 70, 120))
    for x in range(0, mw, 14):
        md.line([(x, mh * 0.86), (x + 8, mh * 0.86)], fill=(250, 200, 120), width=2)
    mimg = mimg.filter(ImageFilter.GaussianBlur(1.2))
    S.paste(mimg, (mx0, my0))
    d.rectangle([mx0 - 5, my0 - 5, mx1 + 5, my1 + 5], outline=(232, 234, 238), width=6)
    fn = font(64, serif=True, italic=True)
    for dx, dy, col in ((4, 4, (20, 20, 30)), (0, 0, (255, 246, 210))):
        d.text(((mx0 + mx1) / 2 + dx, my0 + 54 + dy), "Maligaya", fill=col, font=fn, anchor="mm")
    # pinstripe scrolls either side of the mural
    for cx in (110, 1600):
        for r in (30, 45, 60):
            d.arc([cx - r, body_top + 110 - r / 2, cx + r, body_top + 110 + r / 2], 200, 520, fill=(250, 230, 120), width=3)
    # the rear wheel arch at 0.25 of the length (the front wheels sit under the bonnet, in front of this panel)
    for wx in (0.25 * W,):
        d.pieslice([wx - 150, body_bot - 120, wx + 150, body_bot + 180], 180, 360, fill=(14, 14, 16))
        d.arc([wx - 158, body_bot - 128, wx + 158, body_bot + 188], 180, 360, fill=(220, 222, 226), width=10)
    # chrome strip and rivets at the panel seams, bottom skirt
    for y in (body_top - 4, body_top + 70, body_bot):
        d.rectangle([0, y - 4, W, y + 4], fill=(230, 232, 236))
        rivets(d, 10, W, y - 14)
    d.rectangle([0, body_bot + 4, W, SIDE_H], fill=(60, 60, 64))
    arr = np.asarray(S, np.float32)
    # road dust and rust from below, grime streaks from the window sills
    yy = np.linspace(0, 1, SIDE_H)[:, None]
    dust = np.clip((yy - 0.62) / 0.38, 0, 1) ** 1.6 * (0.6 + 0.4 * tile_noise(rng, SIDE_H, W, 6.0))
    arr = arr * (1 - dust[..., None] * 0.45) + np.array([120, 100, 78]) * dust[..., None] * 0.45
    streaks = (tile_noise(rng, SIDE_H, W, 3.0, aniso=0.08) > 0.72).astype(np.float32) * (yy > 0.45) * 0.18
    arr *= (1 - streaks[..., None])
    rust = np.clip((tile_noise(rng, SIDE_H, W, 4.0) - 0.8) * 6, 0, 1) * (yy > 0.5)
    arr = arr * (1 - rust[..., None] * 0.7) + np.array([110, 56, 30]) * rust[..., None] * 0.7
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def front() -> Image.Image:
    w, h = 1024, 512
    F = brushed(w, h, base=(204, 206, 210))
    d = ImageDraw.Draw(F)
    # windscreen (top), sun-visor text
    d.rectangle([60, 18, w - 60, 200], fill=(26, 30, 38))
    d.polygon([(60, 18), (420, 18), (60, 150)], fill=(66, 76, 90))
    d.rectangle([60, 18, w - 60, 58], fill=(30, 90, 170))
    d.text((w / 2, 38), "GOD BLESS OUR TRIP", fill=(255, 255, 255), font=font(30), anchor="mm")
    d.rectangle([56, 14, w - 56, 204], outline=(236, 238, 242), width=6)
    # grille with vertical chrome bars, headlights, a little horse badge
    gx0, gx1, gy0, gy1 = 250, w - 250, 250, 430
    d.rectangle([gx0, gy0, gx1, gy1], fill=(30, 30, 34))
    for x in range(gx0 + 8, gx1, 18):
        d.rectangle([x, gy0 + 6, x + 8, gy1 - 6], fill=(226, 228, 232))
    for cx in (130, w - 130):
        d.ellipse([cx - 78, 270, cx + 78, 426], fill=(236, 238, 240))
        d.ellipse([cx - 60, 288, cx + 60, 408], fill=(255, 246, 210))
        d.ellipse([cx - 26, 322, cx + 26, 374], fill=(255, 255, 240))
    d.rectangle([20, 448, w - 20, 500], fill=(222, 224, 228))
    d.rectangle([w / 2 - 110, 452, w / 2 + 110, 496], fill=(250, 250, 250), outline=(30, 30, 30), width=3)
    d.text((w / 2, 474), "NYB 214", fill=(20, 60, 140), font=font(34), anchor="mm")
    arr = np.asarray(F, np.float32)
    yy = np.linspace(0, 1, h)[:, None]
    dust = np.clip((yy - 0.7) / 0.3, 0, 1) * 0.35
    arr = arr * (1 - dust[..., None]) + np.array([120, 100, 78]) * dust[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def back() -> Image.Image:
    w, h = 1024, 512
    B = brushed(w, h, base=(198, 200, 204))
    d = ImageDraw.Draw(B)
    # the open doorway, benches either side and a lit interior
    d.rectangle([330, 40, w - 330, 430], fill=(36, 30, 28))
    d.rectangle([330, 250, 400, 430], fill=(110, 60, 40)); d.rectangle([w - 400, 250, w - 330, 430], fill=(110, 60, 40))
    d.rectangle([400, 60, w - 400, 120], fill=(90, 80, 60))
    d.rectangle([326, 36, w - 326, 434], outline=(238, 240, 244), width=8)
    d.rectangle([300, 440, w - 300, 470], fill=(226, 228, 232))  # the step
    # tail lights, stickers and the route sign
    for cx in (140, w - 140):
        d.rounded_rectangle([cx - 60, 300, cx + 60, 360], 10, fill=(200, 30, 30))
        d.rounded_rectangle([cx - 60, 370, cx + 60, 400], 8, fill=(240, 160, 40))
    d.rectangle([40, 60, 300, 200], fill=(26, 26, 32))
    d.text((170, 100), "QUIAPO", fill=(250, 236, 120), font=font(40), anchor="mm")
    d.text((170, 160), "CUBAO", fill=(250, 236, 120), font=font(40), anchor="mm")
    d.rectangle([w - 300, 80, w - 40, 180], fill=(250, 210, 40))
    d.text((w - 170, 130), "BAYAD PO", fill=(30, 30, 30), font=font(36), anchor="mm")
    arr = np.asarray(B, np.float32)
    yy = np.linspace(0, 1, h)[:, None]
    dust = np.clip((yy - 0.65) / 0.35, 0, 1) * 0.4
    arr = arr * (1 - dust[..., None]) + np.array([120, 100, 78]) * dust[..., None]
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def main() -> None:
    A = Image.new("RGB", (W, H), (40, 40, 44))
    A.paste(side(), (0, 0))
    A.paste(front(), (0, SIDE_H))
    A.paste(back(), (1024, SIDE_H))
    src = SRC / "T02_Jeepney.png"
    A.save(src, optimize=True)
    rt = RUN / "T02_Jeepney.webp"
    A.save(rt, quality=84, method=6)
    i = 2 / W
    j = 2 / H
    cells = {"side": [0 + i, 0.5 + j, 1 - i, 1 - j], "front": [0 + i, 0 + j, 0.5 - i, 0.5 - j], "back": [0.5 + i, 0 + j, 1 - i, 0.5 - j]}
    man = RUN / "STAGE_02_ART.json"
    m = json.loads(man.read_text())
    m["jeepney"] = {"texture": str(rt.relative_to(ROOT)), "source": str(src.relative_to(ROOT)), "px": [W, H], "cells": cells,
                    "generator": "tools/stage02/generate_jeepney_art.py", "runtime_bytes": rt.stat().st_size}
    man.write_text(json.dumps(m, indent=2) + "\n")
    print(rt, rt.stat().st_size)


if __name__ == "__main__":
    main()
