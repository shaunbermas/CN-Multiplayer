"""Jingle Rush midground (decision 066, owner 15 Dec 2026): "find a more appropriate png midground design instead of
just trees, have something like a lake, river, houses related to candyland, trees, an area of forest, area of city".

One seamless candyland panorama (8192 x 768, painted by code with fixed seeds, no photographs or AI images) that
stands just outside the course in place of the old forest band. Left to right it passes through six areas, each
blending into the next:

  A  Gingerbread Village   iced gingerbread houses with gumdrop roofs, candy-cane lamps, a big lit tree
  B  Frozen Lake           a frozen lake with mirrored shores, a wooden pier, skating rink lights, candy trees around
  C  Lollipop Forest       snowy pines mixed with lollipop trees, candy-cane trees and gumdrop bushes
  D  Sugarplum City        cake towers, chocolate-bar blocks with lit windows, peppermint domes, a clock tower,
                           an ice-cream-cone tower and a Ferris wheel
  E  Candy River           a river winding down from the hills with a candy-cane bridge and a gingerbread mill
  F  Pine Woods            a deep snowy pine forest with cabins and a cupcake hill

Sky is transparent (the game's sky and the far ranges show above). A second, half-size image carries only the
lights (windows, bulbs, lamps) for the night section.
"""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from generate_street_art import Canvas, _wrap_blur, mix, rgb, shade, tile_noise  # noqa: E402

W, H = 8192, 768
GROUND = 726  # y of the band's 0 m line (height 74 m, bottom -4 m)

PINK, PINK_D = "#ff8fbf", "#e0558f"
MINT, MINT_D = "#86e8c8", "#3fb595"
LEMON = "#ffe27a"
LAV, LAV_D = "#bca8ff", "#8a6fe0"
SKY = "#8fd3ff"
CHOC, CHOC_D, CHOC_L = "#6b3b22", "#3f2112", "#8e5532"
GINGER, GINGER_D = "#c9813f", "#9a5a27"
ICING = "#fffaf4"
CANE_R = "#e8344a"
WARM = ["#ffd27a", "#ffc35e", "#ffe2a6", "#ffb86b", "#fff0c8"]
BULB = ["#ffd27a", "#ff5b8a", "#6be2ff", "#9dff7a", "#ff9ef0", "#fff4d6"]
CANDY = [PINK, MINT, LEMON, LAV, SKY, "#ff9f6b"]

# area centres (fractions of the width) and half-widths
AREAS = {"village": (0.09, 0.085), "lake": (0.255, 0.075), "lollipop": (0.405, 0.07),
         "city": (0.585, 0.105), "river": (0.765, 0.07), "pines": (0.915, 0.08)}


def A(c, a: int = 255):
    return (rgb(c) if isinstance(c, str) else tuple(c[:3])) + (a,)


def area_x(name: str, rng, spread: float = 1.0) -> float:
    c, h = AREAS[name]
    return (c + (rng.random() * 2 - 1) * h * spread) * W


# ------------------------------------------------------------------------------------------------ small things
def pine(cv: Canvas, x, y, h, rng, dark="#1e4a3c", snow="#f4f8ff", light=None, tiers=None):
    w = h * (0.33 + rng.random() * 0.07)
    tiers = tiers or max(3, int(h / 18) + 3)
    cv.rect(x - h * 0.03, y - h * 0.12, x + h * 0.03, y + 1, A(shade("#4a2f1e", 0.85)))
    for i in range(tiers):
        t0 = i / tiers
        yb = y - h * 0.1 - h * 0.88 * t0
        yt = yb - h * 0.88 / tiers * 1.7
        ww = w * (1 - t0 * 0.85)
        cv.poly([(x - ww, yb), (x - ww * 0.55, yb - h * 0.02), (x, yt), (x + ww * 0.55, yb - h * 0.02), (x + ww, yb)], A(dark))
        if light:
            cv.poly([(x - ww * 0.95, yb - 0.3), (x, yt + 0.6), (x - ww * 0.15, yb - h * 0.03)], A(light))
        sh = max(1.2, h * 0.035)
        cv.poly([(x - ww * 0.92, yb - sh * 0.2), (x - ww * 0.45, yb - sh * 1.3), (x - ww * 0.1, yb - (yb - yt) * 0.22),
                 (x + ww * 0.25, yb - sh * 1.1), (x + ww * 0.8, yb - sh * 0.3), (x + ww * 0.8, yb + sh * 0.2), (x - ww * 0.92, yb + sh * 0.3)], A(snow))
    cv.poly([(x - w * 0.12, y - h * 0.92), (x, y - h), (x + w * 0.12, y - h * 0.92)], A(snow))


def lit_tree(cv: Canvas, x, y, h, rng):
    """A decorated Christmas tree: pine, a spiral of bulbs and a glowing star."""
    pine(cv, x, y, h, rng, "#17553c", "#f6fbff", light="#2a7a55", tiers=max(5, int(h / 14)))
    n = int(h * 0.9)
    for k in range(n):
        t = k / n
        bx = x + math.sin(t * 26) * (1 - t) * h * 0.3
        by = y - h * 0.12 - t * h * 0.82
        c = BULB[k % len(BULB)]
        cv.bulb(bx, by, c, r=max(1.0, h * 0.012), halo=max(2.5, h * 0.035))
    star(cv, x, y - h * 1.0, h * 0.07, LEMON)


def star(cv: Canvas, x, y, r, col):
    cv.poly([(x + math.cos(-math.pi / 2 + i * math.pi / 5) * (r if i % 2 == 0 else r * 0.45),
              y + math.sin(-math.pi / 2 + i * math.pi / 5) * (r if i % 2 == 0 else r * 0.45)) for i in range(10)], A(col))
    cv.glow(x, y, r * 2.2, col, 0.9)


def lollipop(cv: Canvas, x, y, h, rng, c1=None, c2=ICING):
    """A lollipop tree: white stick, a swirl disc."""
    c1 = c1 or CANDY[int(rng.integers(len(CANDY)))]
    R = h * 0.26
    cy = y - h + R
    cv.rect(x - h * 0.025, cy, x + h * 0.025, y + 1, A("#fdf7f0"))
    cv.ellipse(x - R, cy - R, x + R, cy + R, A(c1))
    pts = []
    for k in range(60):
        t = k / 59
        a = t * math.pi * 5
        pts.append((x + math.cos(a) * R * t * 0.92, cy + math.sin(a) * R * t * 0.92))
    cv.line(pts, A(c2), R * 0.2)
    cv.ellipse(x - R * 0.55, cy - R * 0.7, x - R * 0.15, cy - R * 0.4, A(mix(c2, "#ffffff", 0.6), 200))
    # bow at the neck
    cv.poly([(x, cy + R), (x - R * 0.35, cy + R * 1.2), (x - R * 0.3, cy + R * 0.85)], A(CANE_R))
    cv.poly([(x, cy + R), (x + R * 0.35, cy + R * 1.2), (x + R * 0.3, cy + R * 0.85)], A(CANE_R))


