#!/usr/bin/env python3
"""Bake rembg person mattes for DualStack continuous sources into 03-mattes/.

Wraps matte_frames.matte_video_range. Prefer --manifest-windows or --start/--end
before baking full ~14min sources.
"""

from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path
from typing import Optional

from rembg import new_session

from matte_frames import matte_video_range


def pack_root() -> Path:
    return Path(__file__).resolve().parents[2] / ".tmp" / "plank-duo-2026-11"


def video_fps(path: Path) -> float:
    from io_utils import video_meta

    fps, *_ = video_meta(path)
    return float(fps or 30.0)


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pack", type=Path, default=pack_root())
    p.add_argument("--who", choices=("gf", "trey", "both"), default="both")
    p.add_argument("--gf-file", default="IMG_5590_1_1_1.mp4")
    p.add_argument("--trey-file", default="IMG_5589.mov")
    p.add_argument("--start", type=float, default=None, help="Start seconds")
    p.add_argument("--end", type=float, default=None, help="End seconds")
    p.add_argument(
        "--manifest-windows",
        action="store_true",
        help="Bake union of MANIFEST carousel cut windows only",
    )
    p.add_argument("--model", default="u2net_human_seg")
    p.add_argument("--write-masks", action="store_true")
    p.add_argument("--no-resume", action="store_true")
    args = p.parse_args(argv)

    source_dir = args.pack / "00-source"
    out_root = args.pack / "03-mattes"
    out_root.mkdir(parents=True, exist_ok=True)

    gf_start = trey_start = args.start
    gf_end = trey_end = args.end
    if args.manifest_windows:
        man = args.pack / "MANIFEST.csv"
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
            gf_start = min(a for a, _ in gf_ranges)
            gf_end = max(b for _, b in gf_ranges)
        if trey_ranges:
            trey_start = min(a for a, _ in trey_ranges)
            trey_end = max(b for _, b in trey_ranges)

    session = new_session(args.model)
    jobs: list[tuple[str, str, Optional[float], Optional[float]]] = []
    if args.who in ("gf", "both"):
        jobs.append(("gf", args.gf_file, gf_start, gf_end))
    if args.who in ("trey", "both"):
        jobs.append(("trey", args.trey_file, trey_start, trey_end))

    for who, filename, s, e in jobs:
        video = (source_dir / filename).resolve()
        if not video.exists():
            raise SystemExit(f"Missing {video}")
        fps = video_fps(video)
        start_f = 0 if s is None else max(0, int(s * fps))
        end_f = None if e is None else max(start_f + 1, int(e * fps))
        out_dir = out_root / who
        progress = out_dir / "progress.json"
        print(f"Mattes {who}: {video.name} frames {start_f}–{end_f or 'eof'} → {out_dir}")
        matte_video_range(
            video,
            out_dir,
            session,
            start_f,
            end_f,
            args.write_masks,
            resume=not args.no_resume,
            progress_path=progress,
            activity_id=f"dual-stack-{who}",
        )
        print(f"  done → {out_dir}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
