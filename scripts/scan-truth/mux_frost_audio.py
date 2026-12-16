#!/usr/bin/env python3
"""Mux a frost-lab WAV stem under a frost MP4 (same timeline)."""

from __future__ import annotations

import argparse
import subprocess
from pathlib import Path


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--video", type=Path, required=True)
    p.add_argument("--audio", type=Path, required=True, help="WAV from frost-lab export")
    p.add_argument("-o", type=Path, required=True)
    args = p.parse_args()
    args.o.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-i", str(args.video),
            "-i", str(args.audio),
            "-c:v", "copy",
            "-c:a", "aac",
            "-shortest",
            "-movflags", "+faststart",
            str(args.o),
        ],
        check=True,
    )
    print(args.o)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