def cane(cv: Canvas, x, y, h, flip=1.0, w=None):
    """A candy cane standing on the ground: white with red stripes, hook at the top."""
    w = w or max(2.0, h * 0.07)
    hook = h * 0.18
    pts = [(x, y)] + [(x, y - h + hook)]
    for k in range(13):
        a = math.pi - k / 12 * math.pi
        pts.append((x + flip * (hook - math.cos(a) * hook) * 0.9, y - h + hook - math.sin(a) * hook))
    cv.line(pts, A(ICING), w)
    # stripes: short red bands along the path
    seg = []
    for i in range(len(pts) - 1):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        L = math.hypot(x1 - x0, y1 - y0)
        n = max(1, int(L / (w * 1.6)))
        for j in range(n):
            if (len(seg) % 2) == 0:
                t0, t1 = j / n, (j + 0.5) / n
                cv.line([(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0), (x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1)], A(CANE_R), w)
            seg.append(1)


def gumdrop(cv: Canvas, x, y, r, col):
    cv.poly([(x - r, y)] + [(x - r * math.cos(t) * (1 - 0.1 * math.sin(t)), y - r * 1.1 * math.sin(t)) for t in np.linspace(0, math.pi, 18)] + [(x + r, y)], A(col))
    cv.ellipse(x - r * 0.5, y - r * 0.95, x - r * 0.1, y - r * 0.6, A(mix(col, "#ffffff", 0.6), 210))
    for _ in range(5):
        a = np.random.random() * math.pi
        sx, sy = x - r * 0.75 * math.cos(a), y - r * 0.8 * math.sin(a)
        cv.ellipse(sx - r * 0.06, sy - r * 0.06, sx + r * 0.06, sy + r * 0.06, A("#ffffff", 230))


def lamp(cv: Canvas, x, y, h):
    """A candy-cane street lamp with a warm glow."""
    cane(cv, x, y, h, 1.0, max(1.5, h * 0.06))
    lx, ly = x + h * 0.31, y - h + h * 0.2
    cv.ellipse(lx - h * 0.07, ly - h * 0.05, lx + h * 0.07, ly + h * 0.08, A("#fff2c4"))
    cv.glow(lx, ly + h * 0.02, h * 0.28, "#ffd27a", 0.8)


def bulb_string(cv: Canvas, x0, y0, x1, y1, sag, n=None):
    n = n or max(4, int(abs(x1 - x0) / 9))
    pts = []
    for i in range(n + 1):
        t = i / n
        pts.append((x0 + (x1 - x0) * t, y0 + (y1 - y0) * t + math.sin(t * math.pi) * sag))
    cv.line(pts, A("#2b3a2b"), 0.8)
    for i, (bx, by) in enumerate(pts[1:-1]):
        cv.bulb(bx, by + 1.2, BULB[i % len(BULB)], r=1.3, halo=3.2)


def windows(cv: Canvas, x0, y0, x1, y1, cols, rows, rng, frame=None, lit=0.75, pad=0.22):
    cw, rh = (x1 - x0) / cols, (y1 - y0) / rows
    for i in range(cols):
        for j in range(rows):
            wx0, wy0 = x0 + i * cw + cw * pad, y0 + j * rh + rh * pad
            wx1, wy1 = x0 + (i + 1) * cw - cw * pad, y0 + (j + 1) * rh - rh * pad
            if rng.random() < lit:
                c = WARM[int(rng.integers(len(WARM)))]
                cv.rect(wx0, wy0, wx1, wy1, A(c))
                cv.rect(wx0, wy0, wx1, wy1, rgb(c), light=True)
            else:
                cv.rect(wx0, wy0, wx1, wy1, A("#5a6f9a"))
            if frame:
                cv.line([(wx0, (wy0 + wy1) / 2), (wx1, (wy0 + wy1) / 2)], A(frame), 0.7)


def icing_edge(cv: Canvas, pts, width, drips=True, rng=None):
    """A thick white icing line with little drips hanging down."""
    cv.line(pts, A(ICING), width)
    if not drips:
        return
    for i in range(len(pts) - 1):
        (x0, y0), (x1, y1) = pts[i], pts[i + 1]
        L = math.hypot(x1 - x0, y1 - y0)
        for k in range(int(L / (width * 2.2))):
            t = (k + 0.5) / max(1, int(L / (width * 2.2)))
            dx, dy = x0 + (x1 - x0) * t, y0 + (y1 - y0) * t
            dl = width * (0.8 + (rng.random() if rng is not None else 0.5) * 1.6)
            cv.ellipse(dx - width * 0.45, dy, dx + width * 0.45, dy + dl, A(ICING))


