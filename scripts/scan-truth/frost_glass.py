#!/usr/bin/env python3
"""Offline frost-glass cutout + color-split ghost stacks (no HF).

Refs: frosted field + sharp rectangular window, thin border, reticle, sparse text;
optional cyan/orange lagged matte ghosts with motion streak.
"""

from __future__ import annotations

import argparse
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps


def frost_field(
    src: Image.Image,
    blur: float = 28.0,
    desat: float = 0.85,
    grain: float = 12.0,
    mono: bool = False,
) -> Image.Image:
    im = src.convert("RGB")
    if mono:
        im = ImageOps.grayscale(im).convert("RGB")
    blurred = im.filter(ImageFilter.GaussianBlur(radius=blur))
    if desat > 0 and not mono:
        g = ImageOps.grayscale(blurred).convert("RGB")
        blurred = Image.blend(blurred, g, desat)
    arr = np.asarray(blurred).astype(np.float32)
    rng = np.random.default_rng(7)
    arr = np.clip(arr + rng.normal(0, grain, arr.shape), 0, 255)
    return Image.fromarray(arr.astype(np.uint8))


# Roboto family only. Prefer installed Roboto; fall back to Helvetica.
_TYPEFACE_PATHS = {
    "roboto-light": [
        "/Library/Fonts/Roboto-Light.ttf",
        "/System/Library/Fonts/Supplemental/Roboto-Light.ttf",
    ],
    "roboto": [
        "/Library/Fonts/Roboto-Regular.ttf",
        "/System/Library/Fonts/Supplemental/Roboto-Regular.ttf",
        "/Library/Fonts/Roboto.ttf",
    ],
    "roboto-medium": [
        "/Library/Fonts/Roboto-Medium.ttf",
        "/System/Library/Fonts/Supplemental/Roboto-Medium.ttf",
    ],
    "roboto-bold": [
        "/Library/Fonts/Roboto-Bold.ttf",
        "/System/Library/Fonts/Supplemental/Roboto-Bold.ttf",
    ],
    "roboto-black": [
        "/Library/Fonts/Roboto-Black.ttf",
        "/System/Library/Fonts/Supplemental/Roboto-Black.ttf",
    ],
    "roboto-mono": [
        "/Library/Fonts/RobotoMono-Regular.ttf",
        "/Library/Fonts/Roboto Mono.ttf",
    ],
    "roboto-mono-bold": [
        "/Library/Fonts/RobotoMono-Bold.ttf",
        "/Library/Fonts/Roboto Mono Bold.ttf",
    ],
}
_FALLBACK_FONTS = [
    "/System/Library/Fonts/Helvetica.ttc",
    "/Library/Fonts/Arial.ttf",
]


def _load_font(typeface: str, size: int) -> ImageFont.ImageFont:
    paths = list(_TYPEFACE_PATHS.get(typeface) or _TYPEFACE_PATHS["roboto"])
    paths.extend(_FALLBACK_FONTS)
    for p in paths:
        try:
            return ImageFont.truetype(p, size=max(8, int(size)))
        except OSError:
            continue
    return ImageFont.load_default()


def _normalize_bleed(raw: object) -> List[str]:
    """Accept edge list or legacy single string (none|left|right|left-right|top|bottom)."""
    allowed = {"left", "right", "top", "bottom"}
    if isinstance(raw, (list, tuple)):
        return [str(e) for e in raw if str(e) in allowed]
    if not isinstance(raw, str) or not raw or raw == "none":
        return []
    if raw == "left-right":
        return ["left", "right"]
    if raw in allowed:
        return [raw]
    return []


