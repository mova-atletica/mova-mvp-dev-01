#!/usr/bin/env python3
"""Pose-accurate Vitruvian circle / square / axes (optional degrees) overlay."""

from __future__ import annotations

import argparse
import math
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image, ImageDraw, ImageFont

from io_utils import (
    load_pose_document,
    load_pose_frame,
    load_rgba,
    pose_video_size,
    save_rgba,
    scale_keypoints_to_plate,
)

KEYPOINT_INDEX = {
    "nose": 0,
    "left_eye": 1,
    "right_eye": 2,
    "left_ear": 3,
    "right_ear": 4,
    "left_shoulder": 5,
    "right_shoulder": 6,
    "left_elbow": 7,
    "right_elbow": 8,
    "left_wrist": 9,
    "right_wrist": 10,
    "left_hip": 11,
    "right_hip": 12,
    "left_knee": 13,
    "right_knee": 14,
    "left_ankle": 15,
    "right_ankle": 16,
}

Point = Tuple[float, float]


def _valid(kp: Optional[Dict[str, Any]], min_score: float = 0.25) -> bool:
    if not kp:
        return False
    score = kp.get("score", kp.get("confidence", 1.0))
    return score is None or float(score) >= min_score


def get_kp(keypoints: List[Dict[str, Any]], name: str) -> Optional[Dict[str, Any]]:
    for kp in keypoints:
        if kp.get("name") == name and _valid(kp):
            return kp
    idx = KEYPOINT_INDEX.get(name)
    if idx is not None and idx < len(keypoints):
        kp = keypoints[idx]
        if _valid(kp):
            return kp
    return None


def mid(a: Dict[str, Any], b: Dict[str, Any]) -> Point:
    return ((float(a["x"]) + float(b["x"])) / 2.0, (float(a["y"]) + float(b["y"])) / 2.0)


def body_center(keypoints: List[Dict[str, Any]]) -> Optional[Point]:
    ls, rs = get_kp(keypoints, "left_shoulder"), get_kp(keypoints, "right_shoulder")
    lh, rh = get_kp(keypoints, "left_hip"), get_kp(keypoints, "right_hip")
    shoulder_mid = mid(ls, rs) if ls and rs else None
    hip_mid = mid(lh, rh) if lh and rh else None
    if shoulder_mid and hip_mid:
        return ((shoulder_mid[0] + hip_mid[0]) / 2.0, (shoulder_mid[1] + hip_mid[1]) / 2.0)
    return hip_mid or shoulder_mid


def estimate_radius(keypoints: List[Dict[str, Any]], center: Point) -> float:
    """
    Classical Vitruvian circle: radius reaches the extremities (hands + feet).

    COCO has wrists/ankles (not fingertips/toes), so we take max distance from
    center to wrists and ankles. With arms overhead, ankles usually set the
    radius and wrists sit slightly inside — Leonardo's circle pose has arms
    spread so both land on the circumference.
    """
    cx, cy = center
    candidates: List[float] = []

    for name in ("left_ankle", "right_ankle", "left_wrist", "right_wrist"):
        kp = get_kp(keypoints, name)
        if kp:
            candidates.append(math.hypot(float(kp["x"]) - cx, float(kp["y"]) - cy))

    if not candidates:
        return 200.0
    # Tiny pad so strokes sit just outside joint dots
    return max(candidates) * 1.02


def center_from_mask(mask: Image.Image) -> Tuple[Point, float]:
    """Fallback: centroid + max extent from alpha/L mask."""
    import numpy as np

    arr = np.array(mask.convert("L"))
    ys, xs = np.where(arr > 32)
    if len(xs) == 0:
        w, h = mask.size
        return (w / 2.0, h / 2.0), min(w, h) * 0.35
    cx, cy = float(xs.mean()), float(ys.mean())
    radius = float(np.sqrt(((xs - cx) ** 2 + (ys - cy) ** 2).max()))
    return (cx, cy), radius * 1.02


def joint_angle_deg(a: Point, b: Point, c: Point) -> float:
    """Interior angle at b for points a–b–c."""
    bax, bay = a[0] - b[0], a[1] - b[1]
    bcx, bcy = c[0] - b[0], c[1] - b[1]
    ang = math.atan2(bay, bax) - math.atan2(bcy, bcx)
    deg = abs(math.degrees(ang))
    if deg > 180:
        deg = 360 - deg
    return deg


