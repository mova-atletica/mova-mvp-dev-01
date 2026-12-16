#!/usr/bin/env python3
"""Person matte: still or video frame(s) → RGBA cutout (+ optional mask)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Optional

from PIL import Image
from rembg import new_session, remove
from tqdm import tqdm

from io_utils import iter_video_frames, load_rgba, read_video_frame, save_rgba

DEFAULT_MODEL = "u2net_human_seg"


def matte_image(img: Image.Image, session) -> Image.Image:
    rgb = img.convert("RGB")
    out = remove(rgb, session=session)
    return out.convert("RGBA")


def mask_from_rgba(rgba: Image.Image) -> Image.Image:
    return rgba.split()[-1]


def matte_path(
    input_path: Path,
    out_rgba: Path,
    out_mask: Optional[Path],
    session,
    frame: Optional[int] = None,
) -> Image.Image:
    suffix = input_path.suffix.lower()
    if suffix in {".mp4", ".mov", ".webm", ".m4v", ".avi"}:
        if frame is None:
            raise SystemExit("--frame is required when input is a video")
        img = read_video_frame(input_path, frame)
    else:
        img = load_rgba(input_path).convert("RGB")
    rgba = matte_image(img, session)
    save_rgba(rgba, out_rgba)
    if out_mask is not None:
        save_rgba(mask_from_rgba(rgba).convert("L"), out_mask)
    return rgba


def _write_json(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def matte_video_range(
    video: Path,
    out_dir: Path,
    session,
    start: int,
    end: Optional[int],
    write_mask: bool,
    *,
    resume: bool = True,
    progress_path: Optional[Path] = None,
    activity_id: Optional[str] = None,
) -> None:
    from io_utils import video_meta

    out_dir.mkdir(parents=True, exist_ok=True)
    mask_dir = out_dir / "masks" if write_mask else None
    if mask_dir:
        mask_dir.mkdir(parents=True, exist_ok=True)

    fps, total, width, height = video_meta(video)
    stop = total if end is None else min(end, total)
    start = max(0, start)
    progress_file = progress_path or (out_dir / "progress.json")
    manifest_file = out_dir / "manifest.json"

    def progress(done: int, status: str) -> None:
        _write_json(
            progress_file,
            {
                "status": status,
                "done": done,
                "total": stop,
                "start": start,
                "fps": fps,
                "width": width,
                "height": height,
                "activityId": activity_id,
                "outDir": str(out_dir),
            },
        )

    progress(start, "running")
    done = start
    for idx, frame in tqdm(
        iter_video_frames(video, start, stop),
        total=max(0, stop - start),
        desc="matte",
    ):
        out_png = out_dir / f"{idx:06d}.png"
        if resume and out_png.is_file() and out_png.stat().st_size > 0:
            done = idx + 1
            if idx % 10 == 0:
                progress(done, "running")
            continue
        rgba = matte_image(frame, session)
        save_rgba(rgba, out_png)
        if mask_dir is not None:
            save_rgba(mask_from_rgba(rgba).convert("L"), mask_dir / f"{idx:06d}.png")
        done = idx + 1
        progress(done, "running")

    _write_json(
        manifest_file,
        {
            "version": 1,
            "activityId": activity_id,
            "fps": fps,
            "frameCount": stop,
            "width": width,
            "height": height,
            "model": getattr(session, "model_name", None) or "u2net_human_seg",
        },
    )
    progress(done, "done")


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--input", "-i", type=Path, required=True, help="Still image or video")
    p.add_argument("--output", "-o", type=Path, help="Output RGBA PNG (single frame mode)")
    p.add_argument("--mask", type=Path, default=None, help="Optional alpha mask PNG")
    p.add_argument("--frame", type=int, default=None, help="0-based frame index for video still")
    p.add_argument("--start", type=int, default=0, help="Video range start (batch mode)")
    p.add_argument("--end", type=int, default=None, help="Video range end exclusive (batch mode)")
    p.add_argument(
        "--out-dir",
        type=Path,
        default=None,
        help="Batch: write numbered RGBA mattes here (enables range mode)",
    )
    p.add_argument("--model", default=DEFAULT_MODEL, help="rembg model name")
    p.add_argument("--write-masks", action="store_true", help="Also write masks/ in batch mode")
    p.add_argument("--no-resume", action="store_true", help="Recompute even if PNG exists")
    p.add_argument("--progress", type=Path, default=None, help="Progress JSON path")
    p.add_argument("--activity-id", default=None, help="Optional id stamped into progress/manifest")
    args = p.parse_args(argv)

    session = new_session(args.model)

    if args.out_dir is not None:
        matte_video_range(
            args.input,
            args.out_dir,
            session,
            args.start,
            args.end,
            args.write_masks,
            resume=not args.no_resume,
            progress_path=args.progress,
            activity_id=args.activity_id,
        )
        print(f"Wrote mattes → {args.out_dir}")
        return 0

    if args.output is None:
        p.error("--output is required unless --out-dir is set")

    matte_path(args.input, args.output, args.mask, session, frame=args.frame)
    print(f"Wrote {args.output}")
    if args.mask:
        print(f"Wrote {args.mask}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
