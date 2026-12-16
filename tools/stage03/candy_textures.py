"""Jingle Rush surface textures, second pass (owner 16 Dec 2026, 11:46 AM Manila): "Make all the textures more polish
and high quality, snow can be polished too. Overall need the textures to be as high quality as stage 1 and 2. But do
not add any dirts as we need it in fun, engaging, candyland feel and christmas theme."

Every texture is painted by code with fixed seeds (no photographs, no AI images), 1024 px and seamless, clean and
candy-bright: no grime, no dirt, no wear. Each colour map comes with a height field that becomes a tangent-space
normal map (`*_N`), so icing, bricks, stripes and snow drifts catch the light (Medium and High; Low skips them).

  T03_Asphalt   blueberry-licorice road: soft marbling, sugar grain and crystals, small pastel sprinkles (decision 077: no
                painted lines, world-tiled; the lines are geometry)
                lines and rounded candy-red centre dashes with a gloss stripe (one tile = road width x 9 m)
  T03_Cobble    gingerbread bricks with rounded corners, baked edges, piped white icing joints and icing dots
  T03_Planks    peppermint deck: rounded red and white candy stripes with soft edges and a gloss band
  T03_SnowRoad  packed snow road: soft blue drifts, gentle sledge grooves and sparkles (no ruts, no grey)
  T03_Snow      fresh snow ground: layered drifts, blue shadows, glints
  T03_Ice       frozen lake: deep-to-pale blue, white frost feathers, a few fine cracks, trapped bubbles
  T03_Metal     the toy factory floor: a mint and cream wafer checker with an embossed grid and candy-cane edges
  T03_Frost     the Frost Trail power-up patch (RGBA): a frozen puddle of faceted ice crystals, a frosted rim and an
                irregular soft edge, so it reads as real ice on the road
"""
from __future__ import annotations

import math

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

from generate_street_art import rgb, tile_noise  # noqa: E402

S = 1024


def C(h: str) -> np.ndarray:
    return np.array(rgb(h), np.float32) / 255


def out(col: np.ndarray, a: np.ndarray | None = None) -> np.ndarray:
    o = np.ones(col.shape[:2] + (4,), np.float32)
    o[..., :3] = np.clip(col, 0, 1)
    if a is not None:
        o[..., 3] = np.clip(a, 0, 1)
    return o