# ------------------------------------------------------------------------------------------------ buildings
def gingerbread_house(cv: Canvas, x, y, s, rng, tall=False):
    """A gingerbread house: biscuit walls, an iced roof edged with gumdrops, lit sugar-glass windows."""
    w, h = s * 1.5, s * (1.25 if tall else 1.0)
    roof = CANDY[int(rng.integers(len(CANDY)))] if rng.random() < 0.55 else CHOC_L
    cv.rect(x - w / 2, y - h, x + w / 2, y, A(mix(GINGER, GINGER_D, rng.random() * 0.35)))
    # biscuit dots
    for _ in range(int(w * h / 60)):
        dx, dy = x + (rng.random() - 0.5) * w * 0.9, y - rng.random() * h * 0.95
        cv.ellipse(dx - 0.7, dy - 0.7, dx + 0.7, dy + 0.7, A(GINGER_D))
    # roof
    peak = y - h - s * 0.85
    cv.poly([(x - w / 2 - s * 0.22, y - h + 1), (x, peak), (x + w / 2 + s * 0.22, y - h + 1)], A(roof))
    cv.poly([(x - w / 2 - s * 0.22, y - h + 1), (x, peak), (x - s * 0.08, peak + s * 0.2), (x - w / 2 + s * 0.05, y - h + 1)], A(mix(roof, "#ffffff", 0.18)))
    icing_edge(cv, [(x - w / 2 - s * 0.24, y - h + 1), (x, peak - 1), (x + w / 2 + s * 0.24, y - h + 1)], max(1.6, s * 0.08), True, rng)
    # gumdrops along the roof lines
    for i in range(1, 6):
        t = i / 6
        for sx in (-1, 1):
            gx = x + sx * (w / 2 + s * 0.22) * (1 - t)
            gy = y - h + 1 - (y - h + 1 - peak) * t
            gumdrop(cv, gx, gy - 0.5, max(1.2, s * 0.06), CANDY[(i + (sx > 0)) % len(CANDY)])
    # wall icing trims and corner canes
    icing_edge(cv, [(x - w / 2, y - h * 0.02), (x + w / 2, y - h * 0.02)], max(1.0, s * 0.05), False)
    for sx in (-1, 1):
        cv.rect(x + sx * w / 2 - s * 0.05, y - h, x + sx * w / 2 + s * 0.05, y, A(ICING))
        for k in range(6):
            yy = y - h + h * k / 6
            cv.rect(x + sx * w / 2 - s * 0.05, yy, x + sx * w / 2 + s * 0.05, yy + h / 12, A(CANE_R))
    # door and windows
    cv.poly([(x - s * 0.16, y), (x - s * 0.16, y - h * 0.48), (x, y - h * 0.58), (x + s * 0.16, y - h * 0.48), (x + s * 0.16, y)], A(CHOC_D))
    cv.ellipse(x + s * 0.07, y - h * 0.27, x + s * 0.11, y - h * 0.23, A(LEMON))
    for wx in (-0.32, 0.32):
        c = WARM[int(rng.integers(len(WARM)))]
        x0, x1 = x + wx * w - s * 0.14, x + wx * w + s * 0.14
        y0, y1 = y - h * 0.78, y - h * 0.42
        cv.rect(x0 - 1, y0 - 1, x1 + 1, y1 + 1, A(ICING))
        cv.rect(x0, y0, x1, y1, A(c))
        cv.rect(x0, y0, x1, y1, rgb(c), light=True)
        cv.line([(x0, (y0 + y1) / 2), (x1, (y0 + y1) / 2)], A(ICING), 0.8)
        cv.line([((x0 + x1) / 2, y0), ((x0 + x1) / 2, y1)], A(ICING), 0.8)
        cv.glow((x0 + x1) / 2, (y0 + y1) / 2, s * 0.45, c, 0.35)
    if tall:
        cv.ellipse(x - s * 0.15, peak + s * 0.35, x + s * 0.15, peak + s * 0.62, A(LEMON))
        cv.ellipse(x - s * 0.15, peak + s * 0.35, x + s * 0.15, peak + s * 0.62, rgb(LEMON), light=True)
    # chimney with snow
    cx = x + w * 0.25
    cv.rect(cx - s * 0.1, y - h - s * 0.6, cx + s * 0.1, y - h - s * 0.15, A(PINK_D))
    cv.rect(cx - s * 0.13, y - h - s * 0.66, cx + s * 0.13, y - h - s * 0.56, A(ICING))
    # eaves bulbs
    bulb_string(cv, x - w / 2 - s * 0.2, y - h + 2, x + w / 2 + s * 0.2, y - h + 2, s * 0.08, max(5, int(w / 6)))


def cake_tower(cv: Canvas, x, y, s, rng):
    """A layered cake tower: tiers shrinking upward, icing drips, candle on top."""
    tiers = int(rng.integers(3, 6))
    yy = y
    for i in range(tiers):
        tw = s * (1.0 - i * 0.16)
        th = s * (0.55 + rng.random() * 0.2)
        c = CANDY[int(rng.integers(len(CANDY)))] if i % 2 == 0 else mix(CHOC_L, PINK, rng.random() * 0.3)
        cv.rect(x - tw / 2, yy - th, x + tw / 2, yy, A(c))
        cv.rect(x - tw / 2, yy - th, x - tw / 2 + tw * 0.15, yy, A(shade(c, 1.12)))
        windows(cv, x - tw / 2 + tw * 0.1, yy - th * 0.85, x + tw / 2 - tw * 0.08, yy - th * 0.2, max(2, int(tw / 9)), 1, rng, None, 0.7)
        icing_edge(cv, [(x - tw / 2 - 1, yy - th), (x + tw / 2 + 1, yy - th)], max(1.5, s * 0.05), True, rng)
        for k in range(max(3, int(tw / 8))):
            bx = x - tw / 2 + tw * (k + 0.5) / max(3, int(tw / 8))
            cv.ellipse(bx - 1.6, yy - th - 3.2, bx + 1.6, yy - th, A(CANE_R if k % 2 else LEMON))
        yy -= th
    cv.rect(x - s * 0.04, yy - s * 0.45, x + s * 0.04, yy, A("#f7f0ff"))
    for k in range(5):
        cv.rect(x - s * 0.04, yy - s * 0.45 + k * s * 0.09, x + s * 0.04, yy - s * 0.45 + k * s * 0.09 + s * 0.04, A(PINK_D))
    cv.ellipse(x - s * 0.04, yy - s * 0.58, x + s * 0.04, yy - s * 0.45, A("#ffd25a"))
    cv.glow(x, yy - s * 0.52, s * 0.25, "#ffc35e", 0.9)


def choc_block(cv: Canvas, x, y, w, h, rng):
    """A chocolate-bar building: segmented chocolate walls, lit windows, a pink wafer roof."""
    cv.rect(x - w / 2, y - h, x + w / 2, y, A(mix(CHOC, CHOC_L, rng.random() * 0.4)))
    cols, rows = max(2, int(w / 11)), max(2, int(h / 13))
    for i in range(cols + 1):
        cv.line([(x - w / 2 + w * i / cols, y - h), (x - w / 2 + w * i / cols, y)], A(CHOC_D), 1.2)
    for j in range(rows + 1):
        cv.line([(x - w / 2, y - h + h * j / rows), (x + w / 2, y - h + h * j / rows)], A(CHOC_D), 1.2)
    windows(cv, x - w / 2, y - h, x + w / 2, y, cols, rows, rng, None, 0.68, 0.3)
    cv.rect(x - w / 2, y - h, x - w / 2 + w * 0.08, y, A(CHOC_L))
    cv.rect(x - w / 2 - 2, y - h - h * 0.06, x + w / 2 + 2, y - h, A(PINK))
    for k in range(int(w / 4)):
        cv.line([(x - w / 2 + k * 4, y - h - h * 0.06), (x - w / 2 + k * 4, y - h)], A(PINK_D), 0.7)
    icing_edge(cv, [(x - w / 2 - 2, y - h - h * 0.06), (x + w / 2 + 2, y - h - h * 0.06)], 1.8, True, rng)


