#!/usr/bin/env python3
"""Lagged person-matte ghost stack → still PNG or ghost video MP4."""

from __future__ import annotations

import argparse
import shutil
import sys
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

from PIL import Image
from rembg import new_session
from tqdm import tqdm

from io_utils import (
    alpha_composite_layers,
    iter_video_frames,
    load_rgba,
    read_video_frame,
    save_rgba,
    video_meta,
    write_mp4_via_ffmpeg,
)
from matte_frames import DEFAULT_MODEL, matte_image


def parse_lags(s: str) -> List[int]:
    """Parse lags like '-18,-12,-6' → sorted ascending (most negative first)."""
    lags = [int(x.strip()) for x in s.split(",") if x.strip()]
    if not lags:
        raise ValueError("need at least one lag")
    if any(l >= 0 for l in lags):
        raise ValueError("lags should be negative offsets (e.g. -18,-12,-6)")
    return sorted(lags)


def opacity_for_age(age: int, n: int, base: float, decay: float) -> float:
    """age 0 = oldest ghost; age n-1 = newest lag before current."""
    if n <= 1:
        return base
    t = age / (n - 1)
    return max(0.0, base * (decay + (1.0 - decay) * t))


def load_or_matte_frame(
    video: Path,
    index: int,
    cache_dir: Optional[Path],
    session,
) -> Image.Image:
    if cache_dir is not None:
        cached = cache_dir / f"{index:06d}.png"
        if cached.exists():
            return load_rgba(cached)
    frame = read_video_frame(video, index)
    rgba = matte_image(frame, session)
    if cache_dir is not None:
        save_rgba(rgba, cached)
    return rgba


def composite_ghost_frame(
    plate: Image.Image,
    ghosts: Sequence[Tuple[Image.Image, float]],
    current: Optional[Image.Image],
    current_opacity: float,
) -> Image.Image:
    base = plate.convert("RGBA")
    layers: List[Tuple[Image.Image, float]] = list(ghosts)
    if current is not None and current_opacity > 0:
        layers.append((current, current_opacity))
    return alpha_composite_layers(base, layers)


def build_still(
    video: Path,
    frame: int,
    lags: Sequence[int],
    plate: Optional[Path],
    cache_dir: Optional[Path],
    session,
    base_opacity: float,
    decay: float,
    include_current: bool,
) -> Image.Image:
    if plate is not None:
        plate_img = load_rgba(plate).convert("RGBA")
    else:
        plate_img = read_video_frame(video, frame).convert("RGBA")

    ghost_layers: List[Tuple[Image.Image, float]] = []
    n = len(lags)
    for age, lag in enumerate(lags):
        idx = frame + lag
        if idx < 0:
            continue
        cut = load_or_matte_frame(video, idx, cache_dir, session)
        ghost_layers.append((cut, opacity_for_age(age, n, base_opacity, decay)))

    current = None
    if include_current:
        current = load_or_matte_frame(video, frame, cache_dir, session)
    return composite_ghost_frame(plate_img, ghost_layers, current, 1.0 if include_current else 0.0)


