#!/usr/bin/env python3
"""Register a white-field HF skeleton plate onto a source person silhouette.

Estimates uniform scale + translation from person masks (source rembg matte vs
near-white radiograph threshold), then pastes onto a white canvas matching the
source plate size so joint overlays in source space can sit on top.
"""

from __future__ import annotations

import argparse
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Optional, Tuple

import numpy as np
from PIL import Image


@dataclass
class RegisterResult:
    scale: float
    tx: float
    ty: float
    src_cx: float
    src_cy: float
    src_hspan: float
    src_wspan: float
    hf_cx: float
    hf_cy: float
    hf_hspan: float
    hf_wspan: float
    method: str


def _to_rgb(img: Image.Image, size: Optional[Tuple[int, int]] = None) -> Image.Image:
    out = img.convert("RGB")
    if size is not None and out.size != size:
        out = out.resize(size, Image.Resampling.LANCZOS)
    return out


def mask_from_rgba_matte(rgba: Image.Image, thresh: int = 8) -> np.ndarray:
    a = np.asarray(rgba.convert("RGBA"))[:, :, 3]
    return a > thresh


def mask_from_white_field(rgb: Image.Image, white_thresh: int = 228) -> np.ndarray:
    """Person = not near-white (radiograph / HF skeleton field)."""
    arr = np.asarray(rgb.convert("RGB"), dtype=np.int16)
    near_white = (arr[:, :, 0] >= white_thresh) & (arr[:, :, 1] >= white_thresh) & (
        arr[:, :, 2] >= white_thresh
    )
    return ~near_white


def mask_stats(mask: np.ndarray, pct: Tuple[float, float] = (2.0, 98.0)):
    ys, xs = np.where(mask)
    if len(xs) < 50:
        raise ValueError("mask too small for registration")
    cx, cy = float(xs.mean()), float(ys.mean())
    y0, y1 = np.percentile(ys, pct)
    x0, x1 = np.percentile(xs, pct)
    return cx, cy, float(y1 - y0), float(x1 - x0)


def register_skeleton(
    source_rgb: Image.Image,
    skeleton_rgb: Image.Image,
    source_mask: Optional[np.ndarray] = None,
    scale_clamp: Tuple[float, float] = (0.72, 1.38),
    stature_weight: float = 0.75,
    canvas_rgb: Tuple[int, int, int] = (245, 245, 245),
) -> Tuple[Image.Image, RegisterResult]:
    """
    Scale+translate skeleton so its silhouette matches the source person.

    stature_weight: blend of height-span vs width-span for the scale estimate.
    """
    src = _to_rgb(source_rgb)
    w, h = src.size
    sk = _to_rgb(skeleton_rgb, (w, h))

    if source_mask is None:
        # fallback: crude non-blue / mid-luma person guess — prefer rembg matte
        arr = np.asarray(src, dtype=np.float32)
        lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
        blueish = (arr[:, :, 2] > arr[:, :, 0] + 15) & (arr[:, :, 2] > arr[:, :, 1] + 10)
        source_mask = (~blueish) & (lum > 25) & (lum < 245)
    else:
        if source_mask.shape[:2] != (h, w):
            mimg = Image.fromarray((source_mask.astype(np.uint8) * 255)).resize(
                (w, h), Image.Resampling.NEAREST
            )
            source_mask = np.asarray(mimg) > 127

    hf_mask = mask_from_white_field(sk)

    sx, sy, sh, sw = mask_stats(source_mask)
    hx, hy, hh, hw = mask_stats(hf_mask)

    s_h = sh / max(hh, 1.0)
    s_w = sw / max(hw, 1.0)
    scale = stature_weight * s_h + (1.0 - stature_weight) * s_w
    lo, hi = scale_clamp
    scale = float(np.clip(scale, lo, hi))

    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    sk_scaled = sk.resize((new_w, new_h), Image.Resampling.LANCZOS)
    # scaled centroid in scaled image coords
    hx_s, hy_s = hx * scale, hy * scale
    # paste so scaled centroid lands on source centroid
    left = int(round(sx - hx_s))
    top = int(round(sy - hy_s))

    canvas = Image.new("RGB", (w, h), canvas_rgb)
    canvas.paste(sk_scaled, (left, top))

    meta = RegisterResult(
        scale=round(scale, 4),
        tx=float(left),
        ty=float(top),
        src_cx=sx,
        src_cy=sy,
        src_hspan=sh,
        src_wspan=sw,
        hf_cx=hx,
        hf_cy=hy,
        hf_hspan=hh,
        hf_wspan=hw,
        method=f"stature{stature_weight:.2f}+white_field",
    )
    return canvas, meta


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--source", "-s", type=Path, required=True, help="Source clean RGB")
    p.add_argument("--skeleton", "-k", type=Path, required=True, help="HF skeleton RGB")
    p.add_argument("--mask", "-m", type=Path, default=None, help="Source RGBA/L matte")
    p.add_argument("-o", type=Path, required=True, help="Registered skeleton out PNG")
    p.add_argument("--meta", type=Path, default=None, help="Optional JSON meta out")
    args = p.parse_args(argv)

    src = Image.open(args.source)
    sk = Image.open(args.skeleton)
    mask = None
    if args.mask is not None:
        m = Image.open(args.mask)
        if m.mode == "RGBA":
            mask = mask_from_rgba_matte(m)
        else:
            mask = np.asarray(m.convert("L")) > 8

    out, meta = register_skeleton(src, sk, source_mask=mask)
    args.o.parent.mkdir(parents=True, exist_ok=True)
    out.save(args.o)
    if args.meta is not None:
        args.meta.parent.mkdir(parents=True, exist_ok=True)
        args.meta.write_text(json.dumps(asdict(meta), indent=2))
    print(json.dumps(asdict(meta)))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
