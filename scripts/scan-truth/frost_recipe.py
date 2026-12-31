#!/usr/bin/env python3
"""Frost-lab recipe: render one still or a sequence from JSON knobs (no HF)."""

from __future__ import annotations

import json
import math
import subprocess
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from frost_glass import color_split_ghost, frost_field, glass_cutout, tint_rgba
from draw_overlays import draw_overlay_rgba

SourceKind = str  # clean | skeleton | skeleton_anatomy | ghost


def _deep_merge(base: dict, over: Optional[dict]) -> dict:
    out = dict(base)
    if not over:
        return out
    for k, v in over.items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def default_knobs() -> dict:
    return {
        "surface": {
            "blur": 32.0,
            "grain": 12.0,
            "desat": 0.9,
            "mono": True,
        },
        "peek": {
            "enabled": True,
            "xFrac": 0.48,
            "yFrac": 0.10,
            "wFrac": 0.32,
            "hFrac": 0.42,
            "source": "clean",
            "blur": 0.0,
            "grain": 0.0,
            "grade": "none",  # none | cyan_orange | warm | cool | invert
            "gradeStrength": 0.55,
            "bleed": ["right"],  # multi-select: left | right | top | bottom
            "bleedPx": 220,
        },
        "behind": {"source": "ghost", "invert": False, "color": False},  # clean | skeleton | ghost
        "ghost": {
            "lags": [-18, -12, -6, 0],
            "spreadPx": 4,
            "tintStrength": 0.7,
            "streak": True,
            "bg": [20, 28, 36],
        },
        "overlays": {
            "behindGlass": {"enabled": False, "opacity": 0.95, "skeleton": True, "mobility": False},
            "peek": {"enabled": False, "opacity": 0.95, "skeleton": True, "mobility": False},
            "overGlass": {"enabled": False, "opacity": 0.95, "skeleton": True, "mobility": False},
        },
        "chrome": {
            "border": 2,
            "reticle": True,
            "texts": [
                {
                    "text": "who\nare\nyou",
                    "xFrac": 0.04,
                    "yFrac": 0.06,
                    "sizePx": 22,
                    "typeface": "roboto",
                    "color": "#ffffff",
                },
            ],
        },
        "invertFrame": False,
        "hold_s": 0.35,
    }


def pack_paths(pack: Path) -> dict:
    root = Path(__file__).resolve().parents[2]
    return {
        "pack": pack,
        "hubs": pack / "_v7.3" / "hubs",
        "reg": pack / "_v7.4" / "reg",
        "anatomy": pack / "_v7.5" / "anatomy",
        "mattes": {
            "side": root / ".tmp" / "scan-truth" / "mattes" / "side",
            "front": root / ".tmp" / "scan-truth" / "mattes" / "front",
        },
    }


def load_clean(paths: dict, angle: str, hub: int) -> Image.Image:
    p = paths["hubs"] / f"clean-{angle}-f{hub:03d}.png"
    if not p.exists():
        raise FileNotFoundError(p)
    return Image.open(p).convert("RGB")


def load_skeleton(paths: dict, angle: str, hub: int) -> Image.Image:
    p = paths["reg"] / f"skeleton-{angle}-f{hub:03d}.png"
    if not p.exists():
        # fall back to HF unregistered
        p = paths["pack"] / "_v7.3" / "hf" / f"skeleton-{angle}-f{hub:03d}.png"
    return Image.open(p).convert("RGB")


def anatomy_style(knobs: dict | None) -> str:
    raw = (knobs or {}).get("anatomyStyle") or "gray"
    return raw if raw in ("gray", "xray", "metallic", "bone") else "gray"


def load_skeleton_anatomy(
    paths: dict, angle: str, hub: int, style: str = "gray"
) -> Image.Image:
    name = f"skeleton-{angle}-f{hub:03d}.png"
    if style in ("xray", "metallic", "bone"):
        p = paths["anatomy"] / style / name
    else:
        p = paths["anatomy"] / name
    if p.exists():
        return Image.open(p)
    return load_skeleton(paths, angle, hub)


def anatomy_plate(
    paths: dict, angle: str, hub: int, knobs: dict, clean: Image.Image
) -> Image.Image:
    """Gray and metallic replace the plate. X-ray and bone composite over the clean hub."""
    style = anatomy_style(knobs)
    sk = load_skeleton_anatomy(paths, angle, hub, style)
    if style in ("xray", "bone") and sk.mode == "RGBA":
        base = clean.convert("RGBA")
        plate = sk.resize(base.size, Image.Resampling.LANCZOS)
        return Image.alpha_composite(base, plate).convert("RGB")
    return sk.convert("RGB")


