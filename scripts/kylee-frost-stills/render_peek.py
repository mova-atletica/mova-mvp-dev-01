#!/usr/bin/env python3
"""Render Kylee peek-window stills from cached outdoor crest frames.

Frosted behind plate, sharp rectangular peek. Inside keeps the body in the
window. Outside lets the person matte spill past an open edge. Cross leaves
the body mostly in the frost, sharp only where the window cuts it.
No skeleton and no frost warm wash.

Background rule: a natural outdoor scene may be both the peek background and
the frost. A stylized background must not match. ASCII peek cannot sit on
ASCII frost, and color-band peek cannot sit on color-band frost. An ASCII peek
may sit on the frosted natural scene or on color bands. A scene peek may sit
on ASCII frost or color-band frost. Body grade and ghost mattes do not count
as a different background.

Recipe note, not rendered in this pass: a later cut can start on the full
frost and animate the peek window in, landing on a frame like the Yoga 5 back
low window (`kylee-yoga-5-back_medium_low_outside_scene-ghosts.jpg`).
"""

from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np

from render_stills import (
    GHOST_LAGS_SEC,
    ascii_background,
    color_band_background,
    composite,
    ghost_layer,
    grade_body,
    load_rgb,
    save_rgb,
    scene_palette,
)

# Natural scene may match itself. These stylized families may not.
STYLIZED_BACKGROUNDS = frozenset({"ascii", "bands"})

WORK = Path(".tmp/kylee-stills-work")
OUT = Path(".tmp/kylee-frost-stills/peek")
BLEED_MIN = 220

CLIPS = (
    "kylee-yoga-inversion-01",
    "kylee-yoga-inversion-2",
    "kylee-yoga-5-back",
)


def background_family(name: str) -> str:
    """Peek and frost names share a family when their background treatment matches."""
    key = name.lower().replace("_", "-")
    if key.startswith("ascii") or key == "ascii":
        return "ascii"
    if key.startswith("bands") or key.startswith("color-band") or key == "bands":
        return "bands"
    if key.startswith("scene") or key == "scene":
        return "scene"
    raise ValueError(f"unknown background family for {name!r}")


def assert_background_pairing(peek: str, behind: str) -> None:
    """Refuse a stylized peek background that matches the frosted field.

    Natural scene on natural scene frost is allowed. Body grade and ghosts
    are ignored because they do not change the background family.
    """
    peek_family = background_family(peek)
    behind_family = background_family(behind)
    if peek_family in STYLIZED_BACKGROUNDS and peek_family == behind_family:
        raise ValueError(
            f"stylized peek background {peek!r} cannot sit on matching frost {behind!r}"
        )


def frost_color(rgb: np.ndarray, blur: float = 26.0, grain: float = 8.0) -> np.ndarray:
    """Color frost: edge-clamped blur, light grain, scene color kept."""
    h, w = rgb.shape[:2]
    pad = int(blur * 2)
    padded = cv2.copyMakeBorder(rgb, pad, pad, pad, pad, cv2.BORDER_REPLICATE)
    blurred = cv2.GaussianBlur(padded, (0, 0), max(blur * 0.55, 0.8))
    out = blurred[pad : pad + h, pad : pad + w].astype(np.float32)
    if grain > 0:
        noise = np.random.default_rng(7).normal(0.0, grain, out.shape[:2])
        out += noise[..., None]
    return np.clip(out, 0, 255).astype(np.uint8)


def body_box(alpha: np.ndarray) -> tuple[int, int, int, int]:
    ys, xs = np.where(alpha > 0.45)
    return int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())


def rect_px(w: int, h: int, x: float, y: float, wf: float, hf: float) -> tuple[int, int, int, int]:
    x0 = int(np.clip(round(w * x), 0, w - 2))
    y0 = int(np.clip(round(h * y), 0, h - 2))
    x1 = int(np.clip(x0 + round(w * wf), x0 + 2, w))
    y1 = int(np.clip(y0 + round(h * hf), y0 + 2, h))
    return x0, y0, x1, y1