def _bleed_extents(
    edges: Sequence[str],
    bleed_px: int,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    w: int,
    h: int,
    *,
    full_body: bool,
) -> Tuple[int, int, int, int]:
    """Match web addBleedExtensions: bleedPx caps; full_body + px0 → frame edge."""
    open_edges = set(edges)
    px = max(0, int(bleed_px))
    right_avail = max(0, w - x1)
    left_avail = max(0, x0)
    bottom_avail = max(0, h - y1)
    top_avail = max(0, y0)

    def _ext(name: str, avail: int) -> int:
        if name not in open_edges:
            return 0
        if px > 0:
            return min(px, avail)
        return avail if full_body else 0

    return (
        _ext("right", right_avail),
        _ext("left", left_avail),
        _ext("bottom", bottom_avail),
        _ext("top", top_avail),
    )


def _bleed_band_rects(
    right_ext: int,
    left_ext: int,
    bottom_ext: int,
    top_ext: int,
    x0: int,
    y0: int,
    x1: int,
    y1: int,
    w: int,
    h: int,
    *,
    overlap: int = 0,
) -> List[Tuple[int, int, int, int]]:
    """Edge strips outside the peek, expanded into open corners."""
    bands: List[Tuple[int, int, int, int]] = []
    if right_ext > 0 and y1 > y0:
        bands.append(
            (
                max(0, x1 - overlap),
                max(0, y0 - top_ext),
                min(w, x1 + right_ext),
                min(h, y1 + bottom_ext),
            )
        )
    if left_ext > 0 and y1 > y0:
        bands.append(
            (
                max(0, x0 - left_ext),
                max(0, y0 - top_ext),
                min(w, x0 + overlap),
                min(h, y1 + bottom_ext),
            )
        )
    if bottom_ext > 0 and x1 > x0:
        bands.append(
            (
                max(0, x0 - left_ext),
                max(0, y1 - overlap),
                min(w, x1 + right_ext),
                min(h, y1 + bottom_ext),
            )
        )
    if top_ext > 0 and x1 > x0:
        bands.append(
            (
                max(0, x0 - left_ext),
                max(0, y0 - top_ext),
                min(w, x1 + right_ext),
                min(h, y0 + overlap),
            )
        )
    return [(a, b, c, d) for a, b, c, d in bands if c > a and d > b]


def _composite_clipped_rgba(
    base: Image.Image,
    body: Image.Image,
    regions: Sequence[Tuple[int, int, int, int]],
) -> Image.Image:
    """Alpha-composite body into base only inside the given rect regions."""
    if not regions:
        return base
    w, h = base.size
    spill = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    body_rgba = body.convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
    for band in regions:
        crop = body_rgba.crop(band)
        spill.paste(crop, (band[0], band[1]), crop)
    return Image.alpha_composite(base.convert("RGBA"), spill).convert("RGB")


