#!/usr/bin/env python3
"""Render first-look frost stills from a Mova activity frame.

Samples a video frame, cuts a rembg person matte, then composites:
  - ASCII background + natural or scene-graded body
  - graded body + lagged ghost mattes on the real scene
  - scene-picked horizontal color bands + body cutout

The body grade pulls color from the scene and keeps luminance.
It does not use the frost `warm` wash (50% mix toward rgb(255,160,80)).
"""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from rembg import new_session, remove

ASCII_RAMP = " .:-=+*#%@"
ASCII_CELL = 12
GHOST_LAGS_SEC = (0.40, 0.80)


def extract_frame(video: Path, t_sec: float, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-ss",
            f"{t_sec:.3f}",
            "-i",
            str(video),
            "-frames:v",
            "1",
            "-q:v",
            "2",
            str(dest),
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )


def load_rgb(path: Path) -> np.ndarray:
    bgr = cv2.imread(str(path), cv2.IMREAD_COLOR)
    if bgr is None:
        raise RuntimeError(f"failed to read {path}")
    return cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)


def save_rgb(path: Path, rgb: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb.astype(np.uint8), mode="RGB").save(path, quality=92)


def person_matte(rgb: np.ndarray, session, cache_path: Path | None = None) -> np.ndarray:
    """Return float alpha 0..1 at source resolution."""
    if cache_path is not None and cache_path.exists():
        cached = cv2.imread(str(cache_path), cv2.IMREAD_GRAYSCALE)
        if cached is not None:
            return cached.astype(np.float32) / 255.0
    img = Image.fromarray(rgb, mode="RGB")
    cut = remove(img, session=session).convert("RGBA")
    alpha = np.asarray(cut.split()[-1], dtype=np.float32) / 255.0
    if alpha.shape[:2] != rgb.shape[:2]:
        alpha = cv2.resize(alpha, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_LINEAR)
    # Tighten fringe so ASCII / bands do not show a gray halo.
    alpha = np.clip((alpha - 0.08) / 0.84, 0.0, 1.0)
    if cache_path is not None:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cv2.imwrite(str(cache_path), (alpha * 255.0).astype(np.uint8))
    return alpha


def luminance(rgb: np.ndarray) -> np.ndarray:
    r = rgb[..., 0].astype(np.float32)
    g = rgb[..., 1].astype(np.float32)
    b = rgb[..., 2].astype(np.float32)
    return 0.299 * r + 0.587 * g + 0.114 * b


def _slice_medians(rgb: np.ndarray, alpha: np.ndarray, slices: int = 16) -> list[np.ndarray]:
    h = rgb.shape[0]
    bg = alpha < 0.12
    bands: list[np.ndarray] = []
    for i in range(slices):
        y0 = int(h * i / slices)
        y1 = int(h * (i + 1) / slices)
        mask = bg[y0:y1]
        pix = rgb[y0:y1][mask]
        if pix.size == 0:
            color = np.median(rgb[y0:y1].reshape(-1, 3), axis=0)
        else:
            color = np.median(pix, axis=0)
        bands.append(color.astype(np.float32))
    return bands


def _is_blue(color: np.ndarray) -> bool:
    r, g, b = [float(x) for x in color]
    return b > r + 12 and b > g + 2


def _luma(color: np.ndarray) -> float:
    r, g, b = [float(x) for x in color]
    return 0.299 * r + 0.587 * g + 0.114 * b


def scene_palette(rgb: np.ndarray, alpha: np.ndarray) -> dict[str, np.ndarray]:
    """Pick sky / sea / wall / ground from this frame's background slices."""
    bands = _slice_medians(rgb, alpha, slices=16)
    sky = np.mean(bands[0:4], axis=0).astype(np.float32)

    sea_idx = None
    sea_score = -1e9
    for i, color in enumerate(bands[6:12], start=6):
        if not _is_blue(color):
            continue
        # Prefer the darker, bluer water over pale horizon haze.
        score = float(color[2] - color[0]) - 0.35 * _luma(color)
        if score > sea_score:
            sea_score = score
            sea_idx = i
    sea = bands[sea_idx] if sea_idx is not None else bands[8]

    wall = None
    start = (sea_idx + 1) if sea_idx is not None else 10
    for color in bands[start:]:
        if _luma(color) > 168 and not _is_blue(color):
            wall = color
            break
    if wall is None:
        wall = bands[min(len(bands) - 2, start + 1)]

    ground = bands[-1]
    for color in reversed(bands[-4:]):
        if _luma(color) > 160:
            ground = color
            break

    # Clothing target: cooler of sky/sea, pushed slightly toward cyan.
    cloth_src = sea if _is_blue(sea) else sky
    cloth = 0.45 * sky + 0.55 * cloth_src
    cloth = cloth * np.array([0.82, 0.98, 1.12], dtype=np.float32)
    cloth = np.clip(cloth, 0, 255)
    # Limb target: warm complement of the sea, mixed with sampled wall later.
    coral = np.array([214.0, 112.0, 92.0], dtype=np.float32)
    coral = 0.72 * coral + 0.28 * wall
    return {
        "sky": sky,
        "sea": sea,
        "wall": wall,
        "ground": ground,
        "cloth": cloth,
        "coral": coral,
        "bands": [sky, sea, wall, ground],
    }


