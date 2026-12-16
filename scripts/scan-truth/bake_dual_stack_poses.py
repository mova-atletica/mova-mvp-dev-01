#!/usr/bin/env python3
"""Bake COCO-17 pose JSON for DualStack continuous sources (MediaPipe Tasks).

Writes activity-compatible poses.json:
  { version, frameIntervalSec, videoWidth, videoHeight, timestamps, poses:[{keypoints}] }

Pack layout:
  .tmp/plank-duo-2026-11/02-poses/gf-poses.json
  .tmp/plank-duo-2026-11/02-poses/trey-poses.json
"""

from __future__ import annotations

import argparse
import csv
import json
import sys
from pathlib import Path
from typing import Any, Optional

import cv2
import mediapipe as mp
import numpy as np
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision
from tqdm import tqdm

# MediaPipe Pose (33) → COCO-17 names used by Mova overlays.
MP_TO_COCO: list[tuple[int, str]] = [
    (0, "nose"),
    (2, "left_eye"),
    (5, "right_eye"),
    (7, "left_ear"),
    (8, "right_ear"),
    (11, "left_shoulder"),
    (12, "right_shoulder"),
    (13, "left_elbow"),
    (14, "right_elbow"),
    (15, "left_wrist"),
    (16, "right_wrist"),
    (23, "left_hip"),
    (24, "right_hip"),
    (25, "left_knee"),
    (26, "right_knee"),
    (27, "left_ankle"),
    (28, "right_ankle"),
]

DEFAULT_MODEL = Path(__file__).resolve().parent / "models" / "pose_landmarker_full.task"


def pack_root() -> Path:
    return Path(__file__).resolve().parents[2] / ".tmp" / "plank-duo-2026-11"


def resolve_source(source_dir: Path, name: str) -> Path:
    p = source_dir / name
    if not p.exists():
        raise SystemExit(f"Missing source: {p}")
    return p.resolve()


def landmarks_to_coco(landmarks: list[Any], width: int, height: int) -> list[dict]:
    kps: list[dict] = []
    for idx, name in MP_TO_COCO:
        if idx >= len(landmarks):
            kps.append({"name": name, "x": 0.0, "y": 0.0, "score": 0.0})
            continue
        lm = landmarks[idx]
        score = float(getattr(lm, "visibility", None) or getattr(lm, "presence", 0.0) or 0.0)
        kps.append(
            {
                "name": name,
                "x": float(lm.x) * width,
                "y": float(lm.y) * height,
                "score": score,
            }
        )
    return kps


def make_landmarker(model_path: Path, complexity_hint: int) -> vision.PoseLandmarker:
    if not model_path.is_file():
        raise SystemExit(
            f"Missing model {model_path}. Download pose_landmarker_full.task into scripts/scan-truth/models/"
        )
    base = mp_python.BaseOptions(model_asset_path=str(model_path))
    # VIDEO mode keeps tracker state across sequential stamps.
    options = vision.PoseLandmarkerOptions(
        base_options=base,
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1,
        min_pose_detection_confidence=0.5,
        min_pose_presence_confidence=0.5,
        min_tracking_confidence=0.5,
    )
    _ = complexity_hint  # model file selects complexity; keep CLI flag for future lite/full/heavy
    return vision.PoseLandmarker.create_from_options(options)