def load_matte(paths: dict, angle: str, frame: int) -> Image.Image:
    p = paths["mattes"][angle] / f"{frame:06d}.png"
    if not p.exists():
        raise FileNotFoundError(p)
    return Image.open(p).convert("RGBA")


def peek_rect(w: int, h: int, peek: dict) -> Tuple[int, int, int, int]:
    x0 = int(w * float(peek.get("xFrac", 0.48)))
    y0 = int(h * float(peek.get("yFrac", 0.1)))
    x1 = x0 + int(w * float(peek.get("wFrac", 0.32)))
    y1 = y0 + int(h * float(peek.get("hFrac", 0.42)))
    return max(0, x0), max(0, y0), min(w, x1), min(h, y1)


def invert_luminance_bw(img: Image.Image, strength: float = 1.0) -> Image.Image:
    """Rule: invert is always B/W — luminance → grey → invert (never RGB flip)."""
    arr = np.asarray(img.convert("RGB")).astype(np.float32)
    y = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]
    inv = 255.0 - y
    s = float(max(0.0, min(1.0, strength)))
    out = (1.0 - s) * y + s * inv
    stacked = np.stack([out, out, out], axis=-1)
    return Image.fromarray(np.clip(stacked, 0, 255).astype(np.uint8))


def apply_grade(img: Image.Image, grade: str, strength: float) -> Image.Image:
    if grade in (None, "none") or strength <= 0:
        return img
    if grade == "invert":
        return invert_luminance_bw(img, strength)
    arr = np.asarray(img.convert("RGB")).astype(np.float32)
    if grade == "cyan_orange":
        # split: cooler left / warmer right
        w = arr.shape[1]
        x = np.linspace(0, 1, w)[None, :, None]
        cool = np.array([80, 200, 230], dtype=np.float32)
        warm = np.array([255, 140, 60], dtype=np.float32)
        tint = cool * (1 - x) + warm * x
        arr = (1 - strength) * arr + strength * (0.45 * arr + 0.55 * tint)
    elif grade == "warm":
        tint = np.array([255, 160, 80], dtype=np.float32)
        arr = (1 - strength) * arr + strength * (0.5 * arr + 0.5 * tint)
    elif grade == "cool":
        tint = np.array([80, 190, 230], dtype=np.float32)
        arr = (1 - strength) * arr + strength * (0.5 * arr + 0.5 * tint)
    return Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8))


def soft_peek(img: Image.Image, blur: float, grain: float) -> Image.Image:
    out = img.convert("RGB")
    if blur and blur > 0:
        out = out.filter(ImageFilter.GaussianBlur(radius=float(blur)))
    if grain and grain > 0:
        arr = np.asarray(out).astype(np.float32)
        rng = np.random.default_rng(11)
        arr = np.clip(arr + rng.normal(0, grain, arr.shape), 0, 255)
        out = Image.fromarray(arr.astype(np.uint8))
    return out


def build_behind(
    paths: dict,
    angle: str,
    hub: int,
    knobs: dict,
) -> Image.Image:
    behind = knobs.get("behind") or {}
    src = behind.get("source") or "clean"
    clean = load_clean(paths, angle, hub)
    w, h = clean.size
    if src == "skeleton_anatomy":
        sk = anatomy_plate(paths, angle, hub, knobs, clean)
        return sk.resize((w, h), Image.Resampling.LANCZOS)
    if src == "skeleton":
        sk = load_skeleton(paths, angle, hub)
        return sk.resize((w, h), Image.Resampling.LANCZOS)
    if src == "ghost":
        return _ghost_plate(paths, angle, hub, clean, knobs, peek_mode=False)
    return clean


def _ghost_plate(
    paths: dict,
    angle: str,
    hub: int,
    clean: Image.Image,
    knobs: dict,
    *,
    peek_mode: bool,
) -> Image.Image:
    """Build ghost stack. peek_mode matches web: clean + trails only (no now/streak)."""
    g = knobs.get("ghost") or {}
    lags = list(g.get("lags") or [-18, -12, -6, 0])
    spread = int(g.get("spreadPx") or 0)
    tint = float(g.get("tintStrength") if g.get("tintStrength") is not None else 0.7)
    streak = bool(g.get("streak", True))
    mattes = []
    offsets = []
    n = len(lags)
    for i, lag in enumerate(lags):
        fi = max(0, hub + int(lag))
        try:
            mattes.append(load_matte(paths, angle, fi))
        except FileNotFoundError:
            continue
        t = i / max(n - 1, 1)
        dx = int(-spread * (1 - t) + spread * 0.25 * t)
        offsets.append((dx, 0))
    if not mattes:
        return clean
    return color_split_ghost(
        clean,
        mattes,
        offsets,
        cyan=(80, 200, 230),
        orange=(255, 140, 60),
        tint_strength=tint,
        include_now=not peek_mode,
        include_streak=(not peek_mode) and streak,
    )