def peppermint_dome(cv: Canvas, x, y, r, rng):
    """A round peppermint-swirl dome on a mint drum."""
    dh = r * 0.7
    cv.rect(x - r, y - dh, x + r, y, A(MINT))
    windows(cv, x - r * 0.9, y - dh * 0.85, x + r * 0.9, y - dh * 0.2, max(3, int(r / 7)), 1, rng, None, 0.8)
    cy = y - dh
    cv.poly([(x - r, cy)] + [(x - r * math.cos(t), cy - r * math.sin(t)) for t in np.linspace(0, math.pi, 30)] + [(x + r, cy)], A(ICING))
    for k in range(8):
        a0 = k / 8 * math.pi
        a1 = (k + 0.5) / 8 * math.pi
        cv.poly([(x, cy)] + [(x - r * math.cos(t), cy - r * math.sin(t)) for t in np.linspace(a0, a1, 6)], A(CANE_R))
    cv.ellipse(x - r * 0.12, cy - r * 1.12, x + r * 0.12, cy - r * 0.9, A(LEMON))
    cv.glow(x, cy - r * 1.0, r * 0.3, LEMON, 0.8)


def clock_tower(cv: Canvas, x, y, s, rng):
    w, h = s * 0.5, s * 2.6
    cv.rect(x - w / 2, y - h, x + w / 2, y, A(LAV))
    cv.rect(x - w / 2, y - h, x - w / 2 + w * 0.18, y, A(mix(LAV, "#ffffff", 0.25)))
    windows(cv, x - w / 2, y - h * 0.62, x + w / 2, y - h * 0.05, 2, 6, rng, None, 0.7)
    cy = y - h * 0.78
    cv.ellipse(x - w * 0.42, cy - w * 0.42, x + w * 0.42, cy + w * 0.42, A(ICING))
    cv.ellipse(x - w * 0.42, cy - w * 0.42, x + w * 0.42, cy + w * 0.42, rgb("#fff3c9"), light=True)
    for k in range(12):
        a = k / 12 * 2 * math.pi
        cv.ellipse(x + math.cos(a) * w * 0.33 - 0.8, cy + math.sin(a) * w * 0.33 - 0.8, x + math.cos(a) * w * 0.33 + 0.8, cy + math.sin(a) * w * 0.33 + 0.8, A(CANE_R))
    cv.line([(x, cy), (x, cy - w * 0.28)], A(CHOC_D), 1.4)
    cv.line([(x, cy), (x + w * 0.2, cy + w * 0.05)], A(CHOC_D), 1.4)
    cv.poly([(x - w * 0.62, y - h), (x, y - h - s * 1.1), (x + w * 0.62, y - h)], A(PINK))
    icing_edge(cv, [(x - w * 0.64, y - h), (x + w * 0.64, y - h)], 2.0, True, rng)
    star(cv, x, y - h - s * 1.15, s * 0.12, LEMON)


def cone_tower(cv: Canvas, x, y, s, rng):
    """An ice-cream-cone tower: waffle cone base upside down? No: a tall waffle cone stand with scoops."""
    w, h = s * 0.75, s * 1.6
    cv.poly([(x - w / 2, y - h), (x + w / 2, y - h), (x + w * 0.15, y), (x - w * 0.15, y)], A("#e3a55b"))
    # waffle grid, clipped to the cone: rows, then short diagonals between them
    def half(yv):
        t = (yv - (y - h)) / h
        return w / 2 * (1 - t) + w * 0.15 * t
    rows = 9
    ys = [y - h + h * j / rows for j in range(rows + 1)]
    for j in range(1, rows):
        cv.line([(x - half(ys[j]), ys[j]), (x + half(ys[j]), ys[j])], A("#b87735"), 1.0)
    for j in range(rows):
        ya, yb = ys[j], ys[j + 1]
        n = 6
        for k in range(n + 1):
            fa = -1 + 2 * k / n
            fb = -1 + 2 * (k + (1 if j % 2 == 0 else -1) * 0.5) / n
            if -1 <= fb <= 1:
                cv.line([(x + fa * half(ya), ya), (x + fb * half(yb), yb)], A("#b87735"), 1.0)
    yy = y - h
    for i, c in enumerate((PINK, MINT, "#fff1d6")):
        r = w * (0.62 - i * 0.1)
        cv.ellipse(x - r, yy - r * 1.3, x + r, yy + r * 0.3, A(c))
        windows(cv, x - r * 0.6, yy - r * 0.6, x + r * 0.6, yy - r * 0.2, 3, 1, rng, None, 0.9)
        yy -= r * 1.05
    cv.ellipse(x - w * 0.12, yy - w * 0.3, x + w * 0.12, yy - w * 0.06, A(CANE_R))


def ferris_wheel(cv: Canvas, x, y, R, rng):
    cy = y - R * 1.18
    cv.line([(x - R * 0.55, y), (x, cy), (x + R * 0.55, y)], A("#f3f3ff"), 2.6)
    for k in range(32):
        a0, a1 = k / 32 * 2 * math.pi, (k + 1) / 32 * 2 * math.pi
        cv.line([(x + math.cos(a0) * R, cy + math.sin(a0) * R), (x + math.cos(a1) * R, cy + math.sin(a1) * R)], A(PINK_D), 2.4)
    for k in range(12):
        a = k / 12 * 2 * math.pi
        cv.line([(x, cy), (x + math.cos(a) * R, cy + math.sin(a) * R)], A("#ffe3f0"), 1.0)
        gx, gy = x + math.cos(a) * R, cy + math.sin(a) * R
        c = CANDY[k % len(CANDY)]
        cv.rect(gx - R * 0.07, gy + 1, gx + R * 0.07, gy + R * 0.14, A(c))
        cv.glow(gx, gy + R * 0.07, R * 0.1, c, 0.5)
    for k in range(48):
        a = k / 48 * 2 * math.pi
        c = BULB[k % len(BULB)]
        cv.bulb(x + math.cos(a) * R, cy + math.sin(a) * R, c, r=1.2, halo=3.0)
    cv.ellipse(x - R * 0.08, cy - R * 0.08, x + R * 0.08, cy + R * 0.08, A(LEMON))