def bake_video(
    video: Path,
    out_json: Path,
    *,
    interval_sec: float,
    start_sec: float,
    end_sec: Optional[float],
    model_path: Path,
    model_complexity: int,
    progress_path: Optional[Path] = None,
) -> dict:
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise SystemExit(f"Cannot open {video}")

    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
    frame_count = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = frame_count / fps if fps > 0 else 0.0
    stop = duration if end_sec is None else min(end_sec, duration)
    start = max(0.0, start_sec)
    if stop <= start:
        raise SystemExit(f"Bad range {start}–{stop} for {video.name}")

    times: list[float] = []
    t = start
    while t <= stop + 1e-9:
        times.append(round(t, 4))
        t += interval_sec

    poses: list[dict] = []
    landmarker = make_landmarker(model_path, model_complexity)

    def write_progress(done: int, status: str) -> None:
        if not progress_path:
            return
        progress_path.parent.mkdir(parents=True, exist_ok=True)
        progress_path.write_text(
            json.dumps(
                {
                    "status": status,
                    "who": out_json.stem.replace("-poses", ""),
                    "done": done,
                    "total": len(times),
                    "out": str(out_json),
                }
            ),
            encoding="utf-8",
        )

    write_progress(0, "running")
    try:
        for i, sample_t in enumerate(tqdm(times, desc=f"poses {video.name}")):
            frame_idx = int(round(sample_t * fps))
            cap.set(cv2.CAP_PROP_POS_FRAMES, frame_idx)
            ok, bgr = cap.read()
            if not ok or bgr is None:
                poses.append({"keypoints": [], "t": sample_t})
                continue
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.asarray(rgb))
            ts_ms = int(sample_t * 1000)
            result = landmarker.detect_for_video(mp_image, ts_ms)
            if not result.pose_landmarks:
                poses.append({"keypoints": [], "t": sample_t})
            else:
                kps = landmarks_to_coco(result.pose_landmarks[0], width, height)
                poses.append({"keypoints": kps, "t": sample_t})
            if i % 25 == 0:
                write_progress(i + 1, "running")
    finally:
        landmarker.close()
        cap.release()

    doc = {
        "version": 1,
        "source": video.name,
        "frameIntervalSec": interval_sec,
        "videoWidth": width,
        "videoHeight": height,
        "fps": fps,
        "startSec": start,
        "endSec": stop,
        "timestamps": [p.get("t") for p in poses],
        "poses": [{"keypoints": p["keypoints"]} for p in poses],
    }
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(doc), encoding="utf-8")
    write_progress(len(poses), "done")
    return doc


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pack", type=Path, default=pack_root())
    p.add_argument("--who", choices=("gf", "trey", "both"), default="both")
    p.add_argument("--gf-file", default="IMG_5590_1_1_1.mp4")
    p.add_argument("--trey-file", default="IMG_5589.mov")
    p.add_argument("--interval", type=float, default=0.1, help="Sample period seconds")
    p.add_argument("--start", type=float, default=0.0, help="Start seconds")
    p.add_argument("--end", type=float, default=None, help="End seconds (default: full)")
    p.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    p.add_argument(
        "--model-complexity",
        type=int,
        default=1,
        choices=(0, 1, 2),
        help="Reserved; model file selects quality (full by default)",
    )
    p.add_argument(
        "--manifest-windows",
        action="store_true",
        help="Bake union of MANIFEST.csv carousel cut windows",
    )
    args = p.parse_args(argv)

    source_dir = args.pack / "00-source"
    out_dir = args.pack / "02-poses"
    out_dir.mkdir(parents=True, exist_ok=True)
    progress_path = out_dir / "progress.json"

    start_g = start_t = args.start
    end_g = end_t = args.end
    if args.manifest_windows:
        man = args.pack / "MANIFEST.csv"
        if not man.is_file():
            raise SystemExit(f"No manifest at {man}")
        gf_ranges: list[tuple[float, float]] = []
        trey_ranges: list[tuple[float, float]] = []
        with man.open(newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if str(row.get("carousel", "")).strip().lower() not in (
                    "1",
                    "true",
                    "yes",
                ):
                    continue
                gf_ranges.append((float(row["gf_start"]), float(row["gf_end"])))
                trey_ranges.append((float(row["trey_start"]), float(row["trey_end"])))
        if gf_ranges:
            start_g = min(a for a, _ in gf_ranges)
            end_g = max(b for _, b in gf_ranges)
        if trey_ranges:
            start_t = min(a for a, _ in trey_ranges)
            end_t = max(b for _, b in trey_ranges)

    jobs: list[tuple[str, str, float, Optional[float]]] = []
    if args.who in ("gf", "both"):
        jobs.append(("gf", args.gf_file, start_g, end_g))
    if args.who in ("trey", "both"):
        jobs.append(("trey", args.trey_file, start_t, end_t))

    for who, filename, s, e in jobs:
        video = resolve_source(source_dir, filename)
        out = out_dir / f"{who}-poses.json"
        print(f"Baking {who}: {video} → {out} ({s}–{e or 'eof'}s @ {args.interval}s)")
        doc = bake_video(
            video,
            out,
            interval_sec=args.interval,
            start_sec=s,
            end_sec=e,
            model_path=args.model,
            model_complexity=args.model_complexity,
            progress_path=progress_path,
        )
        n = len(doc["poses"])
        nonempty = sum(1 for pose in doc["poses"] if pose.get("keypoints"))
        print(
            f"  {n} samples · {nonempty} with keypoints · {doc['videoWidth']}×{doc['videoHeight']}"
        )

    return 0


if __name__ == "__main__":
    sys.exit(main())
