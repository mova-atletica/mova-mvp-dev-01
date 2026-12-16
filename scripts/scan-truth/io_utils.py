"""Shared still/video I/O helpers for Scan → Truth offline tooling."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any, Iterator, Optional, Sequence, Tuple

import cv2
import numpy as np
from PIL import Image


def load_rgba(path: Path) -> Image.Image:
    img = Image.open(path).convert("RGBA")
    return img


def save_rgba(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path)


def video_meta(path: Path) -> Tuple[float, int, int, int]:
    """Return (fps, frame_count, width, height)."""
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {path}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    cap.release()
    return fps, count, w, h


def read_video_frame(path: Path, index: int) -> Image.Image:
    """Read a single frame as RGB PIL image (0-based index)."""
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {path}")
    cap.set(cv2.CAP_PROP_POS_FRAMES, index)
    ok, frame = cap.read()
    cap.release()
    if not ok or frame is None:
        raise RuntimeError(f"Failed to read frame {index} from {path}")
    rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
    return Image.fromarray(rgb)


def iter_video_frames(
    path: Path,
    start: int = 0,
    end: Optional[int] = None,
) -> Iterator[Tuple[int, Image.Image]]:
    """Yield (index, RGB PIL) for frames in [start, end)."""
    cap = cv2.VideoCapture(str(path))
    if not cap.isOpened():
        raise RuntimeError(f"Cannot open video: {path}")
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    stop = total if end is None else min(end, total)
    if start > 0:
        cap.set(cv2.CAP_PROP_POS_FRAMES, start)
    idx = start
    while idx < stop:
        ok, frame = cap.read()
        if not ok or frame is None:
            break
        rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
        yield idx, Image.fromarray(rgb)
        idx += 1
    cap.release()


def write_mp4_via_ffmpeg(
    frames_dir: Path,
    out_path: Path,
    fps: float,
    pattern: str = "%06d.png",
) -> None:
    """Encode numbered PNGs in frames_dir to H.264 MP4."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg",
        "-y",
        "-framerate",
        str(fps),
        "-i",
        str(frames_dir / pattern),
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-crf",
        "18",
        str(out_path),
    ]
    subprocess.run(cmd, check=True, capture_output=True)


def load_pose_document(path: Path) -> dict[str, Any]:
    """Load raw pose JSON document."""
    return json.loads(path.read_text())


def pose_video_size(data: dict[str, Any] | list[Any]) -> Tuple[Optional[int], Optional[int]]:
    """Return (videoWidth, videoHeight) from an activity poses document when present."""
    if not isinstance(data, dict):
        return None, None
    w = data.get("videoWidth")
    h = data.get("videoHeight")
    return (
        int(w) if isinstance(w, (int, float)) and w > 1 else None,
        int(h) if isinstance(h, (int, float)) and h > 1 else None,
    )


def load_pose_frame(path: Path, frame_index: Optional[int] = None) -> list[dict[str, Any]]:
    """
    Load COCO-17 keypoints from JSON.

    Accepts:
      - Activity Storage: { "version": 1, "poses": [ { "keypoints": [...] }, ... ] }
      - { "keypoints": [...] }
      - { "frames": [ { "keypoints": [...] }, ... ] }
      - [ { "keypoints": [...] }, ... ]  (list of pose frames)
      - [ { "x", "y", "score?", "name?" }, ... ]  (single frame keypoints)
    """
    data = load_pose_document(path)
    if isinstance(data, dict) and "poses" in data and isinstance(data["poses"], list):
        frames = data["poses"]
        i = 0 if frame_index is None else frame_index
        if i < 0 or i >= len(frames):
            raise IndexError(f"pose frame {i} out of range 0..{len(frames)-1} in {path}")
        return frames[i]["keypoints"]
    if isinstance(data, dict) and "keypoints" in data:
        return data["keypoints"]
    if isinstance(data, dict) and "frames" in data:
        frames = data["frames"]
        i = 0 if frame_index is None else frame_index
        return frames[i]["keypoints"]
    if isinstance(data, list) and data:
        if isinstance(data[0], dict) and "keypoints" in data[0]:
            i = 0 if frame_index is None else frame_index
            return data[i]["keypoints"]
        if "x" in data[0] or "name" in data[0]:
            return data
    raise ValueError(f"Unrecognized pose JSON shape: {path}")


def scale_keypoints_to_plate(
    keypoints: list[dict[str, Any]],
    pose_w: Optional[int],
    pose_h: Optional[int],
    plate_w: int,
    plate_h: int,
) -> Tuple[list[dict[str, Any]], float, float]:
    """
    Map keypoints from pose/video pixel space into plate pixel space.

    Returns (scaled_keypoints, sx, sy). If pose size is missing, returns identity scale.
    """
    if not pose_w or not pose_h or pose_w <= 1 or pose_h <= 1:
        return keypoints, 1.0, 1.0
    sx = plate_w / float(pose_w)
    sy = plate_h / float(pose_h)
    if abs(sx - 1.0) < 1e-6 and abs(sy - 1.0) < 1e-6:
        return keypoints, sx, sy
    scaled: list[dict[str, Any]] = []
    for kp in keypoints:
        out = dict(kp)
        if "x" in out:
            out["x"] = float(out["x"]) * sx
        if "y" in out:
            out["y"] = float(out["y"]) * sy
        scaled.append(out)
    return scaled, sx, sy


def video_frame_to_pose_index(
    video_frame: int,
    fps: float,
    frame_interval_sec: float,
) -> int:
    """Map a video frame index to a pose sample index (activity frameIntervalSec)."""
    t = video_frame / max(fps, 1e-6)
    return max(0, int(round(t / max(frame_interval_sec, 1e-6))))


def alpha_composite_layers(base: Image.Image, layers: Sequence[Tuple[Image.Image, float]]) -> Image.Image:
    """Composite RGBA layers onto base with per-layer opacity multipliers."""
    out = base.convert("RGBA")
    for layer, opacity in layers:
        if opacity <= 0:
            continue
        overlay = layer.convert("RGBA")
        if opacity < 1.0:
            r, g, b, a = overlay.split()
            a = a.point(lambda v, o=opacity: int(v * o))
            overlay = Image.merge("RGBA", (r, g, b, a))
        out = Image.alpha_composite(out, overlay)
    return out