def cabin(cv: Canvas, x, y, s, rng):
    w, h = s * 1.6, s
    wall = mix("#8a5a3c", "#b0703f", rng.random())
    cv.rect(x - w / 2, y - h, x + w / 2, y, A(wall))
    for k in range(1, 5):
        cv.line([(x - w / 2, y - h * k / 5), (x + w / 2, y - h * k / 5)], A(shade(wall, 0.7)), max(0.6, s * 0.04))
    roof = [PINK_D, "#b03a3a", MINT_D, LAV_D][int(rng.integers(4))]
    cv.poly([(x - w / 2 - s * 0.25, y - h), (x, y - h - s * 0.75), (x + w / 2 + s * 0.25, y - h)], A(roof))
    cv.poly([(x - w / 2 - s * 0.3, y - h + s * 0.05), (x, y - h - s * 0.82), (x + w / 2 + s * 0.3, y - h + s * 0.05), (x + w / 2 + s * 0.2, y - h - s * 0.08), (x, y - h - s * 0.66), (x - w / 2 - s * 0.2, y - h - s * 0.08)], A("#f6faff"))
    for wx in (-0.25, 0.25):
        c = WARM[int(rng.integers(len(WARM)))]
        cv.rect(x + wx * w - s * 0.16, y - h * 0.68, x + wx * w + s * 0.16, y - h * 0.3, A(c))
        cv.rect(x + wx * w - s * 0.16, y - h * 0.68, x + wx * w + s * 0.16, y - h * 0.3, rgb(c), light=True)
        cv.glow(x + wx * w, y - h * 0.5, s * 0.6, c, 0.35)
    bulb_string(cv, x - w / 2, y - h + 1.5, x + w / 2, y - h + 1.5, s * 0.06, max(4, int(w / 6)))


def cupcake_hill(cv: Canvas, x, y, s, rng):
    """A giant cupcake on the hill: striped paper case, swirled frosting, a cherry."""
    w, h = s * 1.4, s * 0.7
    cv.poly([(x - w / 2, y - h), (x + w / 2, y - h), (x + w * 0.4, y), (x - w * 0.4, y)], A(SKY))
    for k in range(9):
        t = k / 8
        cv.line([(x - w / 2 + w * t, y - h), (x - w * 0.4 + w * 0.8 * t, y)], A(mix(SKY, "#3f8fd0", 0.5)), 1.6)
    windows(cv, x - w * 0.35, y - h * 0.75, x + w * 0.35, y - h * 0.3, 4, 1, rng, None, 0.9)
    for i, rr in enumerate((0.58, 0.46, 0.33, 0.2)):
        r = w * rr
        yy = y - h - i * s * 0.28
        cv.ellipse(x - r, yy - s * 0.3, x + r, yy + s * 0.08, A(mix(PINK, "#ffffff", 0.15 + i * 0.12)))
    for _ in range(40):
        a = rng.random() * math.pi
        r = w * 0.5 * rng.random()
        sx, sy = x - math.cos(a) * r, y - h - s * 0.2 - math.sin(a) * s * 0.6
        cv.rect(sx - 1, sy - 0.5, sx + 1, sy + 0.5, A(CANDY[int(rng.integers(len(CANDY)))]))
    cv.ellipse(x - s * 0.12, y - h - s * 1.25, x + s * 0.12, y - h - s * 1.0, A(CANE_R))


# ------------------------------------------------------------------------------------------------ the band
def ground_line(rng) -> np.ndarray:
    t = np.arange(W) / W
    g = 610 + 10 * np.sin(2 * np.pi * (5 * t + 0.1)) + 6 * np.sin(2 * np.pi * (17 * t + 0.4))
    return g


def hills(cv: Canvas, rng):
    """Soft snowy candy hills behind everything (low, so the far ranges show above)."""
    t = np.arange(W) / W
    for k, (base, amp, cols) in enumerate([(470, 70, ("#cfd9f6", "#bfc9ee")), (530, 50, ("#e7ecfb", "#d6def6"))]):
        prof = np.zeros(W)
        for f, a in [(3, 1.0), (7, 0.5), (13, 0.25)]:
            prof += a * np.sin(2 * np.pi * (f * t + rng.random()))
        prof = base - (prof - prof.min()) / (prof.max() - prof.min()) * amp
        for x in range(0, W, 4):
            cv.rect(x, prof[x], x + 4, H, A(mix(cols[0], cols[1], 0.5 + 0.5 * math.sin(x * 0.003 + k))))
    return


def snow_front(cv: Canvas, g: np.ndarray, rng):
    for x in range(0, W, 3):
        cv.rect(x, g[x], x + 3, H, A("#eef4fd"))
    for x in range(0, W, 3):
        y = g[x] + 70 + 8 * math.sin(x * 0.013) + 4 * math.sin(x * 0.051)
        cv.rect(x, y, x + 3, H, A("#f7faff"))


def village(cv: Canvas, g, rng):
    c, hw = AREAS["village"]
    x0, x1 = (c - hw) * W, (c + hw) * W
    # back row of houses higher up the slope, front row bigger
    for x in np.sort(x0 + rng.random(14) * (x1 - x0)):
        gingerbread_house(cv, x, g[int(x) % W], 22 + rng.random() * 8, rng, tall=rng.random() < 0.3)
    for x in x0 + rng.random(16) * (x1 - x0):
        pine(cv, x, g[int(x) % W] + 8, 40 + rng.random() * 30, rng, tiers=5)
    yield
    for x in np.sort(x0 + rng.random(11) * (x1 - x0)):
        gingerbread_house(cv, x, g[int(x) % W] + 52, 34 + rng.random() * 12, rng, tall=rng.random() < 0.3)
    lit_tree(cv, c * W, g[int(c * W)] + 76, 150, rng)
    for x in np.linspace(x0, x1, 16):
        lamp(cv, x + rng.random() * 10, g[int(x) % W] + 92, 42)
    for x in x0 + rng.random(14) * (x1 - x0):
        gumdrop(cv, x, g[int(x) % W] + 96, 7 + rng.random() * 6, CANDY[int(rng.integers(len(CANDY)))])
    # bunting of bulbs across the square
    for i in range(6):
        xa = x0 + (x1 - x0) * i / 6
        bulb_string(cv, xa, g[int(xa) % W] + 50, xa + (x1 - x0) / 6, g[int(xa + (x1 - x0) / 6) % W] + 50, 14)


def lake(cv: Canvas, g, rng):
    c, hw = AREAS["lake"]
    x0, x1 = (c - hw) * W, (c + hw) * W
    # far shore: trees and lollipops, a cabin or two
    for x in np.sort(x0 - 60 + rng.random(55) * (x1 - x0 + 120)):
        y = g[int(x) % W] + 4
        if rng.random() < 0.3:
            lollipop(cv, x, y, 46 + rng.random() * 26, rng)
        else:
            pine(cv, x, y, 55 + rng.random() * 45, rng, dark=mix("#1e4a3c", "#2b5b6e", rng.random()), light="#2f6a58")
    for x in (x0 + (x1 - x0) * 0.3, x0 + (x1 - x0) * 0.72):
        gingerbread_house(cv, x, g[int(x) % W] + 6, 26, rng)