def draw_vitruvian(
    base: Image.Image,
    center: Point,
    radius: float,
    keypoints: Optional[List[Dict[str, Any]]] = None,
    color: Tuple[int, int, int, int] = (40, 28, 18, 210),
    line_width: int = 3,
    show_degrees: bool = True,
) -> Image.Image:
    out = base.convert("RGBA")
    overlay = Image.new("RGBA", out.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    cx, cy = center
    r = radius

    # Circle + square only (no center crosshairs)
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], outline=color, width=line_width)
    draw.rectangle([cx - r, cy - r, cx + r, cy + r], outline=color, width=line_width)

    if keypoints and show_degrees:
        # Left / right shoulder angles: hip–shoulder–elbow or elbow–shoulder–wrist
        try:
            font = ImageFont.load_default()
        except Exception:
            font = None
        for side in ("left", "right"):
            hip = get_kp(keypoints, f"{side}_hip")
            sh = get_kp(keypoints, f"{side}_shoulder")
            el = get_kp(keypoints, f"{side}_elbow")
            wr = get_kp(keypoints, f"{side}_wrist")
            if sh and el and wr:
                a = joint_angle_deg(
                    (float(el["x"]), float(el["y"])),
                    (float(sh["x"]), float(sh["y"])),
                    (float(wr["x"]), float(wr["y"])),
                )
                # Arc wedge near shoulder
                arc_r = r * 0.18
                sx, sy = float(sh["x"]), float(sh["y"])
                draw.arc(
                    [sx - arc_r, sy - arc_r, sx + arc_r, sy + arc_r],
                    start=0,
                    end=int(a),
                    fill=color,
                    width=line_width,
                )
                label = f"{a:.0f}°"
                draw.text((sx + 8, sy - 18), label, fill=color, font=font)
            elif hip and sh and el:
                a = joint_angle_deg(
                    (float(hip["x"]), float(hip["y"])),
                    (float(sh["x"]), float(sh["y"])),
                    (float(el["x"]), float(el["y"])),
                )
                sx, sy = float(sh["x"]), float(sh["y"])
                draw.text((sx + 8, sy - 18), f"{a:.0f}°", fill=color, font=font)

    return Image.alpha_composite(out, overlay)


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--plate", "-p", type=Path, required=True, help="Background still (source or parchment)")
    p.add_argument("--output", "-o", type=Path, required=True)
    p.add_argument("--pose", type=Path, default=None, help="COCO-17 pose JSON for this frame")
    p.add_argument("--pose-frame", type=int, default=None, help="Index inside multi-frame pose JSON")
    p.add_argument("--mask", type=Path, default=None, help="Fallback matte/mask if no pose")
    p.add_argument("--no-degrees", action="store_true")
    p.add_argument("--line-width", type=int, default=3)
    args = p.parse_args(argv)

    plate = load_rgba(args.plate)
    plate_w, plate_h = plate.size
    keypoints = None
    center: Optional[Point] = None
    radius: Optional[float] = None
    sx = sy = 1.0

    if args.pose:
        doc = load_pose_document(args.pose)
        pose_w, pose_h = pose_video_size(doc)
        keypoints = load_pose_frame(args.pose, args.pose_frame)
        keypoints, sx, sy = scale_keypoints_to_plate(
            keypoints, pose_w, pose_h, plate_w, plate_h
        )
        center = body_center(keypoints)
        if center:
            radius = estimate_radius(keypoints, center)

    if center is None or radius is None:
        if args.mask is None:
            raise SystemExit("Need --pose (with usable keypoints) or --mask for center/radius")
        center, radius = center_from_mask(load_rgba(args.mask))

    # Thicken strokes a bit when upscaling from 1080→2160-class plates
    line_width = args.line_width
    if max(sx, sy) > 1.01:
        line_width = max(line_width, int(round(args.line_width * max(sx, sy))))

    out = draw_vitruvian(
        plate,
        center,
        radius,
        keypoints=keypoints,
        line_width=line_width,
        show_degrees=not args.no_degrees,
    )
    save_rgba(out, args.output)
    print(
        f"Wrote {args.output}  center=({center[0]:.1f},{center[1]:.1f}) "
        f"r={radius:.1f}  scale=({sx:.3f},{sy:.3f}) plate={plate_w}x{plate_h}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
