#!/usr/bin/env python3
"""Bake MediaPipe Pose 33 image + world landmarks for Nico hub frames.

Existing frost-lab pose JSON is COCO-17 x/y only. This writer keeps every
MediaPipe landmark (normalized image + world metres) so an anatomical
skeleton can be fitted to the tracked body.

Hubs default to every 10th video frame (10..260), matching the Nico pack.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Optional

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

DEFAULT_MODEL = Path(__file__).resolve().parent / "models" / "pose_landmarker_full.task"
MP33_NAMES = [
    "nose",
    "left_eye_inner",
    "left_eye",
    "left_eye_outer",
    "right_eye_inner",
    "right_eye",
    "right_eye_outer",
    "left_ear",
    "right_ear",
    "mouth_left",
    "mouth_right",
    "left_shoulder",
    "right_shoulder",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
    "left_pinky",
    "right_pinky",
    "left_index",
    "right_index",
    "left_thumb",
    "right_thumb",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
    "left_heel",
    "right_heel",
    "left_foot_index",
    "right_foot_index",
]


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def pack_root() -> Path:
    return Path.home() / "Downloads" / "mova-scan-truth"


def make_landmarker(model_path: Path) -> vision.PoseLandmarker:
    if not model_path.is_file():
        raise SystemExit(f"Missing model {model_path}")
    options = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(model_path)),
        running_mode=vision.RunningMode.IMAGE,
        num_poses=1,
        min_pose_detection_confidence=0.4,
        min_pose_presence_confidence=0.4,
        min_tracking_confidence=0.4,
    )
    return vision.PoseLandmarker.create_from_options(options)


def landmark_dict(lm: Any, *, width: int, height: int, world: bool) -> dict:
    score = float(getattr(lm, "visibility", None) or getattr(lm, "presence", 0.0) or 0.0)
    if world:
        return {
            "x": float(lm.x),
            "y": float(lm.y),
            "z": float(lm.z),
            "score": score,
        }
    return {
        "x": float(lm.x),
        "y": float(lm.y),
        "z": float(lm.z),
        "px": float(lm.x) * width,
        "py": float(lm.y) * height,
        "score": score,
    }


def bake_hubs(
    video: Path,
    hubs: list[int],
    landmarker: vision.PoseLandmarker,
) -> dict:
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise SystemExit(f"Cannot open {video}")
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    frames: dict[str, Any] = {}
    try:
        for hub in hubs:
            cap.set(cv2.CAP_PROP_POS_FRAMES, hub)
            ok, bgr = cap.read()
            key = f"{hub:03d}"
            if not ok or bgr is None:
                frames[key] = {"ok": False, "reason": "frame read failed"}
                continue
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.asarray(rgb))
            result = landmarker.detect(mp_image)
            if not result.pose_landmarks:
                frames[key] = {"ok": False, "reason": "no pose"}
                continue
            img_lms = result.pose_landmarks[0]
            world_lms = (
                result.pose_world_landmarks[0] if result.pose_world_landmarks else []
            )
            image = []
            world = []
            for i, name in enumerate(MP33_NAMES):
                if i < len(img_lms):
                    d = landmark_dict(img_lms[i], width=width, height=height, world=False)
                    d["name"] = name
                    image.append(d)
                if i < len(world_lms):
                    d = landmark_dict(world_lms[i], width=width, height=height, world=True)
                    d["name"] = name
                    world.append(d)
            frames[key] = {
                "ok": True,
                "hub": hub,
                "image": image,
                "world": world,
            }
    finally:
        cap.release()
    return {
        "version": 1,
        "source": video.name,
        "fps": fps,
        "videoWidth": width,
        "videoHeight": height,
        "landmarkSet": "mediapipe-33",
        "hubs": hubs,
        "frames": frames,
    }


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pack", type=Path, default=pack_root())
    p.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    p.add_argument(
        "--out-dir",
        type=Path,
        default=repo_root() / ".tmp" / "scan-truth" / "poses",
    )
    p.add_argument("--hubs", default="10-260:10", help="e.g. 10-260:10 or 50,80")
    p.add_argument("--angles", default="side,front")
    args = p.parse_args(argv)

    hubs: list[int] = []
    if ":" in args.hubs or "-" in args.hubs:
        start_s, rest = args.hubs.split("-", 1)
        end_s, step_s = rest.split(":")
        hubs = list(range(int(start_s), int(end_s) + 1, int(step_s)))
    else:
        hubs = [int(x) for x in args.hubs.split(",") if x.strip()]

    landmarker = make_landmarker(args.model)
    try:
        for angle in [a.strip() for a in args.angles.split(",") if a.strip()]:
            video = args.pack / f"mova-asset-{angle}.mp4"
            if not video.is_file():
                raise SystemExit(f"Missing video {video}")
            doc = bake_hubs(video, hubs, landmarker)
            out = args.out_dir / f"nico-shoulder-{angle}-mp33.json"
            out.parent.mkdir(parents=True, exist_ok=True)
            out.write_text(json.dumps(doc), encoding="utf-8")
            ok_n = sum(1 for fr in doc["frames"].values() if fr.get("ok"))
            print(f"{angle}: {ok_n}/{len(hubs)} hubs with pose → {out}")
    finally:
        landmarker.close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