def glass_cutout(
    sharp: Image.Image,
    frost: Optional[Image.Image] = None,
    rect: Optional[Tuple[int, int, int, int]] = None,
    border: int = 2,
    reticle: bool = True,
    texts: Optional[Sequence] = None,
    mono_frost: bool = True,
    blur: float = 32.0,
    bleed: object = None,
    bleed_px: int = 0,
    matte: Optional[Image.Image] = None,
    # Prebuilt RGBA spill (e.g. ghost trails); overrides matte-masked sharp.
    spill_rgba: Optional[Image.Image] = None,
) -> Image.Image:
    """Sharp rect window over frosted field; matte body over peek∪bleed (web parity)."""
    sharp = sharp.convert("RGB")
    w, h = sharp.size
    if frost is None:
        frost = frost_field(sharp, blur=blur, mono=mono_frost)
    else:
        frost = frost.convert("RGB").resize((w, h), Image.Resampling.LANCZOS)

    if rect is None:
        # default vertical strip over upper body / face band
        rw, rh = int(w * 0.28), int(h * 0.42)
        rx = int(w * 0.52)
        ry = int(h * 0.12)
        rect = (rx, ry, rx + rw, ry + rh)
    x0, y0, x1, y1 = rect
    x0, y0 = max(0, x0), max(0, y0)
    x1, y1 = min(w, x1), min(h, y1)
    border_w = max(1, int(border))

    # 1) Sharp peek window
    out = frost.copy()
    out.paste(sharp.crop((x0, y0, x1, y1)), (x0, y0))

    edges = _normalize_bleed(bleed)
    has_matte_body = matte is not None or spill_rgba is not None
    # Web: bleeding = edges active && (bleedPx > 0 || matte0)
    bleeding = bool(edges) and (int(bleed_px) > 0 or has_matte_body)

    # 2) No-matte spill UNDER chrome (rectangular plate must not cover the frame)
    if bleeding and not has_matte_body and int(bleed_px) > 0:
        right_ext, left_ext, bottom_ext, top_ext = _bleed_extents(
            edges, bleed_px, x0, y0, x1, y1, w, h, full_body=False
        )
        overlap = border_w + 1
        bands = _bleed_band_rects(
            right_ext,
            left_ext,
            bottom_ext,
            top_ext,
            x0,
            y0,
            x1,
            y1,
            w,
            h,
            overlap=overlap,
        )
        if bands:
            body = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            body.paste(sharp.convert("RGB"), (0, 0))
            out = _composite_clipped_rgba(out, body, bands)

    # 3) Chrome under the body — full box stroke on all sides
    draw = ImageDraw.Draw(out)
    for i in range(border_w):
        draw.rectangle([x0 - i, y0 - i, x1 + i - 1, y1 + i - 1], outline=(255, 255, 255))

    if reticle:
        cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
        arm = max(8, (x1 - x0) // 18)
        draw.line([(cx - arm, cy), (cx + arm, cy)], fill=(255, 255, 255), width=2)
        draw.line([(cx, cy - arm), (cx, cy + arm)], fill=(255, 255, 255), width=2)

    # 4) Matte / ghost body ON TOP of chrome — peek (expanded) ∪ bleed
    if has_matte_body:
        if spill_rgba is not None:
            body = spill_rgba.convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
        else:
            m = matte.convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)  # type: ignore[union-attr]
            alpha = m.split()[-1]
            body = Image.new("RGBA", (w, h), (0, 0, 0, 0))
            body.paste(sharp.convert("RGB"), (0, 0), alpha)

        regions: List[Tuple[int, int, int, int]] = [
            (
                max(0, x0 - border_w),
                max(0, y0 - border_w),
                min(w, x1 + border_w),
                min(h, y1 + border_w),
            )
        ]
        if bleeding:
            right_ext, left_ext, bottom_ext, top_ext = _bleed_extents(
                edges, bleed_px, x0, y0, x1, y1, w, h, full_body=True
            )
            # Web fullBody bleed rects start at the peek edge (no inward overlap);
            # peek interior is already covered by the expanded peek region above.
            regions.extend(
                _bleed_band_rects(
                    right_ext,
                    left_ext,
                    bottom_ext,
                    top_ext,
                    x0,
                    y0,
                    x1,
                    y1,
                    w,
                    h,
                    overlap=0,
                )
            )
        out = _composite_clipped_rgba(out, body, regions)
        draw = ImageDraw.Draw(out)

    if texts:
        for item in texts:
            # Support legacy (label, (x, y)) tuples and rich dicts
            if isinstance(item, dict):
                label = str(item.get("text") or "")
                tx = int(item.get("x") or 0)
                ty = int(item.get("y") or 0)
                size = int(item.get("sizePx") or 22)
                face = str(item.get("typeface") or "roboto")
                color = _parse_hex_color(str(item.get("color") or "#ffffff"))
            else:
                label, (tx, ty) = item  # type: ignore
                size, face = 22, "roboto"
                color = (255, 255, 255)
            if not label:
                continue
            font = _load_font(face, size)
            line_h = int(size * 1.25)
            y = ty
            for line in label.split("\n"):
                draw.text((tx, y), line, fill=color, font=font)
                y += line_h

    return out


def _parse_hex_color(s: str) -> Tuple[int, int, int]:
    s = s.strip().lstrip("#")
    if len(s) == 3:
        s = "".join(ch * 2 for ch in s)
    if len(s) != 6:
        return (255, 255, 255)
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return (255, 255, 255)


