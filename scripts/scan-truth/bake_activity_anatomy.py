#!/usr/bin/env python3
"""Bake BodyParts3D anatomical plates for one Mova activity video.

Saved activity poses are 2D keypoints and are not enough to fit the skeleton.
This writer runs MediaPipe Pose on every video frame, keeps image + world
landmarks, then renders the same gray / x-ray / metallic / bone plates used
for Nico hubs. Frames with no detectable pose are skipped; no plate is invented.

Credit: BodyParts3D, © The Database Center for Life Science licensed under
CC Attribution 4.0 International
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
from mediapipe.tasks.python import vision

from anatomy_skeleton import (
    ATTRIBUTION,
    STYLES,
    compute_head_snap,
    fit_camera,
    fit_image_correction,
    fit_skeleton,
    load_skeleton,
    render_plate,
    stabilize_pose,
)
from bake_mp33_poses import DEFAULT_MODEL, MP33_NAMES, landmark_dict, make_landmarker
from fetch_bodyparts3d_skeleton import vendor_dir
from io_utils import video_meta


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def plate_path(out_dir: Path, style: str, frame: int) -> Path:
    return out_dir / style / f"{frame:06d}.png"


def skip_path(out_dir: Path, frame: int) -> Path:
    return out_dir / "skip" / f"{frame:06d}.json"


def frame_complete(out_dir: Path, frame: int, styles: tuple[str, ...]) -> bool:
    if skip_path(out_dir, frame).is_file():
        return True
    return all(
        plate_path(out_dir, style, frame).is_file()
        and plate_path(out_dir, style, frame).stat().st_size > 0
        for style in styles
    )


def detect_pose(
    landmarker: vision.PoseLandmarker,
    rgb: np.ndarray,
    width: int,
    height: int,
) -> Optional[dict[str, Any]]:
    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=np.asarray(rgb))
    result = landmarker.detect(mp_image)
    if not result.pose_landmarks:
        return None
    img_lms = result.pose_landmarks[0]
    world_lms = result.pose_world_landmarks[0] if result.pose_world_landmarks else []
    if len(img_lms) < 33 or len(world_lms) < 33:
        return None
    image = []
    world = []
    for i, name in enumerate(MP33_NAMES):
        d = landmark_dict(img_lms[i], width=width, height=height, world=False)
        d["name"] = name
        image.append(d)
        w = landmark_dict(world_lms[i], width=width, height=height, world=True)
        w["name"] = name
        world.append(w)
    return {"ok": True, "image": image, "world": world}


def render_frame_plates(
    asset,
    pose_frame: dict,
    width: int,
    height: int,
    out_dir: Path,
    frame: int,
    styles: tuple[str, ...],
) -> None:
    pose = stabilize_pose(pose_frame, width, height)
    fitted, meta = fit_skeleton(asset, pose)
    coef, _pred, _cam_err = fit_camera(pose)
    corr, _snap_err = fit_image_correction(pose, coef)
    nose_world = meta.pop("head_nose_world")
    head_snap = compute_head_snap(asset, fitted, pose, coef, corr, nose_world)
    for style in styles:
        plate = render_plate(
            asset,
            fitted,
            coef,
            width,
            height,
            image_corr=corr,
            style=style,
            head_snap=head_snap,
        )
        dest = plate_path(out_dir, style, frame)
        dest.parent.mkdir(parents=True, exist_ok=True)
        plate.save(dest)


def bake_activity(
    video: Path,
    out_dir: Path,
    *,
    styles: tuple[str, ...] = STYLES,
    model_path: Path = DEFAULT_MODEL,
    resume: bool = True,
    progress_path: Optional[Path] = None,
    activity_id: Optional[str] = None,
    start: int = 0,
    end: Optional[int] = None,
) -> dict:
    bones = vendor_dir() / "bones"
    if not bones.is_dir() or not any(bones.glob("*.obj")):
        raise SystemExit("BodyParts3D bones missing. Run fetch_bodyparts3d_skeleton.py")

    fps, total, width, height = video_meta(video)
    stop = total if end is None else min(end, total)
    start = max(0, start)
    out_dir.mkdir(parents=True, exist_ok=True)
    for style in styles:
        (out_dir / style).mkdir(parents=True, exist_ok=True)
    (out_dir / "skip").mkdir(parents=True, exist_ok=True)

    progress_file = progress_path or (out_dir / "progress.json")
    poses_file = out_dir / "poses.jsonl"
    manifest_file = out_dir / "manifest.json"

    posed = 0
    skipped = 0

    def progress(done: int, status: str, error: Optional[str] = None) -> None:
        payload: dict[str, Any] = {
            "status": status,
            "done": done,
            "total": stop,
            "start": start,
            "fps": fps,
            "width": width,
            "height": height,
            "posed": posed,
            "skipped": skipped,
            "activityId": activity_id,
            "styles": list(styles),
            "outDir": str(out_dir),
            "attribution": ATTRIBUTION,
        }
        if error:
            payload["error"] = error
        _write_json(progress_file, payload)

    progress(start, "running")
    asset = load_skeleton(bones)
    landmarker = make_landmarker(model_path)
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        landmarker.close()
        progress(start, "error", f"Cannot open {video}")
        raise SystemExit(f"Cannot open {video}")

    poses_mode = "a" if resume and poses_file.is_file() else "w"
    done = start
    try:
        if start > 0:
            cap.set(cv2.CAP_PROP_POS_FRAMES, start)
        with poses_file.open(poses_mode, encoding="utf-8") as poses_out:
            for idx in range(start, stop):
                ok, bgr = cap.read()
                if resume and frame_complete(out_dir, idx, styles):
                    if skip_path(out_dir, idx).is_file():
                        skipped += 1
                    else:
                        posed += 1
                    done = idx + 1
                    if idx % 5 == 0:
                        progress(done, "running")
                    continue
                if not ok or bgr is None:
                    skip_path(out_dir, idx).write_text(
                        json.dumps({"ok": False, "frame": idx, "reason": "frame read failed"}),
                        encoding="utf-8",
                    )
                    skipped += 1
                    done = idx + 1
                    progress(done, "running")
                    continue

                rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                pose_frame = detect_pose(landmarker, rgb, width, height)
                if pose_frame is None:
                    skip_path(out_dir, idx).write_text(
                        json.dumps({"ok": False, "frame": idx, "reason": "no pose"}),
                        encoding="utf-8",
                    )
                    poses_out.write(
                        json.dumps({"frame": idx, "ok": False, "reason": "no pose"}) + "\n"
                    )
                    skipped += 1
                    done = idx + 1
                    progress(done, "running")
                    continue

                try:
                    render_frame_plates(
                        asset, pose_frame, width, height, out_dir, idx, styles
                    )
                except Exception as exc:  # noqa: BLE001 — skip the frame, do not invent a plate
                    skip_path(out_dir, idx).write_text(
                        json.dumps(
                            {
                                "ok": False,
                                "frame": idx,
                                "reason": f"fit failed: {exc}",
                            }
                        ),
                        encoding="utf-8",
                    )
                    poses_out.write(
                        json.dumps(
                            {
                                "frame": idx,
                                "ok": False,
                                "reason": f"fit failed: {exc}",
                            }
                        )
                        + "\n"
                    )
                    skipped += 1
                    done = idx + 1
                    progress(done, "running")
                    continue

                poses_out.write(
                    json.dumps(
                        {
                            "frame": idx,
                            "ok": True,
                            "image": pose_frame["image"],
                            "world": pose_frame["world"],
                        }
                    )
                    + "\n"
                )
                posed += 1
                done = idx + 1
                progress(done, "running")
    finally:
        cap.release()
        landmarker.close()

    _write_json(
        manifest_file,
        {
            "version": 1,
            "activityId": activity_id,
            "fps": fps,
            "frameCount": stop,
            "width": width,
            "height": height,
            "posed": posed,
            "skipped": skipped,
            "styles": list(styles),
            "landmarkSet": "mediapipe-33",
            "attribution": ATTRIBUTION,
        },
    )
    progress(done, "done")
    return {
        "fps": fps,
        "frameCount": stop,
        "posed": posed,
        "skipped": skipped,
        "width": width,
        "height": height,
    }


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--input", "-i", type=Path, required=True, help="Activity video")
    p.add_argument("--out-dir", type=Path, required=True, help="Cache directory under .tmp")
    p.add_argument("--activity-id", default=None)
    p.add_argument("--progress", type=Path, default=None)
    p.add_argument("--model", type=Path, default=DEFAULT_MODEL)
    p.add_argument(
        "--styles",
        default="gray,xray,metallic,bone",
        help="Comma-separated styles: gray, xray, metallic, bone",
    )
    p.add_argument("--start", type=int, default=0)
    p.add_argument("--end", type=int, default=None, help="Exclusive end frame")
    p.add_argument("--no-resume", action="store_true")
    args = p.parse_args(argv)

    styles = tuple(s.strip() for s in args.styles.split(",") if s.strip())
    bad = [s for s in styles if s not in STYLES]
    if bad:
        raise SystemExit(f"Unknown styles {bad}. Use {', '.join(STYLES)}")

    print(ATTRIBUTION)
    summary = bake_activity(
        args.input,
        args.out_dir,
        styles=styles,
        model_path=args.model,
        resume=not args.no_resume,
        progress_path=args.progress,
        activity_id=args.activity_id,
        start=args.start,
        end=args.end,
    )
    print(
        f"baked {summary['posed']} posed / {summary['skipped']} skipped "
        f"of {summary['frameCount']} frames → {args.out_dir}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