def lake_water(cv: Canvas, g, rng):
    """The lake surface: ice-blue ellipse below the shore line, mirrored shore, sparkles, a pier with lanterns.
    Mirroring is done on the finished canvas, see `mirror_lake`."""
    c, hw = AREAS["lake"]
    cx, rx = c * W, hw * W * 0.95
    top = g[int(cx)] + 10
    pts = []
    for k in range(80):
        a = k / 79 * math.pi
        pts.append((cx - math.cos(a) * rx, top + math.sin(a) * 92 + 3 * math.sin(k)))
    pts = [(cx - rx, top)] + pts + [(cx + rx, top)]
    cv.poly(pts, A("#a9dcf7"))
    return cx, rx, top


def lake_details(cv: Canvas, cx, rx, top, rng):
    for _ in range(140):
        x = cx + (rng.random() * 2 - 1) * rx * 0.85
        y = top + 6 + rng.random() * 55
        cv.line([(x - 6, y), (x + 6, y)], A("#e8f7ff", 200), 0.9)
    # skating rink ring of lights
    for k in range(40):
        a = k / 40 * 2 * math.pi
        cv.bulb(cx + rx * 0.35 + math.cos(a) * rx * 0.22, top + 38 + math.sin(a) * 18, BULB[k % len(BULB)], r=1.3, halo=3.4)
    # pier
    px = cx - rx * 0.55
    cv.rect(px - 4, top + 6, px + 90, top + 16, A("#a8754a"))
    for k in range(8):
        cv.rect(px + k * 12, top + 16, px + k * 12 + 3, top + 30, A("#7a5233"))
    for k in range(3):
        lamp(cv, px + 10 + k * 35, top + 8, 28)
    # little skaters (simple figures in scarves)
    for _ in range(9):
        x = cx + (rng.random() * 2 - 1) * rx * 0.5
        y = top + 30 + rng.random() * 30
        col = CANDY[int(rng.integers(len(CANDY)))]
        cv.rect(x - 2, y - 9, x + 2, y, A(col))
        cv.ellipse(x - 2, y - 13, x + 2, y - 9, A("#f2c9a8"))
        cv.rect(x - 2.5, y - 9.5, x + 2.5, y - 8.2, A(CANE_R))


def mirror_lake(img: Image.Image, light: Image.Image, cx, rx, top, ss):
    """Reflect what stands on the far shore into the lake (flipped, tinted, faded)."""
    x0, x1 = int((cx - rx) * ss), int((cx + rx) * ss)
    t = int(top * ss)
    span = int(100 * ss)
    above = img.crop((x0, t - span, x1, t)).transpose(Image.FLIP_TOP_BOTTOM)
    arr = np.asarray(above, np.float32) / 255
    water = np.asarray(img.crop((x0, t, x1, t + span)), np.float32) / 255
    fade = np.linspace(0.55, 0.0, span)[:, None, None]
    tint = np.array([0.66, 0.85, 0.97], np.float32)
    ra = arr[..., 3:4] * fade
    lake_mask = (np.abs(water[..., :3] - np.array([169, 220, 247]) / 255).sum(-1, keepdims=True) < 0.08)
    out = water.copy()
    out[..., :3] = np.where(lake_mask, water[..., :3] * (1 - ra) + (arr[..., :3] * 0.6 + tint * 0.4) * ra, water[..., :3])
    img.paste(Image.fromarray((np.clip(out, 0, 1) * 255).astype(np.uint8), "RGBA"), (x0, t))
    la = np.asarray(light.crop((x0, t - span, x1, t)).transpose(Image.FLIP_TOP_BOTTOM), np.float32)
    lw = np.asarray(light.crop((x0, t, x1, t + span)), np.float32)
    lo = np.where(lake_mask, np.maximum(lw, la * fade * 0.8), lw)
    light.paste(Image.fromarray(np.clip(lo, 0, 255).astype(np.uint8), "RGB"), (x0, t))


def lollipop_forest(cv: Canvas, g, rng):
    c, hw = AREAS["lollipop"]
    x0, x1 = (c - hw) * W, (c + hw) * W
    for row in range(3):
        for x in np.sort(x0 + rng.random(55 + row * 10) * (x1 - x0)):
            y = g[int(x) % W] + row * 14 + rng.random() * 8
            k = rng.random()
            sc = 1.0 + row * 0.35
            if k < 0.45:
                pine(cv, x, y, (60 + rng.random() * 50) * sc, rng, dark=mix("#1d4f3e", "#2c6a50", rng.random()), light="#3a8462")
            elif k < 0.75:
                lollipop(cv, x, y, (50 + rng.random() * 30) * sc, rng)
            elif k < 0.9:
                cane(cv, x, y, (55 + rng.random() * 30) * sc, 1 if rng.random() < 0.5 else -1)
            else:
                gumdrop(cv, x, y, (10 + rng.random() * 8) * sc, CANDY[int(rng.integers(len(CANDY)))])


def city(cv: Canvas, g, rng):
    c, hw = AREAS["city"]
    x0, x1 = (c - hw) * W, (c + hw) * W
    # back skyline, then front blocks
    items = []
    for _ in range(26):
        items.append(("block", x0 + rng.random() * (x1 - x0)))
    for _ in range(7):
        items.append(("cake", x0 + rng.random() * (x1 - x0)))
    for _ in range(5):
        items.append(("dome", x0 + rng.random() * (x1 - x0)))
    items.append(("clock", c * W - 40))
    items.append(("cone", x0 + (x1 - x0) * 0.25))
    items.append(("cone", x0 + (x1 - x0) * 0.8))
    rng.shuffle(items)
    order = {"block": 0, "cake": 1, "cone": 1, "clock": 2, "dome": 3}
    items.sort(key=lambda it: order[it[0]])
    for kind, x in items:
        y = g[int(x) % W] + 6
        if kind == "block":
            choc_block(cv, x, y, 34 + rng.random() * 30, 90 + rng.random() * 150, rng)
        elif kind == "cake":
            cake_tower(cv, x, y, 50 + rng.random() * 25, rng)
        elif kind == "dome":
            peppermint_dome(cv, x, y + 40, 30 + rng.random() * 14, rng)
        elif kind == "clock":
            clock_tower(cv, x, y + 10, 95, rng)
        elif kind == "cone":
            cone_tower(cv, x, y + 20, 110, rng)
    ferris_wheel(cv, x0 + (x1 - x0) * 0.62, g[int(x0 + (x1 - x0) * 0.62)] + 38, 120, rng)
    yield
    # a street of shops in front with lamps
    for x in np.linspace(x0, x1, 22):
        gingerbread_house(cv, x + rng.random() * 16, g[int(x) % W] + 70, 30 + rng.random() * 8, rng)
    for x in np.linspace(x0, x1, 26):
        lamp(cv, x, g[int(x) % W] + 104, 40)