def normal_map(height: np.ndarray, strength: float) -> np.ndarray:
    """Tangent-space normal map from a seamless height field (v down the image = +y in the texture)."""
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * 0.5 * strength
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * 0.5 * strength
    n = np.stack([-dx, dy, np.ones_like(height)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return out(n * 0.5 + 0.5)


def blur(a: np.ndarray, r: float) -> np.ndarray:
    """Seamless Gaussian blur of a 2D float field (in the frequency domain, so it wraps at the edges)."""
    h, w = a.shape
    ky = np.fft.fftfreq(h)[:, None]
    kx = np.fft.fftfreq(w)[None, :]
    g = np.exp(-2 * (math.pi * r) ** 2 * (kx ** 2 + ky ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * g)).astype(np.float32)


def sparkles(rng, density: float, size: float = 1.0) -> np.ndarray:
    """Tiny sugar glints: bright points with a soft four-point star (seamless)."""
    m = np.zeros((S, S), np.float32)
    n = int(S * S * density)
    ys, xs = rng.integers(0, S, n), rng.integers(0, S, n)
    m[ys, xs] = 0.6 + rng.random(n) * 0.4
    star = np.maximum(np.roll(m, 1, 0), np.roll(m, -1, 0)) * 0.45 + np.maximum(np.roll(m, 1, 1), np.roll(m, -1, 1)) * 0.45
    return np.clip(m + star * size + blur(m, 1.2) * 1.5, 0, 1)


def wrapdraw(fn) -> np.ndarray:
    """Draw on a 3x3 tiled canvas (so shapes over an edge wrap), keep the brightest of the nine tiles."""
    im = Image.new("L", (S * 3, S * 3), 0)
    fn(ImageDraw.Draw(im))
    big = np.asarray(im, np.float32) / 255
    m = np.zeros((S, S), np.float32)
    for oy in range(3):
        for ox in range(3):
            m = np.maximum(m, big[oy * S:(oy + 1) * S, ox * S:(ox + 1) * S])
    return m


# ------------------------------------------------------------------------------------------------ the textures
def asphalt(seed: int = 4601):
    """Decision 077 (owner: "the ground texture looks distorted or stretched ... more detailed execution similar to
    stage 1"): a square, world-tiled surface (8 m a tile) with no painted lines (the lines are geometry now), and
    Stage 01's layering of detail: broad tone patches, a medium mottle, a fine sugar grain and a few pastel sprinkles,
    all clean (no dirt or wear)."""
    rng = np.random.default_rng(seed)
    n1, n2, n3, n4 = tile_noise(rng, S, S, 3.0), tile_noise(rng, S, S, 12.0), tile_noise(rng, S, S, 40.0), tile_noise(rng, S, S, 110.0)
    marble = np.clip((n3 - 0.5) * 2.2 + 0.5, 0, 1)
    col = C("#4a5a8a")[None, None] * (1 - marble[..., None] * 0.3) + C("#5d5a96")[None, None] * (marble[..., None] * 0.3)
    # broad patches (poured in batches), a medium mottle, and a fine grain of sugar crystals
    col *= (0.95 + (n1[..., None] - 0.5) * 0.10 + (n2[..., None] - 0.5) * 0.07 + (n4[..., None] - 0.5) * 0.05)
    grain = rng.random((S, S)).astype(np.float32)
    grain = blur(grain, 0.6)
    col *= (0.97 + (grain[..., None] - 0.5) * 0.25)
    # tiny embedded crystals: light and darker specks like Stage 01's aggregate, but sugar-blue
    specks = (rng.random((S, S)) < 0.012).astype(np.float32)
    specks = np.clip(specks + blur(specks, 0.7) * 2, 0, 1)
    dark = (rng.random((S, S)) < 0.008).astype(np.float32)
    dark = np.clip(dark + blur(dark, 0.7) * 2, 0, 1)
    col = col * (1 - specks[..., None] * 0.35) + C("#b9c6f0")[None, None] * specks[..., None] * 0.35
    col = col * (1 - dark[..., None] * 0.25)
    sp = sparkles(rng, 0.0012)
    col += sp[..., None] * np.array([0.5, 0.55, 0.65])
    # a few small pastel sprinkles (short rounded rods, true size: about 6 cm)
    pastel = ["#ff9ec7", "#9de8d0", "#ffe58a", "#c9b4ff", "#9fd8ff"]
    spr = np.zeros((S, S, 3), np.float32); sprm = np.zeros((S, S), np.float32)
    for c in pastel:
        def draw(d, c=c):
            for _ in range(22):
                x, y = S + rng.random() * S, S + rng.random() * S
                a = rng.random() * math.pi
                L = 3 + rng.random() * 2.5
                d.line([(x - math.cos(a) * L, y - math.sin(a) * L), (x + math.cos(a) * L, y + math.sin(a) * L)], fill=255, width=3)
        m = wrapdraw(draw)
        spr += m[..., None] * C(c); sprm = np.maximum(sprm, m)
    col = col * (1 - sprm[..., None]) + spr * sprm[..., None]
    height = n2 * 0.1 + n4 * 0.12 + grain * 0.25 + specks * 0.4 - dark * 0.2 + sp * 0.4 + sprm * 0.7
    return out(col), normal_map(blur(height, 0.8), 2.6)


def cobble(seed: int = 4602):
    rng = np.random.default_rng(seed)
    n2, n4 = tile_noise(rng, S, S, 4.0), tile_noise(rng, S, S, 20.0)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    N = 8
    cell = S / N
    row = np.floor(yy / cell)
    xo = (xx + (row % 2) * cell * 0.5) % S
    fx, fy = (xo % cell) / cell, (yy % cell) / cell
    idx = (np.floor(xo / cell) % N) + row * 13
    tint = np.sin(idx * 12.9898) * 43758.5453
    tint = tint - np.floor(tint)
    # rounded-rectangle bricks: distance to the inset rectangle with corner radius
    gap, rad = 0.07, 0.16
    qx = np.abs(fx - 0.5) - (0.5 - gap - rad)
    qy = np.abs(fy - 0.5) - (0.5 - gap - rad)
    d = np.sqrt(np.clip(qx, 0, None) ** 2 + np.clip(qy, 0, None) ** 2) + np.minimum(np.maximum(qx, qy), 0) - rad
    brick = np.clip(-d * 60, 0, 1)
    inner = np.clip(-d / 0.12, 0, 1)  # 0 at the brick edge, 1 in the middle
    pal = np.array([C("#c98648"), C("#b9733b"), C("#d89c5c"), C("#bf7c42")])
    base = pal[(tint * 4).astype(int) % 4] * (0.96 + (n2[..., None] - 0.5) * 0.08 + (n4[..., None] - 0.5) * 0.06)
    baked = 0.78 + 0.22 * np.sqrt(inner)[..., None]  # darker baked rim, golden middle
    light = 1 + np.clip(0.12 - ((fx - 0.38) ** 2 + (fy - 0.32) ** 2) * 0.9, -0.06, 0.12)[..., None]
    col_b = base * baked * light
    # tiny sugar crystals on some bricks
    sp = sparkles(rng, 0.0009) * (tint > 0.5)
    col_b += sp[..., None] * 0.35
    # piped icing joints: glossy white with a soft blue shade on their lower side
    icing = 1 - brick
    shade_ = np.clip(np.roll(icing, -3, 0) - icing, 0, 1)
    col_i = C("#fffaf3")[None, None] * (1 - shade_[..., None] * 0.12)
    col = col_b * brick[..., None] + col_i * icing[..., None]
    # an icing dot on every fifth brick
    dot = np.clip(1 - np.sqrt((fx - 0.5) ** 2 + (fy - 0.5) ** 2) / 0.07, 0, 1) * (((idx * 7) % 5) == 0)
    dotc = np.where((((idx * 3) % 3) == 0)[..., None], C("#ff8fbf")[None, None], C("#fffaf3")[None, None])
    col = col * (1 - np.clip(dot * 4, 0, 1)[..., None]) + dotc * np.clip(dot * 4, 0, 1)[..., None]
    height = brick * (0.55 + 0.45 * np.sqrt(inner)) + icing * 0.35 * np.clip(1 - np.abs(d) * 30, 0, 1) + dot * 0.6 + n2 * 0.05
    return out(col), normal_map(blur(height, 1.2), 5.0)


def planks(seed: int = 4603):
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    N = 8
    ph = S / N
    k = np.floor(yy / ph)
    fy = (yy % ph) / ph
    n = tile_noise(rng, S, S, 6.0)
    red = (k % 2 == 0)
    soft = np.clip(np.minimum(fy, 1 - fy) / 0.06, 0, 1)
    paint = np.where(red[..., None], C("#e8344a")[None, None], C("#fff7f3")[None, None])
    nb = np.where(red[..., None], C("#fff7f3")[None, None], C("#e8344a")[None, None])
    col = paint * (0.5 + 0.5 * soft[..., None]) + nb * (0.5 - 0.5 * soft[..., None]) * 0.25 + paint * (0.5 - 0.5 * soft[..., None]) * 0.75
    # each stripe is a rounded candy stick: shade toward its edges, gloss band near its top
    round_ = np.sin(fy * math.pi)
    col = col * (0.82 + 0.18 * round_[..., None]) * (0.985 + n[..., None] * 0.03)
    gloss = np.exp(-((fy - 0.28) / 0.07) ** 2) * 0.22
    col = col + gloss[..., None]
    sp = sparkles(rng, 0.0007)
    col += sp[..., None] * 0.25
    height = round_ * 0.8 + sp * 0.2
    return out(col), normal_map(blur(height, 1.0), 3.0)


def snow_field(rng, base: str, shadow: str, drift_scale: float, aniso: float = 1.0):
    n1 = tile_noise(rng, S, S, drift_scale, aniso)
    n2 = tile_noise(rng, S, S, drift_scale * 0.35)
    n3 = tile_noise(rng, S, S, 2.5)
    h = n1 * 0.8 + n2 * 0.18 + n3 * 0.02
    # light from the upper left: slope facing it is bright, the other side takes the blue shadow
    hs = blur(h, 2.0)
    lit = np.clip(0.62 + (np.roll(hs, 3, 1) - np.roll(hs, -3, 1) + np.roll(hs, 3, 0) - np.roll(hs, -3, 0)) * 7, 0, 1)
    col = C(shadow)[None, None] * (1 - lit[..., None]) + C(base)[None, None] * lit[..., None]
    col *= (0.985 + (n3[..., None] - 0.5) * 0.04)
    sp = sparkles(rng, 0.0012, 1.2)
    col = col + sp[..., None] * 0.5
    return col, h + sp * 0.05


def snow_road(seed: int = 4604):
    rng = np.random.default_rng(seed)
    col, h = snow_field(rng, "#f4f8ff", "#d6e2f7", 40.0, 2.0)
    # decision 077: world-tiled now (no baked sledge grooves, which stretched across the wide road)
    groove = np.zeros((S, S), np.float32)
    col = col * (1 - groove[..., None] * 0.06) + C("#bcd2f5")[None, None] * groove[..., None] * 0.05
    return out(col), normal_map(blur(h - groove * 0.15, 1.5), 3.5)


def fresh_snow(seed: int = 4605):
    rng = np.random.default_rng(seed)
    col, h = snow_field(rng, "#f7faff", "#d6e1f7", 60.0)
    return out(col), normal_map(blur(h, 1.5), 4.0)


def ice(seed: int = 4606):
    rng = np.random.default_rng(seed)
    n1, n2, n3 = tile_noise(rng, S, S, 40.0), tile_noise(rng, S, S, 10.0), tile_noise(rng, S, S, 3.0)
    depth = np.clip(n1 * 1.3 - 0.15, 0, 1)
    col = C("#5fb0e0")[None, None] * depth[..., None] + C("#bfe6fa")[None, None] * (1 - depth[..., None])
    col *= (0.97 + (n3[..., None] - 0.5) * 0.06)
    # frost feathers: wispy white where a band of noise peaks
    feather = np.clip((n2 - 0.62) * 5, 0, 1) * np.clip((n3 - 0.3) * 2, 0, 1)
    col = col * (1 - feather[..., None] * 0.6) + feather[..., None] * 0.6 * C("#ffffff")
    # a few fine cracks
    def draw(d):
        for _ in range(7):
            x, y = S + rng.random() * S, S + rng.random() * S
            a = rng.random() * math.tau
            pts = [(x, y)]
            for _ in range(16):
                a += (rng.random() - 0.5) * 1.1
                x += math.cos(a) * 18; y += math.sin(a) * 18
                pts.append((x, y))
            d.line(pts, fill=255, width=2)
    cr = wrapdraw(draw)
    col = col + cr[..., None] * 0.35 + blur(cr, 3)[..., None] * 0.25
    bub = wrapdraw(lambda d: [d.ellipse([S + x - r, S + y - r, S + x + r, S + y + r], outline=255, width=2)
                              for x, y, r in [(rng.random() * S, rng.random() * S, 2 + rng.random() * 5) for _ in range(140)]])
    col += bub[..., None] * 0.22
    col += sparkles(rng, 0.0008)[..., None] * 0.5
    return out(col), normal_map(blur(cr * -0.6 + feather * 0.3 + n3 * 0.05, 1.0), 3.0)


def metal(seed: int = 4607):
    """The toy factory floor (no grime): mint and cream wafer squares, embossed grid, candy-cane edge stripes."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32)
    n = tile_noise(rng, S, S, 8.0)
    cell = S / 8
    cx, cy = np.floor(xx / cell), np.floor(yy / cell)
    fx, fy = (xx % cell) / cell, (yy % cell) / cell
    check = ((cx + cy) % 2 == 0)
    base = np.where(check[..., None], C("#9fe8cf")[None, None], C("#fff3dc")[None, None])
    # wafer: a fine embossed grid inside each square, a rounded bevel round it
    g = 10
    wx, wy = (xx % (cell / g)) / (cell / g), (yy % (cell / g)) / (cell / g)
    grid = np.clip(1 - np.minimum(np.minimum(wx, 1 - wx), np.minimum(wy, 1 - wy)) / 0.18, 0, 1)
    bevel = np.clip(np.minimum(np.minimum(fx, 1 - fx), np.minimum(fy, 1 - fy)) / 0.06, 0, 1)
    col = base * (0.86 + 0.14 * bevel[..., None]) * (1 - grid[..., None] * 0.08) * (0.985 + n[..., None] * 0.03)
    col = col + (np.exp(-((fx - 0.3) ** 2 + (fy - 0.25) ** 2) / 0.05) * 0.06)[..., None]
    # decision 077: world-tiled now, so no stripes baked at the edges
    height = bevel * 0.6 - grid * 0.15
    return out(col), normal_map(blur(height, 1.0), 3.0)


def frost(seed: int = 4608, F: int = 512):
    """The Frost Trail patch (RGBA, not tiled): faceted ice crystals in a frozen puddle with a frosty rim."""
    rng = np.random.default_rng(seed)
    yy, xx = (np.mgrid[0:F, 0:F].astype(np.float32) + 0.5) / F * 2 - 1
    r = np.sqrt(xx ** 2 + yy ** 2)
    ang = np.arctan2(yy, xx)
    # irregular puddle outline
    wob = 0.82 + sum(a * np.sin(k * ang + rng.random() * 6.28) for k, a in [(3, 0.05), (5, 0.04), (9, 0.02), (17, 0.01)])
    inside = np.clip((wob - r) / 0.05, 0, 1)
    # Voronoi facets
    pts = rng.random((26, 2)) * 1.8 - 0.9
    d = np.stack([np.hypot(xx - px, yy - py) for px, py in pts], -1)
    ds = np.sort(d, -1)
    cell = np.argmin(d, -1)
    edge = np.clip(1 - (ds[..., 1] - ds[..., 0]) / 0.025, 0, 1)
    shade_ = (np.sin(cell * 12.9898) * 43758.5453) % 1
    col = C("#bfe8ff")[None, None] * (0.85 + 0.25 * shade_[..., None]) + C("#7cc6f2")[None, None] * (0.25 - 0.25 * shade_[..., None])
    # light catching each facet differently, white crystal ridges, frosted rim, glints
    col = col + edge[..., None] * 0.55
    rim = np.clip(1 - np.abs(wob - 0.06 - r) / 0.09, 0, 1) * inside
    col = col * (1 - rim[..., None] * 0.7) + rim[..., None] * 0.7 * C("#ffffff")
    gl = np.zeros((F, F), np.float32)
    for _ in range(40):
        gx, gy = rng.integers(0, F, 2)
        gl[gy, gx] = 1
    gl = np.asarray(Image.fromarray((gl * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.6)), np.float32) / 255 * 6
    col = col + np.clip(gl, 0, 1)[..., None]
    alpha = inside * (0.78 + 0.22 * np.maximum(edge, rim))
    return out(col, alpha)


def glaze(seed: int = 4609, F: int = 512):
    """decision 074: a sugar-glaze roughness map shared by the roads (green channel: 0 glossy .. 1 matt). Large soft
    patches of shinier sugar glaze with streaks along the road, like a freshly iced cake. Dry, not wet (owner, 15 Dec
    2026: "this is not a wet surface"): it only varies how much the surface shines (x0.62 .. x1), never its colour.
    Tiled at a larger scale than the colour maps."""
    rng = np.random.default_rng(seed)
    big = tile_noise(rng, F, F, 60.0)
    streak = tile_noise(rng, F, F, 18.0, aniso=4.0)
    fine = tile_noise(rng, F, F, 3.0)
    g = np.clip((big - 0.42) * 3.2 + (streak - 0.5) * 0.9, 0, 1)   # 1 where the glaze pools
    g = blur(g, 1.5)
    rough = 1.0 - 0.38 * np.clip(g, 0, 1) + (fine - 0.5) * 0.06
    return out(np.repeat(np.clip(rough, 0.55, 1)[..., None], 3, -1))