def build_video(
    video: Path,
    start: int,
    end: Optional[int],
    lags: Sequence[int],
    cache_dir: Path,
    session,
    base_opacity: float,
    decay: float,
    include_current: bool,
    out_mp4: Path,
    max_lag_span: int,
) -> None:
    fps, total, _, _ = video_meta(video)
    stop = total if end is None else min(end, total)
    cache_dir.mkdir(parents=True, exist_ok=True)

    # Warm cache for range expanded by lag span.
    # Stream frames — never list() the whole video into RAM (OOM on ~24s 1080p).
    warm_start = max(0, start + min(lags))
    warm_total = max(0, stop - warm_start)
    print(f"Caching mattes [{warm_start}, {stop}) …", flush=True)
    for idx, frame in tqdm(
        iter_video_frames(video, warm_start, stop),
        total=warm_total,
        desc="matte-cache",
    ):
        path = cache_dir / f"{idx:06d}.png"
        if not path.exists():
            save_rgba(matte_image(frame, session), path)
            if (idx + 1) % 50 == 0:
                print(f"  matte checkpoint frame {idx}", flush=True)

    # Persist composed frames under .tmp (not only /tmp) so a kill doesn't lose work mid-encode
    frames_dir = cache_dir.parent / f"{cache_dir.name}-ghost-frames"
    if frames_dir.exists():
        shutil.rmtree(frames_dir)
    frames_dir.mkdir(parents=True, exist_ok=True)

    ghost_total = max(0, stop - start)
    print(f"Compositing ghost video [{start}, {stop}) → {frames_dir}", flush=True)
    for idx, plate_rgb in tqdm(
        iter_video_frames(video, start, stop),
        total=ghost_total,
        desc="ghost-video",
    ):
        plate = plate_rgb.convert("RGBA")
        cur_path = cache_dir / f"{idx:06d}.png"
        current = load_rgba(cur_path) if cur_path.exists() else matte_image(plate_rgb, session)

        ghost_layers: List[Tuple[Image.Image, float]] = []
        n = len(lags)
        for age, lag in enumerate(lags):
            target = idx + lag
            if target < 0:
                continue
            cached = cache_dir / f"{target:06d}.png"
            if not cached.exists():
                continue
            ghost_layers.append(
                (load_rgba(cached), opacity_for_age(age, n, base_opacity, decay))
            )

        composed = composite_ghost_frame(
            plate,
            ghost_layers,
            current if include_current else None,
            1.0 if include_current else 0.0,
        )
        out_i = idx - start
        composed.convert("RGB").save(frames_dir / f"{out_i:06d}.png")

    write_mp4_via_ffmpeg(frames_dir, out_mp4, fps)
    print(f"Wrote {out_mp4}", flush=True)


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--video", "-v", type=Path, required=True)
    p.add_argument("--output", "-o", type=Path, required=True, help="Output .png or .mp4")
    p.add_argument("--frame", type=int, default=60, help="Still mode frame index")
    p.add_argument("--start", type=int, default=None, help="Video mode start frame")
    p.add_argument("--end", type=int, default=None, help="Video mode end exclusive")
    p.add_argument(
        "--lags",
        default="-18,-12,-6",
        metavar="LIST",
        help="Comma-separated negative lags (use --lags=-18,-12,-6 so argparse does not eat the minus)",
    )
    p.add_argument("--plate", type=Path, default=None, help="Optional still plate under ghosts")
    p.add_argument("--cache-dir", type=Path, default=None, help="RGBA matte cache directory")
    p.add_argument("--opacity", type=float, default=0.45, help="Base ghost opacity")
    p.add_argument("--decay", type=float, default=0.35, help="Oldest ghost opacity factor 0–1")
    p.add_argument("--no-current", action="store_true", help="Omit current-frame cutout on top")
    p.add_argument("--model", default=DEFAULT_MODEL)
    args = p.parse_args(argv)

    lags = parse_lags(args.lags)
    session = new_session(args.model)
    cache = args.cache_dir
    include_current = not args.no_current
    out = args.output
    out.parent.mkdir(parents=True, exist_ok=True)

    is_video = out.suffix.lower() == ".mp4" or args.start is not None
    if is_video:
        if cache is None:
            cache = Path(".tmp/scan-truth/mattes") / args.video.stem
        start = args.start if args.start is not None else 0
        max_span = abs(min(lags))
        build_video(
            args.video,
            start,
            args.end,
            lags,
            cache,
            session,
            args.opacity,
            args.decay,
            include_current,
            out,
            max_span,
        )
        return 0

    still = build_still(
        args.video,
        args.frame,
        lags,
        args.plate,
        cache,
        session,
        args.opacity,
        args.decay,
        include_current,
    )
    save_rgba(still, out)
    print(f"Wrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