def river(cv: Canvas, g, rng):
    """A river winding down from the hills to the front edge, a candy-cane bridge and a gingerbread mill."""
    c, hw = AREAS["river"]
    cx = c * W
    # banks: trees both sides first (behind the water's far reaches)
    for x in np.sort(cx - hw * W + rng.random(60) * hw * W * 2):
        if abs(x - cx) < 200:
            continue
        y = g[int(x) % W] + rng.random() * 40
        if rng.random() < 0.25:
            lollipop(cv, x, y, 50 + rng.random() * 25, rng)
        else:
            pine(cv, x, y, 60 + rng.random() * 50, rng, dark=mix("#1e4a3c", "#2b5b6e", rng.random()), light="#2f6a58")
    # water: a ribbon from the far hill (thin) to the bottom (wide), wandering
    pts_l, pts_r = [], []
    for k in range(60):
        t = k / 59
        y = 560 + t * (H - 560)
        wob = math.sin(t * 6.5 + 0.4) * 120 * (1 - t * 0.3)
        half = 8 + t ** 1.4 * 190
        pts_l.append((cx + wob - half, y))
        pts_r.append((cx + wob + half, y))
    cv.poly(pts_l + pts_r[::-1], A("#7fc4ef"))
    mid_l = [(x + (pts_r[i][0] - x) * 0.3, y) for i, (x, y) in enumerate(pts_l)]
    mid_r = [(x + (pts_r[i][0] - x) * 0.7, y) for i, (x, y) in enumerate(pts_l)]
    cv.poly(mid_l + mid_r[::-1], A("#a3d8f7"))
    for k in range(0, 60, 2):
        t = k / 59
        x, y = pts_l[k]
        w = pts_r[k][0] - x
        for _ in range(2):
            rx = x + w * (0.1 + rng.random() * 0.8)
            cv.line([(rx - w * 0.06, y), (rx + w * 0.06, y)], A("#eaf6ff", 210), 0.8 + t * 1.5)
    # snow banks along the edges
    cv.line(pts_l, A("#f4f8ff"), 4)
    cv.line(pts_r, A("#f4f8ff"), 4)
    # candy-cane arch bridge across the river near the middle
    k = 34
    bl, br = pts_l[k], pts_r[k]
    by = bl[1]
    span = br[0] - bl[0] + 40
    bx0 = bl[0] - 20
    arch = [(bx0 + span * t, by - math.sin(t * math.pi) * 34) for t in np.linspace(0, 1, 24)]
    cv.line(arch, A(ICING), 7)
    for i in range(0, 23, 2):
        cv.line([arch[i], arch[i + 1]], A(CANE_R), 7)
    for t in np.linspace(0.05, 0.95, 10):
        px = bx0 + span * t
        cv.line([(px, by - math.sin(t * math.pi) * 34), (px, by - math.sin(t * math.pi) * 34 - 10)], A(ICING), 1.6)
        cv.bulb(px, by - math.sin(t * math.pi) * 34 - 11, BULB[int(t * 10) % len(BULB)], r=1.4, halo=3.6)
    # gingerbread mill with a water wheel on the right bank, upstream
    mk = 22
    mx, my = pts_r[mk][0] + 50, pts_r[mk][1] + 4
    gingerbread_house(cv, mx, my, 40, rng, tall=True)
    wx, wy, R = pts_r[mk][0] + 6, my - 16, 20
    cv.ellipse(wx - R, wy - R, wx + R, wy + R, A(CHOC_L))
    cv.ellipse(wx - R * 0.75, wy - R * 0.75, wx + R * 0.75, wy + R * 0.75, A("#7fb7e6"))
    for j in range(8):
        a = j / 8 * 2 * math.pi
        cv.line([(wx, wy), (wx + math.cos(a) * R, wy + math.sin(a) * R)], A(CHOC), 2.0)


def pine_woods(cv: Canvas, g, rng):
    c, hw = AREAS["pines"]
    x0, x1 = (c - hw) * W, (c + hw) * W
    for row, (n, hmin, hmax, dark, light) in enumerate([(120, 70, 120, "#2d4b60", "#3e6079"), (90, 100, 170, "#1e3d40", "#2f5658"), (60, 140, 220, "#173330", "#26504a")]):
        for x in x0 + rng.random(n) * (x1 - x0):
            y = g[int(x) % W] + 4 + row * 13 + rng.random() * 6
            pine(cv, x, y, hmin + rng.random() * (hmax - hmin), rng, mix(dark, "#1a2f36", rng.random() * 0.4), mix("#eef4fb", "#cfdcec", rng.random() * 0.5), light=light)
    cupcake_hill(cv, c * W + 30, g[int(c * W)] + 36, 110, rng)
    for x in x0 + rng.random(6) * (x1 - x0):
        if abs(x - c * W - 30) > 120:
            cabin(cv, x, g[int(x) % W] + 40, 28 + rng.random() * 8, rng)


def transitions(cv: Canvas, g, rng):
    """Mixed scatter between areas so no area ends with a hard edge: trees, lollipops, canes, gift piles."""
    names = list(AREAS)
    for i, n in enumerate(names):
        c, hw = AREAS[n]
        nc, nhw = AREAS[names[(i + 1) % len(names)]]
        if nc < c:
            nc += 1
        a, b = (c + hw * 0.8) * W, (nc - nhw * 0.8) * W
        for x in np.sort(a + rng.random(26) * (b - a)):
            xx = x % W
            y = g[int(xx) % W] + 20 + rng.random() * 60
            k = rng.random()
            if k < 0.5:
                pine(cv, xx, y, 60 + rng.random() * 60, rng, dark=mix("#1d4f3e", "#2b5b6e", rng.random()), light="#357a5c")
            elif k < 0.7:
                lollipop(cv, xx, y, 45 + rng.random() * 25, rng)
            elif k < 0.85:
                cane(cv, xx, y, 50 + rng.random() * 25, 1 if rng.random() < 0.5 else -1)
            else:
                gift_pile(cv, xx, y, 10 + rng.random() * 5, rng)


def gift_pile(cv: Canvas, x, y, s, rng):
    for k in range(3):
        w = s * (1.2 - k * 0.25)
        bx = x + (rng.random() - 0.5) * s * 0.6
        by = y - k * s * 0.85
        c = [CANE_R, MINT_D, LAV_D, "#3d7be0", LEMON][int(rng.integers(5))]
        cv.rect(bx - w / 2, by - s * 0.85, bx + w / 2, by, A(c))
        cv.rect(bx - w * 0.08, by - s * 0.85, bx + w * 0.08, by, A(ICING if c != LEMON else CANE_R))
        cv.rect(bx - w / 2, by - s * 0.5, bx + w / 2, by - s * 0.36, A(ICING if c != LEMON else CANE_R))