def tint_rgba(rgba: Image.Image, rgb: Tuple[int, int, int], strength: float = 0.65) -> Image.Image:
    arr = np.asarray(rgba.convert("RGBA")).astype(np.float32)
    a = arr[:, :, 3:4] / 255.0
    color = np.array(rgb, dtype=np.float32)
    rgb_a = arr[:, :, :3]
    mixed = (1 - strength) * rgb_a + strength * color
    arr[:, :, :3] = np.where(a > 0.05, mixed, rgb_a)
    return Image.fromarray(arr.astype(np.uint8), "RGBA")


def color_split_ghost(
    plate: Image.Image,
    mattes: Sequence[Image.Image],
    offsets: Sequence[Tuple[int, int]],
    opacities: Optional[Sequence[float]] = None,
    cyan: Tuple[int, int, int] = (80, 200, 230),
    orange: Tuple[int, int, int] = (255, 140, 60),
    tint_strength: float = 0.7,
    include_now: bool = True,
    include_streak: bool = True,
) -> Image.Image:
    """Clean plate + lagged ghost mattes.

    Behind/glass path: include_now + streak (full ghost plate).
    Peek path (web parity): trails only — include_now=False, include_streak=False
    so the current plate stays natural under the echoes.
    """
    base = plate.convert("RGBA")
    w, h = base.size
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    n = len(mattes)
    if opacities is None:
        opacities = [0.25 + 0.45 * (i / max(n - 1, 1)) for i in range(n)]
    mid = n / 2
    strength = float(max(0.0, min(1.0, tint_strength)))
    for i, (matte, (dx, dy), op) in enumerate(zip(mattes, offsets, opacities)):
        # Skip "now" (lag 0 / last entry) for trail pass
        if i == n - 1:
            continue
        m = matte.convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
        tinted = tint_rgba(m, cyan if i < mid else orange, strength)
        a = np.array(tinted, dtype=np.uint8, copy=True)
        a[:, :, 3] = (a[:, :, 3].astype(np.float32) * op).astype(np.uint8)
        tinted = Image.fromarray(a, "RGBA")
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        layer.paste(tinted, (dx, dy), tinted)
        canvas = Image.alpha_composite(canvas, layer)
    if include_streak and mattes:
        streak = mattes[-1].convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
        box = (0, int(h * 0.78), w, h)
        strip = streak.crop(box).filter(ImageFilter.GaussianBlur(radius=18))
        strip = tint_rgba(strip, orange, min(0.5, strength) if strength > 0 else 0.0)
        a = np.array(strip, dtype=np.uint8, copy=True)
        a[:, :, 3] = (a[:, :, 3].astype(np.float32) * 0.55).astype(np.uint8)
        strip = Image.fromarray(a, "RGBA")
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        layer.paste(strip, (0, box[1]), strip)
        canvas = Image.alpha_composite(canvas, layer)
    out = Image.alpha_composite(base, canvas)
    if include_now and mattes:
        now = mattes[-1].convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
        out = Image.alpha_composite(out, now)
    return out.convert("RGB")


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)

    c = sub.add_parser("cutout")
    c.add_argument("-i", type=Path, required=True)
    c.add_argument("-o", type=Path, required=True)
    c.add_argument("--blur", type=float, default=32)
    c.add_argument("--mono", action="store_true", default=True)
    c.add_argument("--rect", type=str, default=None, help="x0,y0,x1,y1")

    args = p.parse_args(argv)
    if args.cmd == "cutout":
        rect = None
        if args.rect:
            rect = tuple(int(x) for x in args.rect.split(","))  # type: ignore
        img = Image.open(args.i)
        texts = [
            ("scan", (48, 120)),
            ("truth", (48, 150)),
            ("mova", (48, int(img.size[1] * 0.88))),
        ]
        out = glass_cutout(img, rect=rect, blur=args.blur, texts=texts, mono_frost=True)
        args.o.parent.mkdir(parents=True, exist_ok=True)
        out.save(args.o)
        print(args.o)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