def _ghost_spill_rgba(
    paths: dict,
    angle: str,
    hub: int,
    knobs: dict,
    size: Tuple[int, int],
    peek_img: Optional[Image.Image] = None,
) -> Optional[Image.Image]:
    """Transparent ghost spill for peek∪bleed.

    Trails first, then the peek plate masked by the current person matte.
    Do NOT paste the raw rembg "now" matte on top — that wiped the
    double-exposure trails inside the body (preview peek keeps them).
    """
    g = knobs.get("ghost") or {}
    lags = list(g.get("lags") or [-18, -12, -6, 0])
    spread = int(g.get("spreadPx") or 0)
    tint = float(g.get("tintStrength") if g.get("tintStrength") is not None else 0.7)
    w, h = size
    mattes: List[Image.Image] = []
    offsets: List[Tuple[int, int]] = []
    n = len(lags)
    for i, lag in enumerate(lags):
        fi = max(0, hub + int(lag))
        try:
            mattes.append(load_matte(paths, angle, fi))
        except FileNotFoundError:
            continue
        t = i / max(n - 1, 1)
        dx = int(-spread * (1 - t) + spread * 0.25 * t)
        offsets.append((dx, 0))
    if not mattes:
        return None
    canvas = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    mid = len(mattes) / 2
    for i, (m, (dx, dy)) in enumerate(zip(mattes, offsets)):
        if i == len(mattes) - 1:
            continue
        op = 0.25 + 0.45 * (i / max(len(mattes) - 1, 1))
        tinted = tint_rgba(
            m.convert("RGBA").resize((w, h), Image.Resampling.LANCZOS),
            (80, 200, 230) if i < mid else (255, 140, 60),
            tint,
        )
        a = np.array(tinted, dtype=np.uint8, copy=True)
        a[:, :, 3] = (a[:, :, 3].astype(np.float32) * op).astype(np.uint8)
        tinted = Image.fromarray(a, "RGBA")
        layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        layer.paste(tinted, (dx, dy), tinted)
        canvas = Image.alpha_composite(canvas, layer)
    now = mattes[-1].convert("RGBA").resize((w, h), Image.Resampling.LANCZOS)
    # Body = peek plate (already clean+trails) cut by person alpha — keeps ghosts.
    if peek_img is not None:
        plate = peek_img.convert("RGB").resize((w, h), Image.Resampling.LANCZOS)
        body = Image.new("RGBA", (w, h), (0, 0, 0, 0))
        body.paste(plate, (0, 0), now.split()[-1])
        return Image.alpha_composite(canvas, body)
    return Image.alpha_composite(canvas, now)


def build_peek_source(
    paths: dict,
    angle: str,
    hub: int,
    knobs: dict,
    size: Tuple[int, int],
) -> Image.Image:
    peek = knobs.get("peek") or {}
    src = peek.get("source") or "clean"
    if src == "skeleton_anatomy":
        clean = load_clean(paths, angle, hub)
        img = anatomy_plate(paths, angle, hub, knobs, clean)
    elif src == "skeleton":
        img = load_skeleton(paths, angle, hub)
    elif src == "ghost":
        # Web parity: clean "now" + lagged echoes only (no now-matte / streak)
        clean = load_clean(paths, angle, hub)
        img = _ghost_plate(paths, angle, hub, clean, knobs, peek_mode=True)
    else:
        img = load_clean(paths, angle, hub)
    img = img.resize(size, Image.Resampling.LANCZOS)
    img = soft_peek(img, float(peek.get("blur") or 0), float(peek.get("grain") or 0))
    img = apply_grade(
        img,
        str(peek.get("grade") or "none"),
        float(peek.get("gradeStrength") or 0),
    )
    return img


