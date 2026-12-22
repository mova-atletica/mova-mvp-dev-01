#!/usr/bin/env python3
"""Prep for stylized archive thumbnails (poses, contact sheets, plate frame, rembg matte).

Run with scripts/scan-truth/.venv/bin/python from the repo root.

  prep.py poses  <clip> ...          bake MediaPipe poses (COCO-17, activity-compatible poses.json)
  prep.py sheet  <clip> ...          12-frame contact sheet to pick the hero frame
  prep.py frame  <clip> <N>          plate JPG (frame N, 0-based) + rembg human-seg matte PNG for N

<clip> is a basename in the archive dir (e.g. hollow.side). Output: .tmp/archive-thumbs/
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import cv2
import numpy as np

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts" / "scan-truth"))

OUT = REPO / ".tmp" / "archive-thumbs"
ARCHIVE = Path(
    "/Users/treybradley/Desktop/mova/mova-ios/mova-studio/MovaStudio/content/source/archive"
)
MODEL = REPO / "scripts" / "scan-truth" / "models" / "pose_landmarker_full.task"


def src(clip: str) -> Path:
    p = ARCHIVE / f"{clip}.mp4"
    if not p.is_file():
        raise SystemExit(f"missing {p}")
    return p


def cmd_poses(clips: list[str], interval: float) -> None:
    from bake_dual_stack_poses import bake_video

    (OUT / "poses").mkdir(parents=True, exist_ok=True)
    for c in clips:
        out = OUT / "poses" / f"{c}.json"
        doc = bake_video(
            src(c),
            out,
            interval_sec=interval,
            start_sec=0.0,
            end_sec=None,
            model_path=MODEL,
            model_complexity=1,
        )
        n = len(doc["poses"])
        ok = sum(1 for p in doc["poses"] if p.get("keypoints"))
        print(f"{c}: {n} samples, {ok} with keypoints, {doc['videoWidth']}x{doc['videoHeight']}")


def cmd_sheet(clips: list[str], count: int) -> None:
    (OUT / "sheets").mkdir(parents=True, exist_ok=True)
    for c in clips:
        cap = cv2.VideoCapture(str(src(c)))
        total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        scale = 360 / max(w, h)
        tw, th = int(w * scale), int(h * scale)
        idxs = np.linspace(total * 0.04, total * 0.96, count).astype(int)
        tiles = []
        for i in idxs:
            cap.set(cv2.CAP_PROP_POS_FRAMES, int(i))
            ok, bgr = cap.read()
            if not ok:
                bgr = np.zeros((h, w, 3), np.uint8)
            t = cv2.resize(bgr, (tw, th), interpolation=cv2.INTER_AREA)
            cv2.putText(t, str(int(i)), (8, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 255, 255), 2)
            tiles.append(t)
        cap.release()
        per_row = 6 if w > h else 6
        rows = []
        for r in range(0, len(tiles), per_row):
            row = tiles[r : r + per_row]
            while len(row) < per_row:
                row.append(np.zeros_like(tiles[0]))
            rows.append(np.hstack(row))
        sheet = np.vstack(rows)
        out = OUT / "sheets" / f"{c}.jpg"
        cv2.imwrite(str(out), sheet, [cv2.IMWRITE_JPEG_QUALITY, 85])
        print(f"{c}: {total} frames -> {out}")


def auto_crop(
    bbox: tuple[int, int, int, int], sw: int, sh: int, aspect: float, margin: float
) -> tuple[int, int, int, int]:
    """Crop rect (x, y, w, h) with the given aspect, centered on the person bbox."""
    bx0, by0, bx1, by1 = bbox
    bw, bh = bx1 - bx0, by1 - by0
    cx, cy = (bx0 + bx1) / 2, (by0 + by1) / 2
    w = max(bw * margin, bh * margin * aspect)
    w = min(w, sw, sh * aspect)
    h = w / aspect
    x = min(max(cx - w / 2, 0), sw - w)
    y = min(max(cy - h / 2, 0), sh - h)
    return int(round(x)), int(round(y)), int(round(w)), int(round(h))


def cmd_frame(
    clip: str,
    n: int,
    comp_w: int,
    comp_h: int,
    margin: float,
    crop_arg: str | None,
    model: str = "u2net_human_seg",
) -> None:
    import json

    from PIL import Image
    from rembg import new_session, remove

    cap = cv2.VideoCapture(str(src(clip)))
    cap.set(cv2.CAP_PROP_POS_FRAMES, n)
    ok, bgr = cap.read()
    total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
    fps = float(cap.get(cv2.CAP_PROP_FPS) or 30.0)
    cap.release()
    if not ok:
        raise SystemExit(f"cannot read frame {n} of {clip}")
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
    img = Image.fromarray(rgb)
    sw, sh = img.size

    # rembg on the full-res frame (alpha = person).
    session = new_session(model)
    cut_full = remove(img, session=session).convert("RGBA")
    alpha = np.asarray(cut_full.split()[-1])
    ys, xs = np.where(alpha > 128)
    if len(xs) == 0:
        raise SystemExit(f"{clip}: matte is empty at frame {n}")
    bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))

    aspect = comp_w / comp_h
    if crop_arg:
        cx0, cy0, cw, ch = (int(v) for v in crop_arg.split(","))
    else:
        cx0, cy0, cw, ch = auto_crop(bbox, sw, sh, aspect, margin)
    box = (cx0, cy0, cx0 + cw, cy0 + ch)

    plate_dir = OUT / "public" / "plate-frames" / clip
    plate_dir.mkdir(parents=True, exist_ok=True)
    img.crop(box).resize((comp_w, comp_h), Image.LANCZOS).save(
        plate_dir / f"{n + 1:06d}.jpg", quality=95
    )
    cut = cut_full.crop(box).resize((comp_w, comp_h), Image.LANCZOS)
    matte_dir = OUT / "public" / "mattes" / f"activity-{clip.replace('.', '-')}"
    matte_dir.mkdir(parents=True, exist_ok=True)
    cut.save(matte_dir / f"{n:06d}.png")

    # Person bbox in crop space, normalized 0-1 of the composition (for HUD placement).
    nb = [
        max(0.0, (bbox[0] - cx0) / cw),
        max(0.0, (bbox[1] - cy0) / ch),
        min(1.0, (bbox[2] - cx0) / cw),
        min(1.0, (bbox[3] - cy0) / ch),
    ]
    # Coarse person occupancy grid (dilated) so HUD cards can avoid the body, not just its bbox.
    ocols = 54
    orows = int(round(ocols * comp_h / comp_w))
    a_crop = np.asarray(cut.split()[-1])
    small = cv2.resize((a_crop > 128).astype(np.uint8) * 255, (ocols, orows), interpolation=cv2.INTER_AREA)
    occ = (small > 20).astype(np.uint8)
    occ = cv2.dilate(occ, np.ones((3, 3), np.uint8))
    meta = {
        "occ": {"cols": ocols, "rows": orows, "data": occ.tolist()},
        "clip": clip,
        "frame": n,
        "frameCount": total,
        "fps": fps,
        "source": {"width": sw, "height": sh},
        "crop": {"x": cx0, "y": cy0, "width": cw, "height": ch},
        "comp": {"width": comp_w, "height": comp_h},
        "personBBoxNorm": nb,
    }
    (OUT / "meta").mkdir(parents=True, exist_ok=True)
    (OUT / "meta" / f"{clip}.json").write_text(json.dumps(meta, indent=2))
    print(f"{clip}: frame {n}, crop {cx0},{cy0} {cw}x{ch}, person bbox(norm) {[round(v,2) for v in nb]}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("poses")
    a.add_argument("clips", nargs="+")
    a.add_argument("--interval", type=float, default=0.05)
    b = sub.add_parser("sheet")
    b.add_argument("clips", nargs="+")
    b.add_argument("--count", type=int, default=12)
    c = sub.add_parser("frame")
    c.add_argument("clip")
    c.add_argument("n", type=int)
    c.add_argument("--w", type=int, default=0)
    c.add_argument("--h", type=int, default=0)
    c.add_argument("--margin", type=float, default=1.5, help="crop = person bbox * margin")
    c.add_argument("--model", default="u2net_human_seg", help="rembg model (birefnet-portrait for dark legs)")
    c.add_argument("--crop", default=None, help="x,y,w,h in source pixels (overrides auto)")
    args = ap.parse_args()
    if args.cmd == "poses":
        cmd_poses(args.clips, args.interval)
    elif args.cmd == "sheet":
        cmd_sheet(args.clips, args.count)
    else:
        cap = cv2.VideoCapture(str(src(args.clip)))
        w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        cap.release()
        # Composition is 1080x1920 (portrait) or 1920x1080 (landscape).
        cw, ch = (args.w, args.h) if args.w else ((1920, 1080) if w > h else (1080, 1920))
        cmd_frame(args.clip, args.n, cw, ch, args.margin, args.crop, args.model)


if __name__ == "__main__":
    main()