def classify_regions(rgb: np.ndarray, alpha: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Skin / clothing / hair masks inside the person matte.

    Skin is the leftover person after kit and hair are removed, so shadowed
    arms, thin limbs, hands, shoulders, and feet stay in the coral grade.
    Kit is detected on its own: pale fabric, blue fabric, and dark shorts.
    """
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    ycrcb = cv2.cvtColor(rgb, cv2.COLOR_RGB2YCrCb)
    s = hsv[..., 1].astype(np.float32)
    v = hsv[..., 2].astype(np.float32)
    cr = ycrcb[..., 1].astype(np.float32)
    # Include the matte fringe so thin wrists and fingers are not dropped.
    person = alpha > 0.28
    r = rgb[..., 0].astype(np.float32)
    bch = rgb[..., 2].astype(np.float32)

    def grow(seed: np.ndarray, allow: np.ndarray, iters: int) -> np.ndarray:
        cur = seed.astype(np.uint8)
        allow_u8 = allow.astype(np.uint8)
        kernel = np.ones((3, 3), np.uint8)
        for _ in range(iters):
            nxt = cv2.dilate(cur, kernel) & allow_u8
            if np.array_equal(nxt, cur):
                break
            cur = nxt
        return cur.astype(bool)

    # Blue kit sits well below skin Cr. Shadowed skin can lean slightly cool
    # without crossing this gap.
    blue_seed = person & (bch > r + 16) & (cr < 130) & (s > 36)
    blue_kit = grow(blue_seed, person & (bch > r + 10) & (cr < 132) & (s > 28), 10)
    # Pale kit is bright and low-chroma. Grow from a strict seed into the
    # shadowed folds of a white bra or waistband. Bright skin keeps higher Cr.
    pale_seed = person & (v > 146) & (s < 50) & (cr < 141)
    pale_kit = grow(pale_seed, person & (v > 112) & (s < 68) & (cr < 144), 20)
    dark_mass = person & (v < 58)

    hair = np.zeros_like(person)
    head_zone = np.zeros_like(person)
    ys, _xs = np.where(person)
    if len(ys):
        y_top, y_bot = int(ys.min()), int(ys.max())
        body_h = max(1, y_bot - y_top)
        # Handstands put the head in the lower third; standing poses put it high.
        lower = np.zeros_like(person)
        lower[y_top + int(0.62 * body_h) :, :] = True
        upper = np.zeros_like(person)
        upper[: y_top + int(0.38 * body_h), :] = True
        head_zone = lower if (dark_mass & lower).sum() >= (dark_mass & upper).sum() else upper
        hair_seed = dark_mass & head_zone
        # Grow a ponytail from the head mass. Hair Cr stays near 125; shadowed
        # hands sit higher, so they do not join the hair mask.
        hair = grow(hair_seed, person & head_zone & (v < 64) & (cr < 131), 12)

    # Hands, feet, and the outer arms sit at the ends of the matte. Kit lives
    # on the torso, so pale finger highlights and shadowed wrists stay skin.
    extremity = np.zeros_like(person)
    if len(ys):
        extremity[: y_top + int(0.16 * body_h)] = True
        extremity[y_top + int(0.78 * body_h) :] = True

    dark_seed = dark_mass & ~hair & ~extremity
    dark_kit = grow(dark_seed, person & (v < 70) & ~hair & ~extremity, 8)
    kit = person & (blue_kit | pale_kit | dark_kit) & ~hair & ~extremity
    # Close kit so shadowed seams in the bra or shorts stay clothing.
    kit_u8 = cv2.morphologyEx(kit.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    kit = kit_u8.astype(bool) & person & ~hair & ~extremity

    # Remaining person pixels are skin. Thin limbs cannot fall through into cloth.
    skin = person & ~kit & ~hair
    skin_u8 = cv2.morphologyEx(skin.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(skin_u8, connectivity=8)
    for i in range(1, count):
        # Keep fingers and wrists; only drop isolated speckles.
        if stats[i, cv2.CC_STAT_AREA] < 16:
            skin_u8[labels == i] = 0
    skin = skin_u8.astype(bool) & person & ~hair & ~kit
    cloth = person & ~skin & ~hair

    def soften(mask: np.ndarray) -> np.ndarray:
        m = mask.astype(np.float32)
        m = cv2.GaussianBlur(m, (0, 0), 1.1)
        return np.clip(m, 0.0, 1.0)

    return soften(skin), soften(cloth), soften(hair)


def shift_hsv_region(
    rgb: np.ndarray,
    amount: np.ndarray,
    hue: float,
    sat_boost: float,
) -> np.ndarray:
    """Pull hue toward a target and lift saturation, keeping value/shading."""
    hsv = cv2.cvtColor(rgb.astype(np.uint8), cv2.COLOR_RGB2HSV).astype(np.float32)
    a = np.clip(amount, 0.0, 1.0)
    # Shortest-path hue blend on the 0-179 OpenCV circle.
    dh = ((hue - hsv[..., 0] + 90.0) % 180.0) - 90.0
    hsv[..., 0] = (hsv[..., 0] + dh * a) % 180.0
    hsv[..., 1] = np.clip(hsv[..., 1] * (1.0 - a) + np.clip(hsv[..., 1] * sat_boost, 0, 255) * a, 0, 255)
    out = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2RGB)
    return out


def interior_falloff(alpha: np.ndarray) -> np.ndarray:
    mask = (alpha > 0.4).astype(np.uint8)
    dist = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    # Thin arms and hands sit close to the silhouette. Keep a high floor so
    # those limbs still take the full coral / cyan grade.
    fall = np.clip(dist / 12.0, 0.78, 1.0)
    return fall * np.clip(alpha, 0.0, 1.0)


def recolor_keep_luma(
    rgb: np.ndarray,
    target: np.ndarray,
    amount: np.ndarray,
) -> np.ndarray:
    """Shift chroma toward target while keeping source luminance and some texture."""
    src = rgb.astype(np.float32)
    y = luminance(src)[..., None]
    tgt = target.reshape(1, 1, 3).astype(np.float32)
    tgt_y = float(0.299 * tgt[0, 0, 0] + 0.587 * tgt[0, 0, 1] + 0.114 * tgt[0, 0, 2])
    tgt_y = max(tgt_y, 1.0)
    painted = tgt * (y / tgt_y)
    # Keep a little of the original chroma so the body does not go flat.
    mixed = 0.12 * src + 0.88 * painted
    a = amount[..., None]
    out = src * (1.0 - a) + mixed * a
    return np.clip(out, 0, 255)


def grade_body(rgb: np.ndarray, alpha: np.ndarray, palette: dict[str, np.ndarray]) -> np.ndarray:
    skin, cloth, hair = classify_regions(rgb, alpha)
    fall = interior_falloff(alpha)
    # Sample actual skin so coral stays related to this person and this light.
    skin_pix = rgb[(skin > 0.55) & (alpha > 0.5)]
    if len(skin_pix) > 40:
        sampled = np.median(skin_pix, axis=0).astype(np.float32)
        coral = 0.45 * sampled + 0.55 * palette["coral"]
        coral[0] = min(255.0, coral[0] * 1.06)
        coral[2] = coral[2] * 0.92
    else:
        coral = palette["coral"]

    cloth_pix = rgb[(cloth > 0.55) & (alpha > 0.5)]
    if len(cloth_pix) > 40:
        sampled_c = np.median(cloth_pix, axis=0).astype(np.float32)
        cloth_tgt = 0.35 * sampled_c + 0.65 * palette["cloth"]
    else:
        cloth_tgt = palette["cloth"]

    # Hue pull keeps limb shading; chroma comes from the scene palette.
    coral_hsv = cv2.cvtColor(np.uint8([[np.clip(coral, 0, 255)]]), cv2.COLOR_RGB2HSV)[0, 0]
    cloth_hsv = cv2.cvtColor(np.uint8([[np.clip(cloth_tgt, 0, 255)]]), cv2.COLOR_RGB2HSV)[0, 0]
    # Outdoor stills: coral limbs ~8°, clothing toward sea/sky cyan ~95°.
    skin_hue = float(coral_hsv[0]) if coral_hsv[1] > 40 else 8.0
    cloth_hue = float(cloth_hsv[0]) if 80 <= cloth_hsv[0] <= 120 else 96.0

    skin_amt = skin * fall
    cloth_amt = cloth * fall
    graded = shift_hsv_region(rgb, skin_amt * 0.96, skin_hue, 1.68)
    graded = shift_hsv_region(graded, cloth_amt * 0.94, cloth_hue, 1.48)
    # White kit has almost no saturation, so a hue pull alone stays gray.
    # Lift cloth chroma toward the sea/sky cyan while keeping the original value.
    hsv = cv2.cvtColor(graded, cv2.COLOR_RGB2HSV).astype(np.float32)
    cloth_a = np.clip(cloth_amt * 0.96, 0.0, 1.0)
    hsv[..., 0] = (hsv[..., 0] * (1.0 - cloth_a) + cloth_hue * cloth_a) % 180.0
    hsv[..., 1] = np.clip(hsv[..., 1] * (1.0 - cloth_a) + np.maximum(hsv[..., 1], 108.0) * cloth_a, 0, 255)
    graded = cv2.cvtColor(hsv.astype(np.uint8), cv2.COLOR_HSV2RGB)
    # Soften hair toward the sea without flattening it.
    hair_amt = hair * fall * 0.34
    graded = shift_hsv_region(graded, hair_amt, 110.0, 1.12)
    # Luminance-preserving paint carries the scene chroma; shading stays from the source.
    painted = recolor_keep_luma(rgb.astype(np.float32), coral, skin_amt * 0.78)
    painted = recolor_keep_luma(painted, cloth_tgt, cloth_amt * 0.68)
    mix = np.clip(skin_amt + cloth_amt, 0.0, 1.0)[..., None] * 0.52
    out = graded.astype(np.float32) * (1.0 - mix) + painted * mix
    # Keep the graded result inside the person; background pixels stay source.
    person = np.clip(alpha, 0.0, 1.0)[..., None]
    out = rgb.astype(np.float32) * (1.0 - person) + out * person
    return np.clip(out, 0, 255).astype(np.uint8)


def composite(bg: np.ndarray, body: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    a = alpha[..., None]
    out = bg.astype(np.float32) * (1.0 - a) + body.astype(np.float32) * a
    return np.clip(out, 0, 255).astype(np.uint8)


def _ascii_glyph_color(cell_rgb: np.ndarray, lum: float) -> tuple[int, int, int]:
    """Color one glyph from the cell it samples, lifted so the hue reads at full frame."""
    mean = cell_rgb.reshape(-1, 3).mean(axis=0).astype(np.float32)
    red, green, blue = (float(v) for v in mean)
    hsv = cv2.cvtColor(np.uint8([[np.clip(mean, 0, 255)]]), cv2.COLOR_RGB2HSV)[0, 0].astype(np.float32)
    hue, sat, val = float(hsv[0]), float(hsv[1]), float(hsv[2])
    # Bright, low-chroma plaster and stone keep the local wall or terrace color.
    pale = sat < 46.0 and val >= 148.0
    if pale:
        if sat < 16.0:
            hsv[1] = min(28.0, sat * 1.4 + 2.0)
        else:
            hsv[1] = min(64.0, sat * 1.45 + 4.0)
        hsv[2] = float(np.clip(236.0 + 16.0 * lum, 236.0, 252.0))
    else:
        green_share = green / max(blue, 1.0)
        red_share = red / max(blue, 1.0)
        water = (blue >= green - 4.0 and blue > red + 2.0 and 82.0 <= hue <= 124.0) or (
            green >= blue - 2.0 and blue > red + 6.0 and 70.0 <= hue <= 100.0
        )
        if water:
            # Open sky is bright, saturated, and blue. Darker water is sea and
            # is steered to cyan. Bright haze with more green keeps the local
            # mountain color so the ridge does not turn into sea.
            sky = val >= 150.0 and sat >= 100.0 and green_share < 0.74 and red_share < 0.62
            sea = (not sky) and val < 150.0
            if sky:
                hsv[0] = 108.0
                hsv[1] = min(255.0, max(210.0, sat * 1.15 + 40.0))
            elif sea:
                hsv[0] = 90.0
                hsv[1] = min(255.0, max(200.0, sat * 1.25 + 50.0))
            else:
                hsv[1] = min(210.0, max(120.0, sat * 1.35 + 20.0))
        else:
            hsv[1] = min(255.0, max(160.0, sat * 1.35 + 30.0))
        # Thin glyphs sit on a near-black field, so the fill has to stay bright
        # or the sampled hue collapses to gray when the still is seen whole.
        hsv[2] = float(np.clip(232.0 + 20.0 * lum, 232.0, 255.0))
    painted = cv2.cvtColor(np.uint8([[np.clip(hsv, 0, 255).astype(np.uint8)]]), cv2.COLOR_HSV2RGB)[0, 0]
    return int(painted[0]), int(painted[1]), int(painted[2])


def ascii_background(rgb: np.ndarray) -> np.ndarray:
    """ASCII field sampled from the source. The person is composited later."""
    h, w = rgb.shape[:2]
    y = luminance(rgb)
    canvas = Image.new("RGB", (w, h), (4, 5, 8))
    draw = ImageDraw.Draw(canvas)
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Menlo.ttc", ASCII_CELL - 1)
    except OSError:
        font = ImageFont.load_default()
    ramp = ASCII_RAMP
    last = len(ramp) - 1
    for row, y0 in enumerate(range(0, h, ASCII_CELL)):
        for col, x0 in enumerate(range(0, w, ASCII_CELL)):
            tile = y[y0 : y0 + ASCII_CELL, x0 : x0 + ASCII_CELL]
            if tile.size == 0:
                continue
            lum = float(tile.mean()) / 255.0
            ch = ramp[min(last, int(lum * last + 0.5))]
            if ch == " ":
                continue
            # Character comes from luminance. Color comes from the source cell.
            # A one-pixel stroke keeps that color visible on the near-black field.
            fill = _ascii_glyph_color(rgb[y0 : y0 + ASCII_CELL, x0 : x0 + ASCII_CELL], lum)
            draw.text((x0, y0 - 1), ch, font=font, fill=fill, stroke_width=1, stroke_fill=fill)
    return np.asarray(canvas, dtype=np.uint8)


def color_band_background(h: int, w: int, palette: dict[str, np.ndarray]) -> np.ndarray:
    bands = palette["bands"]
    out = np.zeros((h, w, 3), dtype=np.uint8)
    edges = [0.0, 0.38, 0.60, 0.80, 1.0]
    for i, color in enumerate(bands):
        y0 = int(h * edges[i])
        y1 = int(h * edges[i + 1])
        out[y0:y1] = np.clip(color, 0, 255).astype(np.uint8)
    return out


def _hip_row(alpha: np.ndarray, y_top: int, y_bot: int) -> int:
    """Place the hip guide on the pelvis, including inverted handstands."""
    body_h = max(1, y_bot - y_top)
    widths = (alpha > 0.45).sum(axis=1).astype(np.float32)
    def width_at(frac: float) -> float:
        y = int(np.clip(y_top + frac * body_h, 0, len(widths) - 1))
        return float(widths[max(0, y - 4) : y + 5].mean())

    # Handstand: feet are the narrow top; head and arms widen the lower body.
    # The extreme bottom can be narrow hands, so sample above the hands.
    inverted = width_at(0.78) > width_at(0.10) * 1.15
    if inverted:
        lo = y_top + int(0.34 * body_h)
        hi = y_top + int(0.58 * body_h)
        fallback = y_top + int(0.46 * body_h)
    else:
        lo = y_top + int(0.42 * body_h)
        hi = y_top + int(0.66 * body_h)
        fallback = y_top + int(0.54 * body_h)
    window = widths[lo:hi]
    if window.size == 0:
        return fallback
    # Pelvis is a local width peak; skip the feet/hands edges of the window.
    return lo + int(np.argmax(window))


def draw_dotted_guides(rgb: np.ndarray, alpha: np.ndarray) -> np.ndarray:
    """Figma-like dotted center line and a hip-height span."""
    img = Image.fromarray(rgb, mode="RGB")
    draw = ImageDraw.Draw(img)
    h, w = rgb.shape[:2]
    ys, xs = np.where(alpha > 0.45)
    if len(xs) == 0:
        return rgb
    cx = int(np.median(xs))
    y_top = int(ys.min())
    y_bot = int(ys.max())
    hip_y = _hip_row(alpha, y_top, y_bot)
    ink = (236, 240, 244)

    def dotted_vline(x: int, y0: int, y1: int) -> None:
        y = y0
        while y < y1:
            draw.ellipse((x - 1, y - 1, x + 1, y + 1), fill=ink)
            y += 7

    def dotted_hline(y: int, x0: int, x1: int) -> None:
        x = x0
        while x < x1:
            draw.ellipse((x - 1, y - 1, x + 1, y + 1), fill=ink)
            x += 7

    dotted_vline(cx, 8, h - 8)
    span = int(w * 0.36)
    dotted_hline(hip_y, max(8, cx - span), min(w - 8, cx + span))
    r = 5
    draw.ellipse((cx - r, hip_y - r, cx + r, hip_y + r), fill=(255, 255, 255))
    return np.asarray(img, dtype=np.uint8)


def ghost_layer(body: np.ndarray, alpha: np.ndarray, opacity: float, dx: int) -> tuple[np.ndarray, np.ndarray]:
    h, w = alpha.shape
    shifted_a = np.zeros_like(alpha)
    shifted_b = np.zeros_like(body)
    if dx >= 0:
        shifted_a[:, dx:] = alpha[:, : w - dx] if dx else alpha
        shifted_b[:, dx:] = body[:, : w - dx] if dx else body
    else:
        shifted_a[:, : w + dx] = alpha[:, -dx:]
        shifted_b[:, : w + dx] = body[:, -dx:]
    # Cool the ghost slightly so it reads as a lag, not a second live body.
    cool = shifted_b.astype(np.float32)
    cool[..., 0] *= 0.82
    cool[..., 2] = np.clip(cool[..., 2] * 1.08 + 12, 0, 255)
    return cool.astype(np.uint8), np.clip(shifted_a * opacity, 0.0, 1.0)


def render_clip(
    *,
    video: Path,
    title_slug: str,
    crest_sec: float,
    work: Path,
    out_dir: Path,
    session,
    setting: str,
) -> list[dict]:
    work.mkdir(parents=True, exist_ok=True)
    src_path = work / f"{title_slug}_src.jpg"
    if not src_path.exists():
        extract_frame(video, crest_sec, src_path)
    src = load_rgb(src_path)
    alpha = person_matte(src, session, work / f"{title_slug}_alpha.png")
    palette = scene_palette(src, alpha)
    graded = grade_body(src, alpha, palette)

    ghosts = []
    for i, lag in enumerate(GHOST_LAGS_SEC):
        t = max(0.05, crest_sec - lag)
        gpath = work / f"{title_slug}_ghost{i}.jpg"
        if not gpath.exists():
            extract_frame(video, t, gpath)
        grgb = load_rgb(gpath)
        galpha = person_matte(grgb, session, work / f"{title_slug}_ghost{i}_alpha.png")
        ghosts.append((grgb, galpha, int(12 + i * 10)))

    ascii_bg = ascii_background(src)
    bands_bg = color_band_background(src.shape[0], src.shape[1], palette)

    stills = {
        "source-crest": src,
        "ascii-natural": composite(ascii_bg, src, alpha),
        "ascii-graded": composite(ascii_bg, graded, alpha),
        "graded-ghosts": None,
        "color-bands": draw_dotted_guides(composite(bands_bg, graded, alpha), alpha),
    }

    scene = src.copy()
    # Oldest ghost first.
    for grgb, galpha, dx in reversed(ghosts):
        gbody, ga = ghost_layer(grgb, galpha, opacity=0.42 if dx < 20 else 0.28, dx=dx)
        scene = composite(scene, gbody, ga)
    stills["graded-ghosts"] = composite(scene, graded, alpha)

    written = []
    prefix = f"{setting}_{title_slug}"
    for treatment, image in stills.items():
        dest = out_dir / f"{prefix}_{treatment}.jpg"
        save_rgb(dest, image)
        written.append(
            {
                "path": str(dest),
                "clip": title_slug,
                "setting": setting,
                "treatment": treatment,
                "crest_sec": crest_sec,
            }
        )
    # Keep matte preview for QA, not part of the review set.
    matte_preview = composite(np.zeros_like(src), src, alpha)
    save_rgb(work / f"{title_slug}_matte.jpg", matte_preview)
    return written


CLIPS = [
    {
        "slug": "kylee-yoga-inversion-01",
        "title": "Kylee yoga inversion 01",
        "activity_id": "d3044aff-a1bb-48d9-b992-5148b56cd8ee",
        "video": "kylee-yoga-inversion-01.mp4",
        "crest_sec": 1.60,
        "setting": "outdoor",
    },
    {
        "slug": "kylee-yoga-inversion-2",
        "title": "Kylee yoga inversion 2",
        "activity_id": "68905ef8-5f60-4090-9c3f-aef4c98fadf7",
        "video": "kylee-yoga-inversion-2.mp4",
        "crest_sec": 16.70,
        "setting": "outdoor",
    },
    {
        "slug": "kylee-yoga-5-back",
        "title": "Kylee Yoga 5 back",
        "activity_id": "b4d3144b-2e24-44e9-a31d-e09267727a26",
        "video": "kylee-yoga-5-back.mov",
        "crest_sec": 11.60,
        "setting": "outdoor",
    },
    {
        "slug": "kylee-yoga-3-back",
        "title": "Kylee Yoga 3 back",
        "activity_id": "076f2852-eff6-4838-98c5-7aead37a7208",
        "video": "kylee-yoga-3-back.mov",
        "crest_sec": 13.00,
        "setting": "indoor",
    },
    {
        "slug": "kylee-yoga-4-back",
        "title": "Kylee yoga 4 back",
        "activity_id": "eb84ac63-84af-4b4f-9d2a-5118c64a61a2",
        "video": "kylee-yoga-4-back.mp4",
        "crest_sec": 4.00,
        "setting": "indoor",
    },
    {
        "slug": "kylee-yoga-03-side",
        "title": "Kylee Yoga 03 side",
        "activity_id": "4a805378-47ee-4392-8db3-4f150749afe6",
        "video": "kylee-yoga-03-side.mp4",
        "crest_sec": 21.60,
        "setting": "indoor",
    },
    {
        "slug": "kylee-yoga-04-side",
        "title": "Kylee Yoga 04 side",
        "activity_id": "02acb823-aceb-495a-bf08-e3ae35297e91",
        "video": "kylee-yoga-04-side.mp4",
        "crest_sec": 19.20,
        "setting": "indoor",
    },
]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--videos",
        type=Path,
        default=Path(".tmp/kylee-videos"),
    )
    parser.add_argument(
        "--work",
        type=Path,
        default=Path(".tmp/kylee-stills-work"),
    )
    parser.add_argument(
        "--out",
        type=Path,
        default=Path("/opt/cursor/artifacts/kylee-frost-stills"),
        help="Review stills folder. Falls back to .tmp if /opt/cursor is not writable.",
    )
    parser.add_argument("--only", nargs="*", default=None)
    parser.add_argument(
        "--setting",
        choices=("outdoor", "indoor", "all"),
        default="outdoor",
        help="Outdoor stills first. Indoor is a separate labeled pass.",
    )
    args = parser.parse_args()

    try:
        args.out.mkdir(parents=True, exist_ok=True)
        probe = args.out / ".write-test"
        probe.write_text("ok", encoding="utf-8")
        probe.unlink()
    except OSError:
        fallback = Path(
            ".tmp/kylee-frost-stills-indoor"
            if args.setting == "indoor"
            else ".tmp/kylee-frost-stills"
        )
        print(f"cannot write {args.out}; using {fallback}", flush=True)
        args.out = fallback
        args.out.mkdir(parents=True, exist_ok=True)
    session = new_session("u2net_human_seg")
    manifest = []
    for clip in CLIPS:
        if args.setting != "all" and clip["setting"] != args.setting:
            continue
        if args.only and clip["slug"] not in args.only:
            continue
        video = args.videos / clip["video"]
        if not video.exists():
            raise SystemExit(f"missing video {video}")
        print(f"render {clip['slug']} @ {clip['crest_sec']}s", flush=True)
        manifest.extend(
            render_clip(
                video=video,
                title_slug=clip["slug"],
                crest_sec=clip["crest_sec"],
                work=args.work,
                out_dir=args.out,
                session=session,
                setting=clip["setting"],
            )
        )
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"wrote {len(manifest)} stills to {args.out}")


if __name__ == "__main__":
    main()