def _overlay_visual_config(layer: dict) -> dict:
    """Minimal visualConfig for draw_overlay_rgba from frost overlay knobs."""
    effects = []
    if layer.get("skeleton", True):
        cfg: dict = {
            "showBones": layer.get("showBones", True) is not False,
            "showJoints": layer.get("showJoints", True) is not False,
            "boneColor": layer.get("boneColor") or "#00ff9d",
            "jointColor": layer.get("jointColor") or "#00ff00",
            "boneWeight": int(layer.get("boneWeight") or 2),
            "jointSize": int(layer.get("jointSize") or 4),
            "boneLineStyle": layer.get("boneLineStyle") or "solid",
        }
        bones = layer.get("selectedBones")
        joints = layer.get("selectedJoints")
        if isinstance(bones, list) and len(bones) > 0:
            cfg["selectedBones"] = bones
        if isinstance(joints, list) and len(joints) > 0:
            cfg["selectedJoints"] = joints
        effects.append(
            {
                "id": "skeleton-overlay",
                "enabled": True,
                "config": cfg,
            }
        )
    if layer.get("mobility"):
        effects.append(
            {
                "id": "mobility-geometry",
                "enabled": True,
                "config": {
                    "mobilityGeometryAxes": [
                        {"target": t, "orient": "vertical", "lineLength": 360, "color": layer.get("axisColor") or "#ffffff", "opacity": 0.85}
                        for t in ("left_shoulder", "right_shoulder", "left_hip", "right_hip")
                    ],
                    "mobilityGeometryArcs": [
                        {"joint": "left_shoulder", "arcRadius": 48, "color": layer.get("axisColor") or "#ffffff"},
                        {"joint": "right_shoulder", "arcRadius": 48, "color": layer.get("axisColor") or "#ffffff"},
                    ],
                },
            }
        )
    return {"effects": effects}


def _load_hub_keypoints(paths: dict, angle: str, hub: int) -> List[dict]:
    root = Path(__file__).resolve().parents[2]
    pose_path = root / ".tmp" / "scan-truth" / "poses" / f"nico-shoulder-{angle}-poses.json"
    if not pose_path.exists():
        return []
    doc = json.loads(pose_path.read_text())
    interval = float(doc.get("frameIntervalSec") or 0.1)
    idx = max(0, int(round((hub / 30.0) / interval)))
    poses = doc.get("poses") or []
    if not poses:
        return []
    idx = min(idx, len(poses) - 1)
    return list(poses[idx].get("keypoints") or [])


def _maybe_overlay(size: Tuple[int, int], keypoints: List[dict], layer: Optional[dict]) -> Optional[Image.Image]:
    if not layer or not layer.get("enabled") or not keypoints:
        return None
    ov = draw_overlay_rgba(size, keypoints, _overlay_visual_config(layer))
    op = float(layer.get("opacity") or 1)
    if op < 0.999:
        a = np.array(ov, dtype=np.uint8, copy=True)
        a[:, :, 3] = (a[:, :, 3].astype(np.float32) * op).astype(np.uint8)
        ov = Image.fromarray(a, "RGBA")
    return ov


