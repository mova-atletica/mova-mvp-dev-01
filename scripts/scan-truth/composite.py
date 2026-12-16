#!/usr/bin/env python3
"""Composite plate + optional ghost still + Vitruvian overlay → final PNG."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import List, Optional, Tuple

from PIL import Image

from io_utils import (
    alpha_composite_layers,
    load_pose_document,
    load_pose_frame,
    load_rgba,
    pose_video_size,
    save_rgba,
    scale_keypoints_to_plate,
)
from vitruvian_geometry import body_center, center_from_mask, draw_vitruvian, estimate_radius


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--plate", type=Path, required=True)
    p.add_argument("--output", "-o", type=Path, required=True)
    p.add_argument("--ghost", type=Path, default=None, help="Prebuilt ghost/echo still (RGBA or RGB)")
    p.add_argument("--ghost-opacity", type=float, default=1.0)
    p.add_argument("--matte", type=Path, default=None, help="Current-frame RGBA cutout on top")
    p.add_argument("--matte-opacity", type=float, default=1.0)
    p.add_argument("--pose", type=Path, default=None)
    p.add_argument("--pose-frame", type=int, default=None)
    p.add_argument("--mask", type=Path, default=None, help="Mask/matte for Vitruvian fallback center")
    p.add_argument("--vitruvian", action="store_true", help="Draw Vitruvian geometry")
    p.add_argument("--no-degrees", action="store_true")
    p.add_argument("--annotations", type=Path, default=None, help="Optional Mova overlay still (RGBA preferred)")
    p.add_argument("--annotations-opacity", type=float, default=1.0)
    args = p.parse_args(argv)

    base = load_rgba(args.plate).convert("RGBA")
    layers: List[Tuple[Image.Image, float]] = []

    if args.ghost:
        layers.append((load_rgba(args.ghost), args.ghost_opacity))
    if args.matte:
        layers.append((load_rgba(args.matte), args.matte_opacity))

    out = alpha_composite_layers(base, layers)

    if args.vitruvian:
        keypoints = None
        if args.pose:
            doc = load_pose_document(args.pose)
            pose_w, pose_h = pose_video_size(doc)
            keypoints = load_pose_frame(args.pose, args.pose_frame)
            keypoints, _, _ = scale_keypoints_to_plate(
                keypoints, pose_w, pose_h, out.size[0], out.size[1]
            )
        center = body_center(keypoints) if keypoints else None
        radius = estimate_radius(keypoints, center) if keypoints and center else None
        if center is None or radius is None:
            mask_path = args.mask or args.matte
            if mask_path is None:
                raise SystemExit("--vitruvian needs --pose or --mask/--matte")
            center, radius = center_from_mask(load_rgba(mask_path))
        out = draw_vitruvian(
            out,
            center,
            radius,
            keypoints=keypoints,
            show_degrees=not args.no_degrees,
        )

    if args.annotations:
        out = alpha_composite_layers(out, [(load_rgba(args.annotations), args.annotations_opacity)])

    save_rgba(out, args.output)
    print(f"Wrote {args.output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