def clamp_win(x: float, y: float, wf: float, hf: float) -> tuple[float, float, float, float]:
    x = float(np.clip(x, 0.02, 0.90))
    y = float(np.clip(y, 0.02, 0.90))
    wf = float(np.clip(wf, 0.10, 0.98 - x))
    hf = float(np.clip(hf, 0.10, 0.98 - y))
    return x, y, wf, hf


def contain_window(alpha: np.ndarray, pad_x: float, pad_y: float) -> tuple[float, float, float, float]:
    """Window that keeps the body inside, with fractional padding around the box."""
    h, w = alpha.shape
    x0, y0, x1, y1 = body_box(alpha)
    left = max(0.02, x0 / w - pad_x)
    top = max(0.02, y0 / h - pad_y)
    right = min(0.98, x1 / w + pad_x)
    bot = min(0.98, y1 / h + pad_y)
    return left, top, right - left, bot - top


def bleed_mask(
    h: int,
    w: int,
    rect: tuple[int, int, int, int],
    edges: tuple[str, ...],
    bleed_px: int,
) -> np.ndarray:
    x0, y0, x1, y1 = rect
    mask = np.zeros((h, w), dtype=bool)
    open_edges = set(edges)
    right = min(bleed_px, w - x1) if "right" in open_edges else 0
    left = min(bleed_px, x0) if "left" in open_edges else 0
    bottom = min(bleed_px, h - y1) if "bottom" in open_edges else 0
    top = min(bleed_px, y0) if "top" in open_edges else 0
    if right:
        mask[max(0, y0 - top) : min(h, y1 + bottom), x1 : x1 + right] = True
    if left:
        mask[max(0, y0 - top) : min(h, y1 + bottom), x0 - left : x0] = True
    if bottom:
        mask[y1 : y1 + bottom, max(0, x0 - left) : min(w, x1 + right)] = True
    if top:
        mask[y0 - top : y0, max(0, x0 - left) : min(w, x1 + right)] = True
    return mask


def bleed_reach(alpha: np.ndarray, rect: tuple[int, int, int, int], edges: tuple[str, ...]) -> int:
    """Pixels needed for the spill to reach the far side of the body."""
    if not edges:
        return 0
    x0, y0, x1, y1 = rect
    bx0, by0, bx1, by1 = body_box(alpha)
    need = BLEED_MIN
    if "bottom" in edges:
        need = max(need, by1 - y1 + 18)
    if "top" in edges:
        need = max(need, y0 - by0 + 18)
    if "right" in edges:
        need = max(need, bx1 - x1 + 18)
    if "left" in edges:
        need = max(need, x0 - bx0 + 18)
    return int(max(0, need))


def draw_frame(rgb: np.ndarray, rect: tuple[int, int, int, int], border: int = 2) -> np.ndarray:
    img = rgb.copy()
    x0, y0, x1, y1 = rect
    cv2.rectangle(img, (x0, y0), (x1 - 1, y1 - 1), (255, 255, 255), border)
    return img


def compose_peek(
    behind: np.ndarray,
    peek_plate: np.ndarray,
    alpha: np.ndarray,
    rect: tuple[int, int, int, int],
    edges: tuple[str, ...],
    bleed_px: int,
    spill: bool,
    blur: float,
    grain: float,
) -> np.ndarray:
    h, w = alpha.shape
    out = frost_color(behind, blur=blur, grain=grain)
    x0, y0, x1, y1 = rect
    out[y0:y1, x0:x1] = peek_plate[y0:y1, x0:x1]
    out = draw_frame(out, rect)
    if spill and edges and bleed_px > 0:
        band = bleed_mask(h, w, rect, edges, bleed_px)
        body = band & (alpha > 0.18)
        a = np.clip(alpha, 0.0, 1.0)[..., None]
        spilled = peek_plate.astype(np.float32) * a + out.astype(np.float32) * (1.0 - a)
        out = np.where(body[..., None], spilled, out).astype(np.uint8)
        # Body crosses the chrome, same as the lab matte spill.
        edge = np.zeros((h, w), dtype=bool)
        edge[y0:y1, x0:x1] = True
        cross = edge & (alpha > 0.45)
        out = np.where(cross[..., None], peek_plate, out)
    return out


