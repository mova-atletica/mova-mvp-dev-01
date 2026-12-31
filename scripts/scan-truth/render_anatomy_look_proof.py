#!/usr/bin/env python3
"""Render anatomy look-approval stills for a small set of Nico hubs.

Keeps the current fitted meshes, camera, and gray fit plate. Writes overlays
and a contact sheet for x-ray and ivory bone review.

Credit: BodyParts3D, © The Database Center for Life Science licensed under
CC Attribution 4.0 International
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from anatomy_skeleton import (
    ATTRIBUTION,
    compute_head_snap,
    fit_camera,
    fit_image_correction,
    fit_skeleton,
    load_skeleton,
    overlay_on_clean,
    render_plate,
    stabilize_pose,
)
from fetch_bodyparts3d_skeleton import vendor_dir
from render_anatomy_plates import load_pose_doc, pack_root, repo_root

LOOK_HUBS = (("front", 80), ("side", 80), ("front", 40), ("side", 120))


def look_dir() -> Path:
    return repo_root() / ".tmp" / "scan-truth" / "anatomy-proof" / "look"


def _font(size: int) -> ImageFont.ImageFont:
    for path in (
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/Library/Fonts/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def _fit_one(asset, pack: Path, angle: str, hub: int, pose_doc: dict):
    key = f"{hub:03d}"
    frame = pose_doc["frames"].get(key)
    clean_path = pack / "_v7.3" / "hubs" / f"clean-{angle}-f{key}.png"
    if not clean_path.is_file():
        raise SystemExit(f"missing {clean_path}")
    clean = Image.open(clean_path).convert("RGB")
    width, height = clean.size
    if not frame or not frame.get("ok"):
        raise SystemExit(f"no pose for {angle} f{key}")
    pose = stabilize_pose(frame, width, height)
    fitted, meta = fit_skeleton(asset, pose)
    coef, _pred, _cam_err = fit_camera(pose)
    corr, _snap_err = fit_image_correction(pose, coef)
    nose_world = meta.pop("head_nose_world")
    head_snap = compute_head_snap(asset, fitted, pose, coef, corr, nose_world)
    return clean, fitted, coef, corr, head_snap


def _label_tile(im: Image.Image, label: str, tile_w: int) -> Image.Image:
    rgb = im.convert("RGB")
    scale = tile_w / rgb.size[0]
    tile_h = max(1, int(round(rgb.size[1] * scale)))
    tile = rgb.resize((tile_w, tile_h), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (tile_w, tile_h + 28), (18, 18, 18))
    canvas.paste(tile, (0, 28))
    draw = ImageDraw.Draw(canvas)
    draw.text((8, 6), label, fill=(236, 236, 236), font=_font(14))
    return canvas


def build_sheet(rows: list[list[tuple[str, Image.Image]]], dest: Path) -> None:
    tile_w = 240
    labeled_rows = []
    for row in rows:
        labeled_rows.append([_label_tile(im, lab, tile_w) for lab, im in row])
    row_h = labeled_rows[0][0].size[1]
    cols = len(labeled_rows[0])
    header_h = 64
    footer_h = 36
    sheet = Image.new(
        "RGB",
        (cols * tile_w, header_h + len(labeled_rows) * row_h + footer_h),
        (12, 12, 12),
    )
    draw = ImageDraw.Draw(sheet)
    draw.text((16, 12), "Anatomy look approval", fill=(245, 245, 245), font=_font(22))
    draw.text(
        (16, 40),
        "Gray is the fit reference. New x-ray and ivory bone are display looks.",
        fill=(190, 190, 190),
        font=_font(13),
    )
    y = header_h
    for labeled in labeled_rows:
        for i, tile in enumerate(labeled):
            sheet.paste(tile, (i * tile_w, y))
        y += row_h
    draw.text((16, y + 10), ATTRIBUTION, fill=(170, 170, 170), font=_font(12))
    dest.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(dest)


def render_looks(pack: Path, out_dir: Path) -> dict:
    bones = vendor_dir() / "bones"
    if not bones.is_dir() or not any(bones.glob("*.obj")):
        raise SystemExit("BodyParts3D bones missing. Run fetch_bodyparts3d_skeleton.py")
    asset = load_skeleton(bones)
    print(f"loaded {len(asset.meshes)} bone meshes")
    print(ATTRIBUTION)
    out_dir.mkdir(parents=True, exist_ok=True)
    pose_docs = {angle: load_pose_doc(angle) for angle, _hub in LOOK_HUBS}
    anatomy = pack / "_v7.5" / "anatomy"
    rows = []
    written = []
    for angle, hub in LOOK_HUBS:
        key = f"{hub:03d}"
        clean, fitted, coef, corr, head_snap = _fit_one(
            asset, pack, angle, hub, pose_docs[angle]
        )
        width, height = clean.size
        gray_path = anatomy / f"skeleton-{angle}-f{key}.png"
        xray_cur_path = anatomy / "xray" / f"skeleton-{angle}-f{key}.png"
        metal_path = anatomy / "metallic" / f"skeleton-{angle}-f{key}.png"
        gray = Image.open(gray_path)
        xray_cur = Image.open(xray_cur_path)
        metal = Image.open(metal_path)
        xray_new = render_plate(
            asset,
            fitted,
            coef,
            width,
            height,
            image_corr=corr,
            style="xray",
            head_snap=head_snap,
        )
        bone_new = render_plate(
            asset,
            fitted,
            coef,
            width,
            height,
            image_corr=corr,
            style="bone",
            head_snap=head_snap,
        )
        overlays = {
            "gray": overlay_on_clean(clean, gray, style="gray"),
            "xray-current": overlay_on_clean(clean, xray_cur, style="xray-legacy"),
            "xray-new": overlay_on_clean(clean, xray_new, style="xray"),
            "metallic-current": overlay_on_clean(clean, metal, style="metallic"),
            "bone-new": overlay_on_clean(clean, bone_new, style="bone"),
        }
        clean_out = out_dir / f"clean-{angle}-f{key}.png"
        clean.save(clean_out)
        written.append(str(clean_out))
        xray_plate = out_dir / f"plate-{angle}-f{key}-xray-new.png"
        bone_plate = out_dir / f"plate-{angle}-f{key}-bone-new.png"
        xray_new.save(xray_plate)
        bone_new.save(bone_plate)
        written.extend([str(xray_plate), str(bone_plate)])
        for name, overlay in overlays.items():
            path = out_dir / f"overlay-{angle}-f{key}-{name}.png"
            overlay.save(path)
            written.append(str(path))
        rows.append(
            [
                (f"{angle} f{key} clean", clean),
                ("gray fit", overlays["gray"]),
                ("x-ray current", overlays["xray-current"]),
                ("x-ray new", overlays["xray-new"]),
                ("metallic current", overlays["metallic-current"]),
                ("bone new", overlays["bone-new"]),
            ]
        )
        print(f"ok {angle} f{key}")
    sheet_path = out_dir / "approval-sheet.png"
    build_sheet(rows, sheet_path)
    summary = {
        "attribution": ATTRIBUTION,
        "sheet": str(sheet_path),
        "files": written,
        "hubs": [{"angle": a, "hub": h} for a, h in LOOK_HUBS],
    }
    (out_dir / "look_summary.json").write_text(
        json.dumps(summary, indent=2), encoding="utf-8"
    )
    print(f"wrote {sheet_path}")
    return summary


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pack", type=Path, default=pack_root())
    p.add_argument("--out", type=Path, default=None)
    args = p.parse_args(argv)
    render_looks(args.pack, args.out or look_dir())
    return 0


if __name__ == "__main__":
    sys.exit(main())
