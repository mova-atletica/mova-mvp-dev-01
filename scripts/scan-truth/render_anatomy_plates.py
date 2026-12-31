#!/usr/bin/env python3
"""Render frost-ready anatomical skeleton plates for Nico hubs.

Writes PNG plates next to the scan-truth pack, leaving Higgsfield plates in
_v7.4/reg untouched.

Credit: BodyParts3D, © The Database Center for Life Science licensed under
CC Attribution 4.0 International
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Optional

from PIL import Image, ImageDraw

from anatomy_skeleton import (
    ATTRIBUTION,
    STYLE_LABELS,
    STYLES,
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


def repo_root() -> Path:
    return Path(__file__).resolve().parents[2]


def pack_root() -> Path:
    return Path.home() / "Downloads" / "mova-scan-truth"


def parse_hubs(spec: str) -> list[int]:
    if ":" in spec or "-" in spec:
        start_s, rest = spec.split("-", 1)
        end_s, step_s = rest.split(":")
        return list(range(int(start_s), int(end_s) + 1, int(step_s)))
    return [int(x) for x in spec.split(",") if x.strip()]


def load_pose_doc(angle: str) -> dict:
    path = repo_root() / ".tmp" / "scan-truth" / "poses" / f"nico-shoulder-{angle}-mp33.json"
    if not path.is_file():
        raise SystemExit(f"Missing pose JSON {path}. Run bake_mp33_poses.py")
    return json.loads(path.read_text(encoding="utf-8"))


def side_by_side(
    clean: Image.Image,
    anatomy: Image.Image,
    hf: Optional[Image.Image],
    overlay: Image.Image,
) -> Image.Image:
    w, h = clean.size
    cols = [clean.convert("RGB"), anatomy.convert("RGB"), overlay.convert("RGB")]
    labels = ["clean hub", "anatomical plate", "overlay"]
    if hf is not None:
        cols.insert(2, hf.convert("RGB").resize((w, h)))
        labels.insert(2, "HF registered")
    canvas = Image.new("RGB", (w * len(cols), h + 36), (20, 20, 20))
    draw = ImageDraw.Draw(canvas)
    for i, (im, lab) in enumerate(zip(cols, labels)):
        canvas.paste(im.resize((w, h)), (i * w, 36))
        draw.text((i * w + 12, 10), lab, fill=(240, 240, 240))
    return canvas


def style_dir(out_dir: Path, style: str) -> Path:
    if style == "gray":
        return out_dir
    return out_dir / style


def plate_name(angle: str, key: str) -> str:
    return f"skeleton-{angle}-f{key}.png"


def render_one(
    asset,
    pack: Path,
    angle: str,
    hub: int,
    pose_doc: dict,
    out_dir: Path,
    proof_dir: Optional[Path],
    styles: tuple[str, ...] = STYLES,
) -> dict:
    key = f"{hub:03d}"
    frame = pose_doc["frames"].get(key)
    clean_path = pack / "_v7.3" / "hubs" / f"clean-{angle}-f{key}.png"
    if not clean_path.is_file():
        return {"ok": False, "angle": angle, "hub": hub, "reason": f"missing {clean_path}"}
    clean = Image.open(clean_path).convert("RGB")
    width, height = clean.size
    if not frame or not frame.get("ok"):
        return {
            "ok": False,
            "angle": angle,
            "hub": hub,
            "reason": (frame or {}).get("reason", "no pose"),
        }
    pose = stabilize_pose(frame, width, height)
    fitted, meta = fit_skeleton(asset, pose)
    coef, _pred, cam_err = fit_camera(pose)
    corr, snap_err = fit_image_correction(pose, coef)
    nose_world = meta.pop("head_nose_world")
    head_snap = compute_head_snap(asset, fitted, pose, coef, corr, nose_world)
    meta["head_snap_scale"] = round(float(head_snap["scale"]), 4)
    meta["head_scale_effective"] = round(
        float(meta["head_scale"]) * float(head_snap["scale"]), 4
    )
    out_dir.mkdir(parents=True, exist_ok=True)
    plates: dict[str, Image.Image] = {}
    paths: dict[str, str] = {}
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
        dest = style_dir(out_dir, style)
        dest.mkdir(parents=True, exist_ok=True)
        out_path = dest / plate_name(angle, key)
        plate.save(out_path)
        plates[style] = plate
        paths[style] = str(out_path)
    gray = plates.get("gray") or next(iter(plates.values()))
    result = {
        "ok": True,
        "angle": angle,
        "hub": hub,
        "path": paths.get("gray", next(iter(paths.values()))),
        "paths": paths,
        "styles": list(styles),
        "camera_px_err": round(cam_err, 2),
        "image_snap_px_err": round(snap_err, 2),
        **meta,
    }
    if proof_dir is not None:
        proof_dir.mkdir(parents=True, exist_ok=True)
        hf_path = pack / "_v7.4" / "reg" / f"skeleton-{angle}-f{key}.png"
        hf = Image.open(hf_path) if hf_path.is_file() else None
        overlays = {}
        for style, plate in plates.items():
            overlay = overlay_on_clean(clean, plate, style=style)
            overlay_path = proof_dir / f"overlay-{angle}-f{key}-{style}.png"
            overlay.save(overlay_path)
            overlays[style] = str(overlay_path)
            if style == "gray":
                overlay.save(proof_dir / f"overlay-{angle}-f{key}.png")
        sheet = side_by_side(clean, gray.convert("RGB"), hf, Image.open(overlays.get("gray", next(iter(overlays.values())))))
        sheet_path = proof_dir / f"compare-{angle}-f{key}.png"
        # Keep proof sheets readable; full 1080-wide columns are huge.
        sheet.thumbnail((2400, 1400), Image.Resampling.LANCZOS)
        sheet.save(sheet_path)
        result["proof"] = str(sheet_path)
        result["overlay"] = str(proof_dir / f"overlay-{angle}-f{key}.png")
        result["overlays"] = overlays
    return result


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--pack", type=Path, default=pack_root())
    p.add_argument("--angles", default="side,front")
    p.add_argument("--hubs", default="10-260:10")
    p.add_argument(
        "--out",
        type=Path,
        default=None,
        help="Default: <pack>/_v7.5/anatomy",
    )
    p.add_argument("--proof-dir", type=Path, default=None)
    p.add_argument(
        "--styles",
        default="gray,xray,metallic,bone",
        help="Comma-separated styles: gray, xray, metallic, bone",
    )
    p.add_argument("--skip-fetch-check", action="store_true")
    args = p.parse_args(argv)
    styles = tuple(s.strip() for s in args.styles.split(",") if s.strip())
    bad = [s for s in styles if s not in STYLES]
    if bad:
        raise SystemExit(f"Unknown styles {bad}. Use {', '.join(STYLES)}")

    bones = vendor_dir() / "bones"
    if not bones.is_dir() or not any(bones.glob("*.obj")):
        raise SystemExit("BodyParts3D bones missing. Run fetch_bodyparts3d_skeleton.py")

    out_dir = args.out or (args.pack / "_v7.5" / "anatomy")
    hubs = parse_hubs(args.hubs)
    asset = load_skeleton(bones)
    print(f"loaded {len(asset.meshes)} bone meshes")
    print(ATTRIBUTION)

    results = []
    failures = []
    for angle in [a.strip() for a in args.angles.split(",") if a.strip()]:
        pose_doc = load_pose_doc(angle)
        for hub in hubs:
            rec = render_one(
                asset,
                args.pack,
                angle,
                hub,
                pose_doc,
                out_dir,
                args.proof_dir,
                styles,
            )
            results.append(rec)
            status = "ok" if rec.get("ok") else "FAIL"
            extra = rec.get("reason") or f"cam_err={rec.get('camera_px_err')}px"
            print(f"{status} {angle} f{hub:03d} {extra}")
            if not rec.get("ok"):
                failures.append(rec)

    summary = {
        "attribution": ATTRIBUTION,
        "styles": {style: STYLE_LABELS[style] for style in styles},
        "rendered": sum(1 for r in results if r.get("ok")),
        "plates_written": sum(len(r.get("paths") or {}) for r in results if r.get("ok")),
        "failed": failures,
        "results": results,
        "out": str(out_dir),
    }
    summary_path = out_dir / "render_summary.json"
    out_dir.mkdir(parents=True, exist_ok=True)
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    styles_doc = {
        "attribution": ATTRIBUTION,
        "default": "gray",
        "styles": {
            "gray": {
                "label": STYLE_LABELS["gray"],
                "pattern": "skeleton-{angle}-f{hub}.png",
            },
            "xray": {
                "label": STYLE_LABELS["xray"],
                "pattern": "xray/skeleton-{angle}-f{hub}.png",
            },
            "metallic": {
                "label": STYLE_LABELS["metallic"],
                "pattern": "metallic/skeleton-{angle}-f{hub}.png",
            },
            "bone": {
                "label": STYLE_LABELS["bone"],
                "pattern": "bone/skeleton-{angle}-f{hub}.png",
            },
        },
    }
    (out_dir / "styles.json").write_text(json.dumps(styles_doc, indent=2), encoding="utf-8")
    print(
        f"rendered {summary['rendered']} hubs, {summary['plates_written']} plates → {out_dir}"
    )
    if failures:
        print(f"{len(failures)} failures")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