def load_clip(slug: str) -> dict:
    src = load_rgb(WORK / f"{slug}_src.jpg")
    alpha = cv2.imread(str(WORK / f"{slug}_alpha.png"), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255.0
    palette = scene_palette(src, alpha)
    graded = grade_body(src, alpha, palette)
    ascii_bg = ascii_background(src)
    bands_bg = color_band_background(src.shape[0], src.shape[1], palette)
    ghosts_scene = src.copy()
    ghosts = []
    for i, _lag in enumerate(GHOST_LAGS_SEC):
        grgb = load_rgb(WORK / f"{slug}_ghost{i}.jpg")
        galpha = cv2.imread(str(WORK / f"{slug}_ghost{i}_alpha.png"), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255.0
        ghosts.append((grgb, galpha, int(12 + i * 10)))
    for grgb, galpha, dx in reversed(ghosts):
        gbody, ga = ghost_layer(grgb, galpha, opacity=0.42 if dx < 20 else 0.28, dx=dx)
        ghosts_scene = composite(ghosts_scene, gbody, ga)
    scene_graded = composite(src, graded, alpha)
    ascii_clean = composite(ascii_bg, src, alpha)
    ascii_graded = composite(ascii_bg, graded, alpha)
    bands_clean = composite(bands_bg, src, alpha)
    bands_graded = composite(bands_bg, graded, alpha)
    scene_ghosts = composite(ghosts_scene, graded, alpha)
    return {
        "src": src,
        "alpha": alpha,
        "ascii_bg": ascii_bg,
        "plates": {
            "scene-clean": src,
            "scene-graded": scene_graded,
            "scene-ghosts": scene_ghosts,
            "ascii-clean": ascii_clean,
            "ascii-graded": ascii_graded,
            "bands-clean": bands_clean,
            "bands-graded": bands_graded,
        },
        "behind": {
            "scene": src,
            "ascii": ascii_bg,
            "bands": bands_bg,
        },
    }


def body_fracs(alpha: np.ndarray) -> dict[str, float]:
    h, w = alpha.shape
    x0, y0, x1, y1 = body_box(alpha)
    fx0, fy0, fx1, fy1 = x0 / w, y0 / h, x1 / w, y1 / h
    return {
        "x0": fx0,
        "y0": fy0,
        "x1": fx1,
        "y1": fy1,
        "cx": (fx0 + fx1) / 2,
        "cy": (fy0 + fy1) / 2,
        "bw": fx1 - fx0,
        "bh": fy1 - fy0,
    }


def shots_for(slug: str, alpha: np.ndarray) -> list[dict]:
    b = body_fracs(alpha)
    large = contain_window(alpha, 0.10, 0.07)
    medium = contain_window(alpha, 0.035, 0.028)
    # High window covers the feet and cuts through the legs.
    high = clamp_win(b["cx"] - 0.15, b["y0"] - 0.035, 0.30, 0.22)
    # Low window covers the hands and cuts through the torso.
    low = clamp_win(b["cx"] - 0.15, b["y1"] - 0.30, 0.30, 0.34)
    # Left edge cuts the body; the window stays wide enough for the ghost trail on the right.
    left = clamp_win(b["cx"] - 0.05, b["cy"] - 0.22, b["bw"] + 0.12, 0.46)
    right = clamp_win(b["cx"] - 0.02, b["cy"] - 0.20, b["bw"] * 0.55 + 0.10, 0.44)
    small_high = clamp_win(b["cx"] - 0.12, b["y0"] - 0.02, 0.24, 0.15)
    # Small window sits off-center so the handstand is not boxed in the middle.
    cross = clamp_win(b["x0"] - 0.03, b["cy"] - 0.07, 0.16, 0.15)
    cross_right = clamp_win(b["cx"] - 0.01, b["cy"] - 0.08, 0.16, 0.16)
    large_right = clamp_win(b["cx"] - 0.04, b["y0"] - 0.04, 0.42, b["bh"] + 0.10)

    if slug == "kylee-yoga-inversion-01":
        return [
            {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "scene-clean", "edges": ()},
            {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "ascii-graded", "edges": ()},
            {"size": "medium", "loc": "center", "mode": "inside", "win": medium, "behind": "scene", "peek": "scene-graded", "edges": ()},
            {"size": "medium", "loc": "high", "mode": "outside", "win": high, "behind": "scene", "peek": "scene-clean", "edges": ("bottom",)},
            {"size": "medium", "loc": "low", "mode": "outside", "win": low, "behind": "scene", "peek": "ascii-graded", "edges": ("top",)},
            {"size": "medium", "loc": "left", "mode": "outside", "win": left, "behind": "scene", "peek": "scene-ghosts", "edges": ("left",)},
            {"size": "small", "loc": "high", "mode": "outside", "win": small_high, "behind": "scene", "peek": "ascii-clean", "edges": ("bottom",)},
            {"size": "small", "loc": "right", "mode": "outside", "win": cross_right, "behind": "scene", "peek": "scene-clean", "edges": ()},
            {"size": "large", "loc": "right", "mode": "outside", "win": large_right, "behind": "scene", "peek": "scene-ghosts", "edges": ("left",)},
            # Color-block pairings. Scene on bands, bands on scene, bands on ASCII.
            {"size": "medium", "loc": "high", "mode": "outside", "win": high, "behind": "bands", "peek": "scene-clean", "edges": ("bottom",)},
            {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "bands-graded", "edges": ()},
            {"size": "small", "loc": "right", "mode": "outside", "win": cross_right, "behind": "ascii", "peek": "bands-clean", "edges": ()},
            {"size": "medium", "loc": "low", "mode": "outside", "win": low, "behind": "bands", "peek": "ascii-graded", "edges": ("top",)},
        ]
    if slug == "kylee-yoga-inversion-2":
        return [
            {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "scene-graded", "edges": ()},
            {"size": "medium", "loc": "left", "mode": "outside", "win": left, "behind": "scene", "peek": "scene-ghosts", "edges": ("left",)},
            {"size": "small", "loc": "high", "mode": "outside", "win": small_high, "behind": "scene", "peek": "ascii-graded", "edges": ("bottom",)},
            {"size": "small", "loc": "right", "mode": "outside", "win": cross_right, "behind": "scene", "peek": "scene-clean", "edges": ()},
            {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "bands-graded", "edges": ()},
            {"size": "medium", "loc": "left", "mode": "outside", "win": left, "behind": "bands", "peek": "scene-ghosts", "edges": ("left",)},
            {"size": "small", "loc": "high", "mode": "outside", "win": small_high, "behind": "ascii", "peek": "bands-graded", "edges": ("bottom",)},
            {"size": "small", "loc": "right", "mode": "outside", "win": cross_right, "behind": "bands", "peek": "ascii-clean", "edges": ()},
        ]
    return [
        {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "ascii-graded", "edges": ()},
        {"size": "medium", "loc": "low", "mode": "outside", "win": low, "behind": "scene", "peek": "scene-ghosts", "edges": ("top",)},
        {"size": "medium", "loc": "right", "mode": "outside", "win": right, "behind": "scene", "peek": "scene-clean", "edges": ("left",)},
        {"size": "small", "loc": "left", "mode": "outside", "win": cross, "behind": "scene", "peek": "ascii-clean", "edges": ()},
        {"size": "large", "loc": "center", "mode": "inside", "win": large, "behind": "scene", "peek": "bands-graded", "edges": ()},
        {"size": "medium", "loc": "right", "mode": "outside", "win": right, "behind": "bands", "peek": "scene-clean", "edges": ("left",)},
        {"size": "small", "loc": "left", "mode": "outside", "win": cross, "behind": "ascii", "peek": "bands-clean", "edges": ()},
        {"size": "medium", "loc": "low", "mode": "outside", "win": low, "behind": "bands", "peek": "ascii-graded", "edges": ("top",)},
    ]


def matte_outside_frac(alpha: np.ndarray, rect: tuple[int, int, int, int]) -> float:
    body = alpha > 0.45
    if not body.any():
        return 1.0
    x0, y0, x1, y1 = rect
    inside = np.zeros_like(body)
    inside[y0:y1, x0:x1] = True
    return float((body & ~inside).sum() / body.sum())


def window_hits_body(alpha: np.ndarray, rect: tuple[int, int, int, int]) -> bool:
    x0, y0, x1, y1 = rect
    return bool((alpha[y0:y1, x0:x1] > 0.45).any())


def still_name(slug: str, shot: dict) -> str:
    """Name the pairing. Scene-on-scene keeps the earlier review filename."""
    base = f"{slug}_{shot['size']}_{shot['loc']}_{shot['mode']}"
    if background_family(shot["peek"]) == "scene" and shot["behind"] == "scene":
        return f"{base}_{shot['peek']}.jpg"
    return f"{base}_peek-{shot['peek']}_on_{shot['behind']}-frost.jpg"


def render_shot(clip: dict, slug: str, shot: dict) -> dict:
    assert_background_pairing(shot["peek"], shot["behind"])
    alpha = clip["alpha"]
    h, w = alpha.shape
    rect = rect_px(w, h, *shot["win"])
    spill = shot["mode"] == "outside" and bool(shot["edges"])
    behind_family = background_family(shot["behind"])
    bleed_px = bleed_reach(alpha, rect, shot["edges"]) if spill else 0
    if behind_family == "ascii":
        blur, grain = 5.5, 3.0
    elif behind_family == "bands":
        # Keep the horizontal blocks readable after frost.
        blur, grain = 8.0, 4.0
    else:
        blur, grain = 26.0, 8.0
    image = compose_peek(
        clip["behind"][shot["behind"]],
        clip["plates"][shot["peek"]],
        alpha,
        rect,
        shot["edges"],
        bleed_px,
        spill,
        blur=blur,
        grain=grain,
    )
    outside = matte_outside_frac(alpha, rect)
    name = still_name(slug, shot)
    dest = OUT / name
    save_rgb(dest, image)
    row = {
        "path": str(dest),
        "clip": slug,
        "size": shot["size"],
        "location": shot["loc"],
        "mode": shot["mode"],
        "behind": shot["behind"],
        "peek": shot["peek"],
        "bleed": list(shot["edges"]),
        "bleed_px": bleed_px,
        "window": [round(v, 3) for v in shot["win"]],
        "matte_outside": round(outside, 3),
        "window_hits_body": window_hits_body(alpha, rect),
    }
    print(
        f"{name} outside={outside:.3f} hit={row['window_hits_body']} bleed={bleed_px}",
        flush=True,
    )
    return row


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    manifest = []
    keep_names = set()
    for slug in CLIPS:
        clip = load_clip(slug)
        alpha = clip["alpha"]
        for shot in shots_for(slug, alpha):
            assert_background_pairing(shot["peek"], shot["behind"])
            row = render_shot(clip, slug, shot)
            keep_names.add(Path(row["path"]).name)
            manifest.append(row)
    for stale in OUT.glob("*.jpg"):
        if stale.name not in keep_names:
            stale.unlink()
            print(f"removed stale {stale.name}", flush=True)
    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"wrote {len(manifest)} peek stills to {OUT}")


if __name__ == "__main__":
    main()