def front_props(cv: Canvas, g, rng):
    """Little things right at the band's foot (closest to the course), all round: gumdrops, canes, gift piles, lamps."""
    for x in np.sort(rng.random(260) * W):
        y = g[int(x) % W] + 100 + rng.random() * 18
        k = rng.random()
        if k < 0.3:
            gumdrop(cv, x, y, 6 + rng.random() * 6, CANDY[int(rng.integers(len(CANDY)))])
        elif k < 0.5:
            cane(cv, x, y, 26 + rng.random() * 14, 1 if rng.random() < 0.5 else -1)
        elif k < 0.7:
            gift_pile(cv, x, y, 8 + rng.random() * 4, rng)
        elif k < 0.85:
            pine(cv, x, y, 40 + rng.random() * 26, rng, dark="#1f5641", light="#2e7a5a", tiers=5)
        else:
            lamp(cv, x, y, 34)


HAZE = "#dfe7fb"  # the pale blue-white of the game's snowy afternoon air


def depth_haze(cv: Canvas, amount: float, soften: float, col: str = HAZE) -> None:
    """Aerial perspective (owner 15 Dec 2026: the backdrop "looks too much of a cutout"). Everything painted so far is
    one depth tier further back than what comes next: wash it toward the air colour, lower its contrast and soften
    its edges a little, and dim its lights. Called between tiers, so far rows end up paler and softer than near ones
    and the panorama reads as distance instead of one flat sheet."""
    a = np.asarray(cv.img, np.float32)
    if soften > 0:
        b = np.asarray(_wrap_blur(cv.img, soften * cv.ss, True), np.float32)
        # premultiplied blur so soft edges don't pick up dark fringes from the transparent sky
        pa = np.asarray(_wrap_blur(Image.fromarray(np.dstack([a[..., :3] * (a[..., 3:4] / 255), a[..., 3:4]]).astype(np.uint8)), soften * cv.ss, True), np.float32)
        al = pa[..., 3:4]
        rgbv = np.where(al > 0.5, pa[..., :3] / np.maximum(al, 1e-3) * 255, b[..., :3])
        a = np.dstack([np.clip(rgbv, 0, 255), al])
    h = np.array(rgb(col), np.float32)
    a[..., :3] = a[..., :3] * (1 - amount) + h * amount
    cv.img.paste(Image.fromarray(np.clip(a, 0, 255).astype(np.uint8), "RGBA"))
    L = np.asarray(cv.light, np.float32) * (1 - amount * 0.7)
    cv.light.paste(Image.fromarray(np.clip(L, 0, 255).astype(np.uint8), "RGB"))


def horizon_mist(rgba: np.ndarray, col: str = HAZE, reach: float = 26.0, strength: float = 0.55) -> np.ndarray:
    """A soft band of mist just above and around every silhouette, fading up into the clear sky, plus a gentle wash
    over the upper parts of tall things: the painting's top edge melts into the air instead of ending in a hard
    cut line against the game's sky."""
    al = rgba[..., 3]
    img = Image.fromarray((al * 255).astype(np.uint8), "L")
    glow = np.asarray(_wrap_blur(img, reach, True), np.float32) / 255
    glow2 = np.asarray(_wrap_blur(img, reach * 0.35, True), np.float32) / 255
    mist = np.clip(np.maximum(glow * 1.6, glow2 * 1.2), 0, 1) * strength
    h = np.array(rgb(col), np.float32) / 255
    out = rgba.copy()
    # inside: a light wash that grows toward the top of each shape (its far, airy end)
    edge = np.clip(1 - glow2, 0, 1)  # high near the silhouette edge
    wash = np.clip(edge * 0.55, 0, 0.35)[..., None] * al[..., None]
    out[..., :3] = out[..., :3] * (1 - wash) + h * wash
    # outside: mist with its own alpha, under the paint
    a_new = al + mist * (1 - al)
    out[..., :3] = (out[..., :3] * al[..., None] + h * (mist * (1 - al))[..., None]) / np.maximum(a_new, 1e-4)[..., None]
    out[..., 3] = a_new
    return out


def candyland_band(seed: int = 6601) -> tuple[np.ndarray, np.ndarray]:
    """The full midground panorama: RGBA paint (W x H) and a half-size RGB light layer."""
    rng = np.random.default_rng(seed)
    np.random.seed(seed)
    ss = 2
    cv = Canvas(W, H, ss=ss)
    g = ground_line(rng)
    hills(cv, rng)
    depth_haze(cv, 0.45, 2.0)  # the far hills: palest and softest
    # the far rows first, then water, then the areas' fronts
    lake(cv, g, rng)
    pine_woods(cv, g, rng)
    lollipop_forest(cv, g, rng)
    fronts = [city(cv, g, rng), village(cv, g, rng)]
    for f in fronts:
        next(f)
    depth_haze(cv, 0.3, 1.1)  # back rows: forests, skyline, back houses
    snow_front_partial(cv, g)
    for f in fronts:
        for _ in f:
            pass
    depth_haze(cv, 0.12, 0.5)  # the areas' fronts
    cx, rx, top = lake_water(cv, g, rng)
    mirror_lake(cv.img, cv.light, cx, rx, top, ss)
    lake_details(cv, cx, rx, top, rng)
    river(cv, g, rng)
    transitions(cv, g, rng)
    front_props(cv, g, rng)
    paint = horizon_mist(cv.finish(2.0, 0.35, bloom_alpha=0.0))
    light = cv.light.resize((W // 2, H // 2), Image.BILINEAR)
    tight = np.asarray(_wrap_blur(light, 1.2, True), np.float32) / 255
    wide = np.asarray(_wrap_blur(light, 4.0, True), np.float32) / 255
    # owner 15 Dec 2026: the night windows were big blurry blobs; crisper points with a smaller, softer halo
    lights = np.clip((tight * 1.0 + wide * 0.4) * 1.25, 0, 1)
    return paint, lights


def snow_front_partial(cv: Canvas, g: np.ndarray):
    """Snow ground in front of the back rows (everything drawn after stands on it)."""
    for x in range(0, W, 3):
        cv.rect(x, g[x] + 40 + 6 * math.sin(x * 0.011), x + 3, H, A("#eef4fd"))
    for x in range(0, W, 3):
        cv.rect(x, g[x] + 118 + 5 * math.sin(x * 0.019), x + 3, H, A("#f8fbff"))
