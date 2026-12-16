#!/usr/bin/env python3
"""Draw Mova overlays from pose JSON + visualConfig (no video keying).

Mirrors Remotion PoseOverlayCanvas / account skeleton + mobility-geometry:
bones, joints, axes, shoulder arcs. Outputs RGBA overlay or composited plate.
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from PIL import Image, ImageDraw

from io_utils import (
    load_pose_document,
    load_pose_frame,
    pose_video_size,
    scale_keypoints_to_plate,
    video_frame_to_pose_index,
)

CONF_MIN = 0.3
KP_NAME = {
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


def effect(cfg: dict, eid: str) -> Optional[dict]:
    for e in cfg.get("effects") or []:
        if e.get("id") == eid and e.get("enabled", True):
            return e
    return None


def kp_xy(keypoints: List[dict], idx_or_name) -> Optional[Tuple[float, float]]:
    if isinstance(idx_or_name, str):
        if idx_or_name == "shoulder_mid":
            a, b = kp_xy(keypoints, 5), kp_xy(keypoints, 6)
            if a and b:
                return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            return a or b
        if idx_or_name == "hip_mid":
            a, b = kp_xy(keypoints, 11), kp_xy(keypoints, 12)
            if a and b:
                return ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            return a or b
        idx = KP_NAME.get(idx_or_name)
        if idx is None:
            return None
    else:
        idx = int(idx_or_name)
    if idx < 0 or idx >= len(keypoints):
        return None
    k = keypoints[idx]
    if not k or float(k.get("score", k.get("confidence", 0)) or 0) <= CONF_MIN:
        return None
    return float(k["x"]), float(k["y"])


def _dash(draw: ImageDraw.ImageDraw, style: str):
    # Pillow line dash via custom segments
    return style  # handled in stroke helper


def stroke_line(
    draw: ImageDraw.ImageDraw,
    a: Tuple[float, float],
    b: Tuple[float, float],
    fill,
    width: int,
    style: str = "solid",
):
    if style == "solid":
        draw.line([a, b], fill=fill, width=width)
        return
    x0, y0 = a
    x1, y1 = b
    dx, dy = x1 - x0, y1 - y0
    length = math.hypot(dx, dy) or 1.0
    ux, uy = dx / length, dy / length
    if style == "dashed":
        on, off = 14, 10
    else:  # dotted
        on, off = 2, 10
    t = 0.0
    drawing = True
    while t < length:
        seg = on if drawing else off
        t2 = min(length, t + seg)
        if drawing:
            p0 = (x0 + ux * t, y0 + uy * t)
            p1 = (x0 + ux * t2, y0 + uy * t2)
            draw.line([p0, p1], fill=fill, width=width)
        t = t2
        drawing = not drawing


def hex_rgba(color: str, alpha: int = 255) -> Tuple[int, int, int, int]:
    c = color.lstrip("#")
    if len(c) == 6:
        r, g, b = int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)
        return (r, g, b, alpha)
    return (0, 255, 0, alpha)


def draw_overlay_rgba(
    size: Tuple[int, int],
    keypoints: List[dict],
    visual_config: dict,
) -> Image.Image:
    """Transparent RGBA overlay matching visualConfig skeleton + mobility."""
    w, h = size
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(layer)

    sk = effect(visual_config, "skeleton-overlay")
    if sk:
        cfg = sk.get("config") or {}
        bone_color = hex_rgba(cfg.get("boneColor") or "#00ff9d")
        joint_color = hex_rgba(cfg.get("jointColor") or "#00ff00")
        bone_w = int(cfg.get("boneWeight") or 2)
        joint_r = int(cfg.get("jointSize") or 4)
        style = cfg.get("boneLineStyle") or "solid"
        selected_bones = cfg.get("selectedBones")
        selected_joints = cfg.get("selectedJoints")
        if cfg.get("showBones", True):
            pairs = []
            if selected_bones:
                for key in selected_bones:
                    a, b = key.split("-")
                    pairs.append((int(a), int(b)))
            else:
                pairs = [
                    (5, 7), (7, 9), (6, 8), (8, 10),
                    (11, 13), (13, 15), (12, 14), (14, 16),
                    (5, 6), (11, 12), (5, 11), (6, 12),
                ]
            for i, j in pairs:
                a, b = kp_xy(keypoints, i), kp_xy(keypoints, j)
                if a and b:
                    stroke_line(draw, a, b, bone_color, bone_w, style)
        if cfg.get("showJoints", True):
            indices = selected_joints if selected_joints is not None else range(17)
            for i in indices:
                p = kp_xy(keypoints, int(i))
                if p:
                    x, y = p
                    draw.ellipse(
                        [x - joint_r, y - joint_r, x + joint_r, y + joint_r],
                        fill=joint_color,
                    )

    mob = effect(visual_config, "mobility-geometry")
    if mob:
        cfg = mob.get("config") or {}
        for axis in cfg.get("mobilityGeometryAxes") or []:
            target = axis.get("target") or "left_hip"
            p = kp_xy(keypoints, target)
            if not p:
                continue
            color = hex_rgba(axis.get("color") or "#ffffff", int(255 * float(axis.get("opacity", 1))))
            half = float(axis.get("lineLength") or 400) / 2.0
            lw = max(1, int(axis.get("lineWidth") or 1))
            style = axis.get("lineStyle") or "solid"
            orient = axis.get("orient") or "vertical"
            if orient == "horizontal":
                a, b = (p[0] - half, p[1]), (p[0] + half, p[1])
            else:
                a, b = (p[0], p[1] - half), (p[0], p[1] + half)
            stroke_line(draw, a, b, color, lw, style)
            if axis.get("capStyle") == "tick":
                tick = 12
                if orient == "horizontal":
                    for end in (a, b):
                        stroke_line(draw, (end[0], end[1] - tick), (end[0], end[1] + tick), color, lw, "solid")
                else:
                    for end in (a, b):
                        stroke_line(draw, (end[0] - tick, end[1]), (end[0] + tick, end[1]), color, lw, "solid")

        for arc in cfg.get("mobilityGeometryArcs") or []:
            joint = arc.get("joint") or "left_shoulder"
            p = kp_xy(keypoints, joint)
            if not p:
                continue
            # elbow for arc orientation
            elbow_name = "left_elbow" if "left" in joint else "right_elbow"
            hip_name = "left_hip" if "left" in joint else "right_hip"
            el, hip = kp_xy(keypoints, elbow_name), kp_xy(keypoints, hip_name)
            r = float(arc.get("arcRadius") or 40)
            color = hex_rgba(arc.get("color") or "#ffffff", int(255 * float(arc.get("opacity", 1))))
            lw = max(1, int(arc.get("lineWidth") or 1))
            # approximate mobility fan: from hip→shoulder direction to shoulder→elbow
            bbox = [p[0] - r, p[1] - r, p[0] + r, p[1] + r]
            if hip and el:
                a0 = math.degrees(math.atan2(hip[1] - p[1], hip[0] - p[0]))
                a1 = math.degrees(math.atan2(el[1] - p[1], el[0] - p[0]))
                # Pillow arcs: start/end in degrees, 0=east, CCW — use pieslice outline via arc
                start, end = a0, a1
                # normalize span
                span = (end - start) % 360
                if span > 180:
                    start, end = end, start
                draw.arc(bbox, start=start, end=end, fill=color, width=lw)
            else:
                draw.arc(bbox, start=0, end=270, fill=color, width=lw)

    return layer


def composite_plate(plate: Image.Image, overlay: Image.Image) -> Image.Image:
    base = plate.convert("RGBA")
    ov = overlay.convert("RGBA")
    if ov.size != base.size:
        ov = ov.resize(base.size, Image.Resampling.LANCZOS)
    return Image.alpha_composite(base, ov).convert("RGB")


def overlay_for_video_frame(
    pose_path: Path,
    visual_config: dict,
    video_frame: int,
    plate_size: Tuple[int, int],
    fps: float = 30.0,
) -> Image.Image:
    doc = load_pose_document(pose_path)
    interval = float(doc.get("frameIntervalSec") or 0.1)
    pose_i = video_frame_to_pose_index(video_frame, fps, interval)
    pose_i = min(pose_i, len(doc["poses"]) - 1)
    kps = load_pose_frame(pose_path, pose_i)
    pw, ph = pose_video_size(doc)
    kps, _, _ = scale_keypoints_to_plate(kps, pw, ph, plate_size[0], plate_size[1])
    return draw_overlay_rgba(plate_size, kps, visual_config)


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pose", type=Path, required=True)
    p.add_argument("--visual-config", type=Path, required=True)
    p.add_argument("--video-frame", type=int, required=True)
    p.add_argument("--plate", type=Path, default=None, help="Optional plate to composite onto")
    p.add_argument("--size", default="1080x1920")
    p.add_argument("-o", type=Path, required=True)
    p.add_argument("--fps", type=float, default=30.0)
    args = p.parse_args(argv)
    w, h = map(int, args.size.lower().split("x"))
    vc = json.loads(args.visual_config.read_text())
    if args.plate:
        plate = Image.open(args.plate).convert("RGB")
        w, h = plate.size
        ov = overlay_for_video_frame(args.pose, vc, args.video_frame, (w, h), args.fps)
        out = composite_plate(plate, ov)
    else:
        out = overlay_for_video_frame(args.pose, vc, args.video_frame, (w, h), args.fps)
    args.o.parent.mkdir(parents=True, exist_ok=True)
    out.save(args.o)
    print(args.o)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