def render_still(
    paths: dict,
    angle: str,
    hub: int,
    knobs: dict,
) -> Image.Image:
    knobs = _deep_merge(default_knobs(), knobs)
    behind = build_behind(paths, angle, hub, knobs)
    w, h = behind.size
    keypoints = _load_hub_keypoints(paths, angle, hub)
    overlays = knobs.get("overlays") or {}

    behind_ov = _maybe_overlay((w, h), keypoints, overlays.get("behindGlass"))
    if behind_ov is not None:
        behind = Image.alpha_composite(behind.convert("RGBA"), behind_ov).convert("RGB")

    behind_knobs = knobs.get("behind") or {}
    if behind_knobs.get("invert"):
        behind = invert_luminance_bw(behind)

    surface = knobs.get("surface") or {}
    keep_color = bool(behind_knobs.get("color"))
    frost = frost_field(
        behind,
        blur=float(surface.get("blur") or 32),
        desat=0.0 if keep_color else float(surface.get("desat") or 0.9),
        grain=float(surface.get("grain") or 12),
        mono=False if keep_color else bool(surface.get("mono", True)),
    )
    peek = knobs.get("peek") or {}
    peek_on = peek.get("enabled", True) is not False
    peek_img = None
    peek_ov = None
    rect = peek_rect(w, h, peek)
    if peek_on:
        peek_img = build_peek_source(paths, angle, hub, knobs, (w, h))
        peek_ov = _maybe_overlay((w, h), keypoints, overlays.get("peek"))
        if peek_ov is not None:
            peek_img = Image.alpha_composite(peek_img.convert("RGBA"), peek_ov).convert("RGB")
    chrome = knobs.get("chrome") or {}
    texts = []
    for t in chrome.get("texts") or []:
        texts.append(
            {
                "text": str(t.get("text") or ""),
                "x": int(w * float(t.get("xFrac", 0.04))),
                "y": int(h * float(t.get("yFrac", 0.08))),
                "sizePx": int(t.get("sizePx") or 22),
                "typeface": str(t.get("typeface") or "roboto"),
                "color": str(t.get("color") or "#ffffff"),
            }
        )

    if not peek_on:
        # Glass only: no peek window, bleed, frame, or in-peek overlay.
        out = frost.convert("RGB")
    else:
        # Web always has matte0 when available → body composited over peek∪chrome.
        matte = None
        try:
            matte = load_matte(paths, angle, hub)
        except FileNotFoundError:
            pass

        spill_rgba = None
        bleed = peek.get("bleed")  # list of edges, or legacy string
        bleed_px = int(peek.get("bleedPx") or 0)
        if str(peek.get("source") or "") == "ghost":
            # Trails + peek plate masked by person (keeps double-exposure ghosts)
            spill_rgba = _ghost_spill_rgba(
                paths, angle, hub, knobs, (w, h), peek_img=peek_img
            )
            if spill_rgba is not None and matte is None:
                try:
                    matte = load_matte(paths, angle, hub)
                except FileNotFoundError:
                    pass

        out = glass_cutout(
            peek_img,
            frost=frost,
            rect=rect,
            border=int(chrome.get("border") or 2),
            reticle=bool(chrome.get("reticle", True)),
            texts=None,  # text after over-glass overlays
            mono_frost=False,  # frost already prepared
            blur=float(surface.get("blur") or 32),
            bleed=bleed,
            bleed_px=bleed_px,
            matte=matte,
            spill_rgba=spill_rgba,
        )
    over_ov = _maybe_overlay((w, h), keypoints, overlays.get("overGlass"))
    if over_ov is not None:
        out = Image.alpha_composite(out.convert("RGBA"), over_ov).convert("RGB")
    # Chrome text on top of overlays
    if texts:
        from frost_glass import _load_font, _parse_hex_color

        draw = ImageDraw.Draw(out)
        for item in texts:
            label = str(item.get("text") or "")
            if not label:
                continue
            size = int(item.get("sizePx") or 22)
            font = _load_font(str(item.get("typeface") or "roboto"), size)
            color = _parse_hex_color(str(item.get("color") or "#ffffff"))
            tx, ty = int(item.get("x") or 0), int(item.get("y") or 0)
            line_h = int(size * 1.25)
            y = ty
            for line in label.split("\n"):
                draw.text((tx, y), line, fill=color, font=font)
                y += line_h
    if knobs.get("invertFrame"):
        out = invert_luminance_bw(out)
    return out


def render_recipe(
    recipe: dict,
    out_dir: Path,
    pack: Optional[Path] = None,
) -> Tuple[List[Path], Optional[Path]]:
    """Render sequence stills + optional concat MP4. Returns (stills, mp4_or_none)."""
    pack = Path(pack or recipe.get("pack") or Path.home() / "Downloads" / "mova-scan-truth").expanduser()
    paths = pack_paths(pack)
    defaults = _deep_merge(default_knobs(), recipe.get("defaults") or {})
    seq = recipe.get("sequence") or []
    if not seq:
        raise ValueError("recipe.sequence is empty")

    out_dir = out_dir.expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    stills: List[Path] = []
    holds: List[float] = []
    for i, beat in enumerate(seq):
        angle = beat["angle"]
        hub = int(beat["hub"])
        knobs = _deep_merge(defaults, {k: v for k, v in beat.items() if k not in ("angle", "hub")})
        frame = render_still(paths, angle, hub, knobs)
        dest = out_dir / f"{i:03d}-{angle}-f{hub:03d}.png"
        frame.save(dest)
        stills.append(dest)
        holds.append(float(knobs.get("hold_s") or defaults.get("hold_s") or 0.35))

    mp4 = out_dir / f"{recipe.get('name') or 'frost-lab'}.mp4"
    # build via ffmpeg concat of timed stills
    cut = out_dir / "_cut"
    cut.mkdir(exist_ok=True)
    clips = []
    for i, (still, hold) in enumerate(zip(stills, holds)):
        clip = cut / f"{i:03d}.mp4"
        subprocess.run(
            [
                "ffmpeg", "-y", "-loop", "1", "-i", str(still), "-t", f"{hold:.3f}",
                "-vf", "scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2,fps=30,format=yuv420p",
                "-an", str(clip),
            ],
            check=True,
            capture_output=True,
        )
        clips.append(clip.name)
    (cut / "list.txt").write_text("\n".join(f"file '{c}'" for c in clips) + "\n")
    subprocess.run(
        [
            "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(cut / "list.txt"),
            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart",
            str(mp4),
        ],
        check=True,
        capture_output=True,
        cwd=str(cut),
    )
    return stills, mp4


def load_recipe(path: Path) -> dict:
    return json.loads(path.read_text())
