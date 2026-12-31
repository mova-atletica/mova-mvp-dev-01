#!/usr/bin/env python3
"""Fit a BodyParts3D adult skeleton to MediaPipe pose and rasterize an x-ray plate.

This is a typical skeleton fitted to tracked joints, not a scan of the subject.
World landmarks drive bone orientation; image landmarks place the result on the
frame. Side-view depth is noisy, so occluded limbs are stabilized from the
visible side.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import numpy as np
from PIL import Image

ATTRIBUTION = (
    "BodyParts3D, © The Database Center for Life Science licensed under "
    "CC Attribution 4.0 International"
)

HEAD_KEYS = (
    "frontal",
    "parietal",
    "temporal",
    "occipital",
    "sphenoid",
    "ethmoid",
    "maxilla",
    "nasal bone",
    "zygomatic",
    "lacrimal bone",
    "palatine",
    "vomer",
    "inferior nasal concha",
    "mandible",
    "hyoid",
)
TORSO_KEYS = (
    "vertebra",
    "atlas",
    "axis",
    "rib",
    "sternum",
    "manubrium",
    "xiphoid",
    "clavicle",
    "scapula",
    "hip bone",
    "sacrum",
)
HAND_KEYS = (
    "metacarpal",
    "capitate",
    "hamate",
    "lunate",
    "pisiform",
    "scaphoid",
    "trapezium",
    "trapezoid",
    "triquetral",
    "finger",
    "thumb",
)
FOOT_KEYS = (
    "metatarsal",
    "calcaneus",
    "talus",
    "cuboid",
    "cuneiform",
    "navicular bone of",
    "toe",
)

STYLES = ("gray", "xray", "metallic", "bone")
STYLE_LABELS = {
    "gray": "gray (fit proof)",
    "xray": "x-ray",
    "metallic": "metallic",
    "bone": "bone",
}

MP = {
    "nose": 0,
    "left_ear": 7,
    "right_ear": 8,
    "left_shoulder": 11,
    "right_shoulder": 12,
    "left_elbow": 13,
    "right_elbow": 14,
    "left_wrist": 15,
    "right_wrist": 16,
    "left_pinky": 17,
    "right_pinky": 18,
    "left_index": 19,
    "right_index": 20,
    "left_thumb": 21,
    "right_thumb": 22,
    "left_hip": 23,
    "right_hip": 24,
    "left_knee": 25,
    "right_knee": 26,
    "left_ankle": 27,
    "right_ankle": 28,
    "left_heel": 29,
    "right_heel": 30,
    "left_foot_index": 31,
    "right_foot_index": 32,
}


def bones_dir() -> Path:
    return Path(__file__).resolve().parent / "vendor" / "bodyparts3d" / "bones"


def _norm(v: np.ndarray) -> np.ndarray:
    n = float(np.linalg.norm(v))
    if n < 1e-9:
        return np.zeros_like(v)
    return v / n


def _rot_a_to_b(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    a = _norm(a)
    b = _norm(b)
    if float(np.linalg.norm(a)) < 1e-8 or float(np.linalg.norm(b)) < 1e-8:
        return np.eye(3)
    v = np.cross(a, b)
    c = float(np.dot(a, b))
    if c < -0.999999:
        axis = _norm(np.cross(a, np.array([1.0, 0.0, 0.0])))
        if float(np.linalg.norm(axis)) < 1e-6:
            axis = _norm(np.cross(a, np.array([0.0, 1.0, 0.0])))
        k = np.array(
            [[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]],
            dtype=np.float64,
        )
        return np.eye(3) + 2 * k @ k
    k = np.array(
        [[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]], dtype=np.float64
    )
    return np.eye(3) + k + k @ k * (1.0 / (1.0 + c))


def _frame(primary: np.ndarray, hint: np.ndarray) -> np.ndarray:
    x = _norm(primary)
    if float(np.linalg.norm(x)) < 1e-8:
        return np.eye(3)
    h = hint - x * float(np.dot(hint, x))
    if float(np.linalg.norm(h)) < 1e-6:
        fallback = np.array([0.0, 0.0, 1.0]) if abs(x[2]) < 0.9 else np.array([0.0, 1.0, 0.0])
        h = fallback - x * float(np.dot(fallback, x))
    y = _norm(h)
    z = _norm(np.cross(x, y))
    y = _norm(np.cross(z, x))
    return np.stack([x, y, z], axis=1)


def _similarity(rest_pts: np.ndarray, pose_pts: np.ndarray) -> tuple[float, np.ndarray, np.ndarray]:
    """Umeyama similarity: pose ≈ s R rest + t."""
    rc = rest_pts.mean(axis=0)
    pc = pose_pts.mean(axis=0)
    r = rest_pts - rc
    p = pose_pts - pc
    cov = (p.T @ r) / max(len(rest_pts), 1)
    u, s, vt = np.linalg.svd(cov)
    d = np.eye(3)
    if np.linalg.det(u) * np.linalg.det(vt) < 0:
        d[2, 2] = -1
    rot = u @ d @ vt
    var = float((r * r).sum() / max(len(rest_pts), 1))
    scale = float(np.trace(np.diag(s) @ d) / max(var, 1e-9))
    trans = pc - scale * (rot @ rc)
    return scale, rot, trans


def bp_to_mp(verts_mm: np.ndarray) -> np.ndarray:
    """BodyParts3D mm (X left, Y posterior, Z superior) → MediaPipe-like metres.

    MediaPipe world: X subject's left, Y down, Z away from camera, origin at hips.
    Rest anterior (−Y) maps to −Z so a front camera sees the face.
    """
    out = np.empty_like(verts_mm, dtype=np.float64)
    out[:, 0] = verts_mm[:, 0] / 1000.0
    out[:, 1] = -verts_mm[:, 2] / 1000.0
    out[:, 2] = verts_mm[:, 1] / 1000.0
    return out


@dataclass
class BoneMesh:
    bone_id: str
    name: str
    verts_mm: np.ndarray
    faces: np.ndarray
    group: str


@dataclass
class SkeletonAsset:
    meshes: list[BoneMesh]
    rest_joints: dict[str, np.ndarray]
    rest_pts: dict[str, np.ndarray] = field(default_factory=dict)


def _parse_obj(path: Path) -> tuple[str, np.ndarray, np.ndarray]:
    name = path.stem
    verts: list[list[float]] = []
    faces: list[list[int]] = []
    for line in path.read_text(errors="ignore").splitlines():
        if line.startswith("# English name"):
            name = line.split(":", 1)[-1].strip()
        elif line.startswith("v "):
            verts.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("f "):
            idx = []
            for tok in line.split()[1:]:
                idx.append(int(tok.split("/")[0]) - 1)
            if len(idx) >= 3:
                for i in range(1, len(idx) - 1):
                    faces.append([idx[0], idx[i], idx[i + 1]])
    return name, np.asarray(verts, dtype=np.float64), np.asarray(faces, dtype=np.int32)


def classify_group(name: str) -> str:
    n = name.lower()
    side = "left" if "left" in n else "right" if "right" in n else ""
    if any(k in n for k in HEAD_KEYS):
        return "head"
    if any(k in n for k in TORSO_KEYS):
        return "torso"
    if "humerus" in n:
        return f"{side}_upper_arm"
    if "radius" in n or "ulna" in n:
        return f"{side}_forearm"
    if any(k in n for k in HAND_KEYS):
        return f"{side}_hand"
    if "femur" in n or "patella" in n:
        return f"{side}_thigh"
    if "tibia" in n or "fibula" in n:
        return f"{side}_shin"
    if any(k in n for k in FOOT_KEYS):
        return f"{side}_foot"
    return "torso"


def load_skeleton(mesh_dir: Optional[Path] = None) -> SkeletonAsset:
    root = mesh_dir or bones_dir()
    if not root.is_dir():
        raise FileNotFoundError(
            f"Missing BodyParts3D bones at {root}. Run fetch_bodyparts3d_skeleton.py"
        )
    meshes: list[BoneMesh] = []
    by_name: dict[str, np.ndarray] = {}
    for path in sorted(root.glob("*.obj")):
        name, verts, faces = _parse_obj(path)
        if len(verts) == 0 or len(faces) == 0:
            continue
        group = classify_group(name)
        meshes.append(BoneMesh(path.stem, name, verts, faces, group))
        by_name[name.lower()] = verts
    rest = rest_joints_from_bones(by_name)
    rest_mp = {k: bp_to_mp(v.reshape(1, 3))[0] for k, v in rest.items()}
    return SkeletonAsset(meshes=meshes, rest_joints=rest_mp, rest_pts=rest)


def _band(verts: np.ndarray, axis: int, hi: bool, frac: float = 0.08) -> np.ndarray:
    vals = verts[:, axis]
    if hi:
        cut = np.quantile(vals, 1.0 - frac)
        sel = verts[vals >= cut]
    else:
        cut = np.quantile(vals, frac)
        sel = verts[vals <= cut]
    return sel.mean(axis=0) if len(sel) else verts.mean(axis=0)


def rest_joints_from_bones(by_name: dict[str, np.ndarray]) -> dict[str, np.ndarray]:
    def need(name: str) -> np.ndarray:
        key = name.lower()
        if key not in by_name:
            raise KeyError(f"Missing bone mesh: {name}")
        return by_name[key]

    joints: dict[str, np.ndarray] = {}
    for side in ("left", "right"):
        hum = need(f"{side} humerus")
        rad = need(f"{side} radius")
        uln = need(f"{side} ulna")
        fem = need(f"{side} femur")
        tib = need(f"{side} tibia")
        joints[f"{side}_shoulder"] = _band(hum, 2, True, 0.06)
        joints[f"{side}_elbow"] = 0.5 * (_band(hum, 2, False, 0.08) + _band(rad, 2, True, 0.1))
        joints[f"{side}_wrist"] = 0.5 * (_band(rad, 2, False, 0.1) + _band(uln, 2, False, 0.1))
        joints[f"{side}_hip"] = _band(fem, 2, True, 0.08)
        joints[f"{side}_knee"] = _band(fem, 2, False, 0.08)
        joints[f"{side}_ankle"] = _band(tib, 2, False, 0.1)
        calc = need(f"{side} calcaneus")
        joints[f"{side}_heel"] = calc.mean(axis=0)
        toe = need(f"distal phalanx of {side} big toe")
        joints[f"{side}_foot_index"] = toe.mean(axis=0)
        index = need(f"distal phalanx of {side} index finger")
        joints[f"{side}_index"] = index.mean(axis=0)
        thumb = need(f"distal phalanx of {side} thumb")
        joints[f"{side}_thumb"] = thumb.mean(axis=0)

    nasal_parts = [
        verts
        for name, verts in by_name.items()
        if "nasal bone" in name and "concha" not in name
    ]
    if not nasal_parts:
        raise KeyError("Missing nasal bone meshes")
    nasal = np.concatenate(nasal_parts, axis=0)
    # Nasal tip, not the front of the frontal bone.
    joints["nose"] = nasal[nasal[:, 1].argmin()]
    left_temporal = need("left temporal bone")
    right_temporal = need("right temporal bone")
    # Outer ear points, not temporal centroids, so ear span matches the face.
    joints["left_ear"] = left_temporal[left_temporal[:, 0].argmax()]
    joints["right_ear"] = right_temporal[right_temporal[:, 0].argmin()]
    joints["neck"] = need("atlas").mean(axis=0)
    return joints


def _lm_map(items: list[dict]) -> dict[str, dict]:
    return {d["name"]: d for d in items}


def _xyz(d: dict) -> np.ndarray:
    return np.array([d["x"], d["y"], d["z"]], dtype=np.float64)


def _px(d: dict) -> np.ndarray:
    return np.array([d["px"], d["py"]], dtype=np.float64)


def stabilize_pose(frame: dict, width: int, height: int) -> dict:
    """Copy image/world joints and repair occluded side-view limbs."""
    image = _lm_map(frame["image"])
    world = _lm_map(frame["world"])
    ls, rs = image["left_shoulder"], image["right_shoulder"]
    lh, rh = image["left_hip"], image["right_hip"]
    shoulder_w = abs(ls["px"] - rs["px"])
    torso = 0.5 * (
        abs(ls["py"] - lh["py"]) + abs(rs["py"] - rh["py"])
    )
    side = shoulder_w < 0.38 * max(torso, 1.0)
    notes: list[str] = []
    if side:
        notes.append("side-view")
        pairs = [
            ("left_shoulder", "right_shoulder"),
            ("left_elbow", "right_elbow"),
            ("left_wrist", "right_wrist"),
            ("left_index", "right_index"),
            ("left_hip", "right_hip"),
            ("left_knee", "right_knee"),
            ("left_ankle", "right_ankle"),
            ("left_heel", "right_heel"),
            ("left_foot_index", "right_foot_index"),
            ("left_ear", "right_ear"),
        ]
        for a, b in pairs:
            va, vb = image[a]["score"], image[b]["score"]
            near, far = (a, b) if va >= vb else (b, a)
            if image[far]["score"] >= 0.45:
                continue
            # Collapse the hidden joint onto the visible one, pushed slightly
            # away from camera so the far limb stays inside the silhouette.
            image[far] = dict(image[near])
            image[far]["name"] = far
            image[far]["score"] = image[near]["score"] * 0.5
            world[far] = dict(world[near])
            world[far]["name"] = far
            world[far]["z"] = float(world[near]["z"]) + 0.07
            notes.append(f"repaired {far} from {near}")
    return {
        "image": image,
        "world": world,
        "side": side,
        "notes": notes,
        "width": width,
        "height": height,
    }


def _apply_similarity(verts: np.ndarray, scale: float, rot: np.ndarray, trans: np.ndarray) -> np.ndarray:
    return (scale * (verts @ rot.T)) + trans


def _bone_transform(
    verts: np.ndarray,
    rest_a: np.ndarray,
    rest_b: np.ndarray,
    pose_a: np.ndarray,
    pose_b: np.ndarray,
    rest_hint: np.ndarray,
    pose_hint: np.ndarray,
) -> np.ndarray:
    rest_axis = rest_b - rest_a
    pose_axis = pose_b - pose_a
    rest_len = float(np.linalg.norm(rest_axis))
    pose_len = float(np.linalg.norm(pose_axis))
    scale = pose_len / max(rest_len, 1e-6)
    rf = _frame(rest_axis, rest_hint)
    pf = _frame(pose_axis, pose_hint)
    rot = pf @ rf.T
    local = verts - rest_a
    return (scale * (local @ rot.T)) + pose_a


def _face_xyz(world: dict, name: str) -> np.ndarray:
    return _xyz(world[name])


def rest_head_metrics(asset: SkeletonAsset) -> dict[str, float]:
    chunks = [bp_to_mp(mesh.verts_mm) for mesh in asset.meshes if mesh.group == "head"]
    head = np.concatenate(chunks, axis=0)
    return {
        "width": float(head[:, 0].max() - head[:, 0].min()),
        "height": float(head[:, 1].max() - head[:, 1].min()),
        "depth": float(head[:, 2].max() - head[:, 2].min()),
    }


def fit_head_transform(
    asset: SkeletonAsset, pose: dict
) -> tuple[float, np.ndarray, np.ndarray, dict]:
    """Orient the skull from face landmarks and size it from the face.

    Width comes from ear-to-ear span. Height comes from the eye-to-mouth span.
    The torso fit is not used for the skull.
    """
    world = pose["world"]
    rest = asset.rest_joints
    metrics = rest_head_metrics(asset)
    pose_nose = _face_xyz(world, "nose")
    pose_le = _face_xyz(world, "left_ear")
    pose_re = _face_xyz(world, "right_ear")
    shoulder_mid = 0.5 * (
        _face_xyz(world, "left_shoulder") + _face_xyz(world, "right_shoulder")
    )
    pose_neck = 0.65 * shoulder_mid + 0.35 * pose_nose
    rest_pts = np.stack(
        [rest["nose"], rest["left_ear"], rest["right_ear"], rest["neck"]]
    )
    pose_pts = np.stack([pose_nose, pose_le, pose_re, pose_neck])
    _umeyama_scale, rot, _trans = _similarity(rest_pts, pose_pts)

    ear_span = float(np.linalg.norm(pose_le - pose_re))
    eye = 0.5 * (_face_xyz(world, "left_eye") + _face_xyz(world, "right_eye"))
    mouth = 0.5 * (_face_xyz(world, "mouth_left") + _face_xyz(world, "mouth_right"))
    face = float(np.linalg.norm(eye - mouth))
    width_scale = ear_span / max(metrics["width"], 1e-6)
    # Eye-to-mouth is a stable fraction of head height on these pose tracks.
    height_scale = (face * 3.15) / max(metrics["height"], 1e-6)
    scale = float(np.sqrt(max(width_scale, 1e-6) * max(height_scale, 1e-6)))
    rest_c = rest_pts[:3].mean(axis=0)
    pose_c = pose_pts[:3].mean(axis=0)
    trans = pose_c - scale * (rot @ rest_c)
    info = {
        "width_scale": width_scale,
        "height_scale": height_scale,
        "ear_span": ear_span,
        "face_span": face,
        "nose_world": _apply_similarity(rest["nose"].reshape(1, 3), scale, rot, trans)[0],
    }
    return scale, rot, trans, info


def fit_skeleton(asset: SkeletonAsset, pose: dict) -> tuple[list[np.ndarray], dict]:
    world = pose["world"]
    rest = asset.rest_joints
    notes = list(pose["notes"])

    def w(name: str) -> np.ndarray:
        return _xyz(world[name])

    # Pose torso / head / limb targets in MediaPipe world metres.
    pose_j = {name: w(name) for name in MP}
    pose_j["neck"] = 0.5 * (pose_j["left_shoulder"] + pose_j["right_shoulder"])
    # Shift neck toward the head.
    pose_j["neck"] = 0.65 * pose_j["neck"] + 0.35 * pose_j["nose"]

    torso_keys = [
        "left_shoulder",
        "right_shoulder",
        "left_hip",
        "right_hip",
        "neck",
    ]
    rest_torso = np.stack([rest[k] for k in torso_keys])
    pose_torso = np.stack([pose_j[k] for k in torso_keys])
    t_scale, t_rot, t_trans = _similarity(rest_torso, pose_torso)

    h_scale, h_rot, h_trans, head_info = fit_head_transform(asset, pose)

    # Body forward hint: nose relative to neck, or −Z.
    rest_fwd = rest["nose"] - rest["neck"]
    pose_fwd = pose_j["nose"] - pose_j["neck"]
    if float(np.linalg.norm(pose_fwd)) < 1e-4:
        pose_fwd = np.array([0.0, 0.0, -1.0])

    fitted: list[np.ndarray] = []
    for mesh in asset.meshes:
        verts = bp_to_mp(mesh.verts_mm)
        g = mesh.group
        if g == "torso":
            out = _apply_similarity(verts, t_scale, t_rot, t_trans)
        elif g == "head":
            out = _apply_similarity(verts, h_scale, h_rot, h_trans)
        elif g.endswith("_upper_arm"):
            side = g.split("_")[0]
            out = _bone_transform(
                verts,
                rest[f"{side}_shoulder"],
                rest[f"{side}_elbow"],
                pose_j[f"{side}_shoulder"],
                pose_j[f"{side}_elbow"],
                rest_fwd,
                pose_fwd,
            )
        elif g.endswith("_forearm"):
            side = g.split("_")[0]
            out = _bone_transform(
                verts,
                rest[f"{side}_elbow"],
                rest[f"{side}_wrist"],
                pose_j[f"{side}_elbow"],
                pose_j[f"{side}_wrist"],
                rest_fwd,
                pose_fwd,
            )
        elif g.endswith("_hand"):
            side = g.split("_")[0]
            out = _bone_transform(
                verts,
                rest[f"{side}_wrist"],
                rest[f"{side}_index"],
                pose_j[f"{side}_wrist"],
                pose_j[f"{side}_index"],
                rest[f"{side}_thumb"] - rest[f"{side}_wrist"],
                pose_j[f"{side}_thumb"] - pose_j[f"{side}_wrist"],
            )
        elif g.endswith("_thigh"):
            side = g.split("_")[0]
            out = _bone_transform(
                verts,
                rest[f"{side}_hip"],
                rest[f"{side}_knee"],
                pose_j[f"{side}_hip"],
                pose_j[f"{side}_knee"],
                rest_fwd,
                pose_fwd,
            )
        elif g.endswith("_shin"):
            side = g.split("_")[0]
            out = _bone_transform(
                verts,
                rest[f"{side}_knee"],
                rest[f"{side}_ankle"],
                pose_j[f"{side}_knee"],
                pose_j[f"{side}_ankle"],
                rest_fwd,
                pose_fwd,
            )
        elif g.endswith("_foot"):
            side = g.split("_")[0]
            out = _bone_transform(
                verts,
                rest[f"{side}_ankle"],
                rest[f"{side}_foot_index"],
                pose_j[f"{side}_ankle"],
                pose_j[f"{side}_foot_index"],
                rest[f"{side}_heel"] - rest[f"{side}_ankle"],
                pose_j[f"{side}_heel"] - pose_j[f"{side}_ankle"],
            )
        else:
            out = _apply_similarity(verts, t_scale, t_rot, t_trans)
        fitted.append(out)

    meta = {
        "torso_scale": round(float(t_scale), 4),
        "head_scale": round(float(h_scale), 4),
        "head_width_scale": round(float(head_info["width_scale"]), 4),
        "head_height_scale": round(float(head_info["height_scale"]), 4),
        "head_nose_world": [round(float(v), 6) for v in head_info["nose_world"]],
        "side": bool(pose["side"]),
        "notes": notes,
        "attribution": ATTRIBUTION,
    }
    return fitted, meta


def _image_xy(landmark: dict) -> np.ndarray:
    return np.array([landmark["px"], landmark["py"]], dtype=np.float64)


def compute_head_snap(
    asset: SkeletonAsset,
    fitted: list[np.ndarray],
    pose: dict,
    coef: np.ndarray,
    image_corr: Optional[np.ndarray],
    nose_world: np.ndarray,
) -> dict:
    """Scale and place the projected skull from face landmarks.

    Front width follows ear-to-ear span. Side height follows the eye-to-mouth
    span. The skull is then seated inside the head implied by those landmarks.
    """
    pix_chunks = []
    for mesh, verts in zip(asset.meshes, fitted):
        if mesh.group != "head":
            continue
        pix = project_points(verts, coef)
        if image_corr is not None:
            pix = apply_image_correction(pix, image_corr)
        pix_chunks.append(pix)
    head_pix = np.concatenate(pix_chunks, axis=0)
    src = np.array(
        [
            0.5 * (head_pix[:, 0].min() + head_pix[:, 0].max()),
            0.5 * (head_pix[:, 1].min() + head_pix[:, 1].max()),
        ],
        dtype=np.float64,
    )
    cur_w = float(head_pix[:, 0].max() - head_pix[:, 0].min())
    cur_h = float(head_pix[:, 1].max() - head_pix[:, 1].min())

    image = pose["image"]
    eye = 0.5 * (_image_xy(image["left_eye"]) + _image_xy(image["right_eye"]))
    mouth = 0.5 * (_image_xy(image["mouth_left"]) + _image_xy(image["mouth_right"]))
    face = float(np.linalg.norm(eye - mouth))
    up = eye - mouth
    up_len = float(np.linalg.norm(up))
    up = up / up_len if up_len > 1e-6 else np.array([0.0, -1.0])
    metrics = rest_head_metrics(asset)

    if pose["side"]:
        crown_y = float((eye + up * (face * 1.35))[1])
        chin_y = float((mouth - up * (face * 0.70))[1])
        target_h = abs(chin_y - crown_y)
        target_w = target_h * (metrics["depth"] / max(metrics["height"], 1e-6))
    else:
        ear_span = float(
            np.linalg.norm(_image_xy(image["left_ear"]) - _image_xy(image["right_ear"]))
        )
        # Ear span is narrower than the head; widen just enough for the temples.
        target_w = ear_span * 1.42
        crown_y = float((eye + up * (face * 1.45))[1])
        chin_y = float((mouth - up * (face * 1.15))[1])
        target_h = abs(chin_y - crown_y)

    # Width and height come from different face measures, so the projected
    # skull can meet the temples and the chin without a second uniform fit.
    scale_x = target_w / max(cur_w, 1e-3)
    scale_y = target_h / max(cur_h, 1e-3)
    scale = float(np.sqrt(max(scale_x, 1e-6) * max(scale_y, 1e-6)))

    nose_pix = project_points(np.asarray(nose_world, dtype=np.float64).reshape(1, 3), coef)
    if image_corr is not None:
        nose_pix = apply_image_correction(nose_pix, image_corr)
    nose_pix = nose_pix[0]
    nose_scaled = src + np.array([scale_x, scale_y]) * (nose_pix - src)

    dst_y = 0.5 * (crown_y + chin_y)
    if pose["side"]:
        # Keep the nasal bones inside the profile instead of past the nose tip.
        dst_x = float(src[0] + (_image_xy(image["nose"])[0] - nose_scaled[0]) + 6.0)
    else:
        ear_mid = 0.5 * (_image_xy(image["left_ear"]) + _image_xy(image["right_ear"]))
        dst_x = float(ear_mid[0])

    return {
        "scale": scale,
        "scale_xy": np.array([scale_x, scale_y], dtype=np.float64),
        "src": src,
        "dst": np.array([dst_x, dst_y], dtype=np.float64),
        "target_w": float(target_w),
        "target_h": float(target_h),
    }


def apply_head_snap(pix: np.ndarray, snap: dict) -> np.ndarray:
    scale_xy = snap.get("scale_xy")
    if scale_xy is None:
        scale_xy = np.array([snap["scale"], snap["scale"]], dtype=np.float64)
    return snap["dst"] + scale_xy * (pix - snap["src"])


CAMERA_JOINTS = [
    "nose",
    "left_ear",
    "right_ear",
    "left_shoulder",
    "right_shoulder",
    "left_hip",
    "right_hip",
    "left_knee",
    "right_knee",
    "left_ankle",
    "right_ankle",
    "left_elbow",
    "right_elbow",
    "left_wrist",
    "right_wrist",
]


def fit_camera(pose: dict) -> tuple[np.ndarray, np.ndarray, float]:
    """Affine world→pixel map from visible joints."""
    image = pose["image"]
    world = pose["world"]
    src = []
    dst = []
    for name in CAMERA_JOINTS:
        if image[name]["score"] < 0.35 and pose["side"]:
            continue
        src.append([world[name]["x"], world[name]["y"], world[name]["z"], 1.0])
        dst.append([image[name]["px"], image[name]["py"]])
    if len(src) < 4:
        for name in CAMERA_JOINTS:
            src.append([world[name]["x"], world[name]["y"], world[name]["z"], 1.0])
            dst.append([image[name]["px"], image[name]["py"]])
    a = np.asarray(src, dtype=np.float64)
    b = np.asarray(dst, dtype=np.float64)
    coef, *_ = np.linalg.lstsq(a, b, rcond=None)
    pred = a @ coef
    err = float(np.mean(np.linalg.norm(pred - b, axis=1)))
    return coef, pred, err


def fit_image_correction(pose: dict, coef: np.ndarray) -> tuple[np.ndarray, float]:
    """2D affine that snaps projected pose joints onto image landmarks."""
    image = pose["image"]
    world = pose["world"]
    src = []
    dst = []
    for name in CAMERA_JOINTS:
        if image[name]["score"] < 0.35 and pose["side"]:
            continue
        w = np.array([[world[name]["x"], world[name]["y"], world[name]["z"]]])
        pix = project_points(w, coef)[0]
        src.append([pix[0], pix[1], 1.0])
        dst.append([image[name]["px"], image[name]["py"]])
    a = np.asarray(src, dtype=np.float64)
    b = np.asarray(dst, dtype=np.float64)
    corr, *_ = np.linalg.lstsq(a, b, rcond=None)
    pred = a @ corr
    err = float(np.mean(np.linalg.norm(pred - b, axis=1)))
    return corr, err


def apply_image_correction(pix: np.ndarray, corr: np.ndarray) -> np.ndarray:
    homo = np.concatenate([pix, np.ones((len(pix), 1))], axis=1)
    return homo @ corr


def project_points(verts: np.ndarray, coef: np.ndarray) -> np.ndarray:
    homo = np.concatenate([verts, np.ones((len(verts), 1))], axis=1)
    return homo @ coef


_CTX = None
_PROGS: dict[str, object] = {}
_FBO_CACHE: dict[tuple, object] = {}
_QUAD = None

_VERT = """
    #version 410
    in vec3 in_pos;
    in vec3 in_nrm;
    uniform vec3 u_light;
    out float v_lit;
    out float v_facing;
    out float v_ndotl;
    out vec3 v_nrm;
    void main() {
        gl_Position = vec4(in_pos, 1.0);
        vec3 n = normalize(in_nrm);
        v_ndotl = max(dot(n, normalize(u_light)), 0.0);
        v_facing = abs(n.z);
        v_lit = 0.18 + 0.42 * v_ndotl + 0.40 * v_facing;
        v_nrm = n;
    }
"""

_VERT_LIT = """
    #version 410
    in vec3 in_pos;
    in vec3 in_nrm;
    in vec3 in_world;
    out vec3 v_nrm;
    out vec3 v_world;
    out float v_depth;
    void main() {
        gl_Position = vec4(in_pos, 1.0);
        v_nrm = in_nrm;
        v_world = in_world;
        v_depth = in_pos.z;
    }
"""

_FRAG = {
    "gray": """
        #version 410
        in float v_lit;
        out vec4 frag;
        void main() {
            float g = clamp(v_lit, 0.0, 1.0);
            // Light field, dark bone. Facing surfaces stay readable; rims go darker.
            float tone = 28.0 + 118.0 * g;
            frag = vec4(vec3(tone / 255.0), 1.0);
        }
    """,
    "xray": """
        #version 410
        in vec3 v_nrm;
        in vec3 v_world;
        in float v_depth;
        out vec4 frag;
        void main() {
            vec3 view = vec3(0.0, 0.0, -1.0);
            vec3 n = normalize(v_nrm);
            if (dot(n, view) < 0.0) n = -n;
            vec3 key = normalize(vec3(0.32, -0.38, -0.87));
            vec3 fill = normalize(vec3(-0.48, 0.12, -0.78));
            float facing = clamp(dot(n, view), 0.0, 1.0);
            float rim = pow(1.0 - facing, 1.70);
            float wrap = 0.46;
            float keyd = max((dot(n, key) + wrap) / (1.0 + wrap), 0.0);
            float filld = max((dot(n, fill) + 0.50) / 1.50, 0.0);
            // Clinical overlay: translucent bone body, brighter cortical rim.
            float form = 0.60 + 0.26 * keyd + 0.12 * filld;
            vec3 body = vec3(0.82, 0.92, 0.99) * form;
            vec3 glow = vec3(0.99, 0.997, 1.0);
            vec3 col = mix(body, glow, clamp(rim * 1.22, 0.0, 1.0));
            float alpha = clamp(0.36 + 0.10 * form + 0.52 * rim, 0.34, 0.96);
            frag = vec4(col, alpha);
        }
    """,
    "metallic": """
        #version 410
        in float v_facing;
        in float v_ndotl;
        in vec3 v_nrm;
        uniform vec3 u_light;
        out vec4 frag;
        void main() {
            vec3 n = normalize(v_nrm);
            vec3 light = normalize(u_light);
            vec3 view = vec3(0.0, 0.0, -1.0);
            vec3 half_v = normalize(light + view);
            float spec = pow(max(dot(n, half_v), 0.0), 64.0);
            float recess = pow(clamp(1.0 - v_facing, 0.0, 1.0), 1.2);
            float shade = 0.10 + 0.55 * v_ndotl + 0.18 * v_facing;
            shade *= 1.0 - 0.62 * recess;
            vec3 metal = vec3(0.72, 0.74, 0.78) * shade;
            metal += vec3(1.0, 0.98, 0.94) * spec * 1.15;
            frag = vec4(clamp(metal, 0.0, 1.0), 1.0);
        }
    """,
    "bone": """
        #version 410
        in vec3 v_nrm;
        in vec3 v_world;
        in float v_depth;
        layout(location = 0) out vec4 frag_color;
        layout(location = 1) out vec4 frag_nrm;
        float hash31(vec3 p) {
            p = fract(p * 0.1031);
            p += dot(p, p.yzx + 33.33);
            return fract((p.x + p.y) * p.z);
        }
        void main() {
            vec3 view = vec3(0.0, 0.0, -1.0);
            vec3 n = normalize(v_nrm);
            if (dot(n, view) < 0.0) n = -n;
            vec3 key = normalize(vec3(0.34, -0.46, -0.82));
            vec3 fill = normalize(vec3(-0.52, 0.08, -0.74));
            vec3 rim_l = normalize(vec3(0.10, 0.42, 0.55));
            float wrap = 0.38;
            float keyd = max((dot(n, key) + wrap) / (1.0 + wrap), 0.0);
            float filld = max((dot(n, fill) + 0.55) / 1.55, 0.0);
            float facing = clamp(dot(n, view), 0.0, 1.0);
            float hemi = clamp(-n.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 ambient = mix(vec3(0.34, 0.28, 0.22), vec3(0.62, 0.64, 0.68), hemi);
            float grain = hash31(v_world * 62.0);
            float mottling = hash31(v_world * 18.0);
            vec3 ivory = vec3(0.94, 0.87, 0.72);
            ivory *= 0.93 + 0.09 * grain;
            ivory = mix(ivory, vec3(0.90, 0.80, 0.64), mottling * 0.18);
            vec3 half_v = normalize(key + view);
            float spec = pow(max(dot(n, half_v), 0.0), 26.0);
            float rim = pow(1.0 - facing, 2.6) * max(dot(n, rim_l), 0.0);
            vec3 col = ivory * (ambient * 0.40 + keyd * 0.68 + filld * 0.24);
            col += vec3(1.0, 0.97, 0.90) * spec * 0.34;
            col += vec3(0.92, 0.94, 0.96) * rim * 0.14;
            frag_color = vec4(clamp(col, 0.0, 1.0), 1.0);
            frag_nrm = vec4(n * 0.5 + 0.5, 1.0);
        }
    """,
}

_QUAD_VERT = """
    #version 410
    in vec2 in_pos;
    out vec2 v_uv;
    void main() {
        v_uv = in_pos * 0.5 + 0.5;
        gl_Position = vec4(in_pos, 0.0, 1.0);
    }
"""

_AO_FRAG = """
    #version 410
    uniform sampler2D u_depth;
    uniform sampler2D u_normal;
    uniform vec2 u_texel;
    in vec2 v_uv;
    out float frag_ao;
    void main() {
        float z = texture(u_depth, v_uv).r;
        if (z >= 0.999) {
            frag_ao = 1.0;
            return;
        }
        vec3 n = normalize(texture(u_normal, v_uv).xyz * 2.0 - 1.0);
        float radius = 8.5;
        vec2 taps[16] = vec2[](
            vec2(1.0, 0.0), vec2(-1.0, 0.0), vec2(0.0, 1.0), vec2(0.0, -1.0),
            vec2(0.707, 0.707), vec2(-0.707, 0.707), vec2(0.707, -0.707), vec2(-0.707, -0.707),
            vec2(0.38, 0.92), vec2(-0.38, 0.92), vec2(0.38, -0.92), vec2(-0.38, -0.92),
            vec2(0.92, 0.38), vec2(-0.92, 0.38), vec2(0.92, -0.38), vec2(-0.92, -0.38)
        );
        float occ = 0.0;
        float cavity = 0.0;
        for (int i = 0; i < 16; i++) {
            vec2 uv2 = v_uv + taps[i] * u_texel * radius;
            float z2 = texture(u_depth, uv2).r;
            if (z2 >= 0.999) {
                continue;
            }
            float closer = z - z2;
            if (closer > 0.0018 && closer < 0.075) {
                occ += 1.0 - closer / 0.075;
            }
            if (closer > 0.0008) {
                cavity += 1.0;
            }
        }
        // Depth valley: sockets and rib gaps sit behind nearby bone.
        float valley = 0.0;
        float z_l = texture(u_depth, v_uv - vec2(u_texel.x * 2.0, 0.0)).r;
        float z_r = texture(u_depth, v_uv + vec2(u_texel.x * 2.0, 0.0)).r;
        float z_u = texture(u_depth, v_uv - vec2(0.0, u_texel.y * 2.0)).r;
        float z_d = texture(u_depth, v_uv + vec2(0.0, u_texel.y * 2.0)).r;
        if (z_l < 0.999) valley += max(z - z_l, 0.0);
        if (z_r < 0.999) valley += max(z - z_r, 0.0);
        if (z_u < 0.999) valley += max(z - z_u, 0.0);
        if (z_d < 0.999) valley += max(z - z_d, 0.0);
        float ao = 1.0 - clamp(occ / 16.0, 0.0, 1.0) * 0.78;
        ao *= 1.0 - clamp(cavity / 16.0, 0.0, 1.0) * 0.28;
        ao *= 1.0 - clamp(valley * 9.0, 0.0, 0.42);
        // Keep grazing rims from going black so bone edges stay readable.
        float facing = clamp(abs(n.z), 0.0, 1.0);
        ao = mix(max(ao, 0.62), ao, facing);
        frag_ao = clamp(ao, 0.28, 1.0);
    }
"""

_COMPOSITE_FRAG = """
    #version 410
    uniform sampler2D u_color;
    uniform sampler2D u_ao;
    in vec2 v_uv;
    out vec4 frag;
    void main() {
        vec4 src = texture(u_color, v_uv);
        if (src.a < 0.01) {
            frag = vec4(0.0);
            return;
        }
        float ao = texture(u_ao, v_uv).r;
        float lum = dot(src.rgb, vec3(0.30, 0.50, 0.20));
        // Recess darkening, with highlights left bright enough to read.
        float shade = mix(0.46, 1.0, ao);
        shade = mix(shade, max(shade, 0.80), smoothstep(0.68, 0.92, lum));
        frag = vec4(src.rgb * shade, src.a);
    }
"""


def _gl(style: str = "gray"):
    global _CTX
    if style not in STYLES:
        raise ValueError(f"style must be one of {STYLES}")
    import moderngl

    if _CTX is None:
        _CTX = moderngl.create_standalone_context()
    prog = _PROGS.get(style)
    if prog is None:
        vert = _VERT_LIT if style in ("xray", "bone") else _VERT
        prog = _CTX.program(vertex_shader=vert, fragment_shader=_FRAG[style])
        _PROGS[style] = prog
    return _CTX, prog


def _post_prog(name: str, frag: str):
    global _CTX
    import moderngl

    if _CTX is None:
        _CTX = moderngl.create_standalone_context()
    prog = _PROGS.get(name)
    if prog is None:
        prog = _CTX.program(vertex_shader=_QUAD_VERT, fragment_shader=frag)
        _PROGS[name] = prog
    return prog


def _quad():
    global _QUAD
    ctx = _CTX
    if _QUAD is None:
        import numpy as np

        _QUAD = ctx.buffer(
            np.array([-1.0, -1.0, 1.0, -1.0, -1.0, 1.0, 1.0, 1.0], dtype="f4").tobytes()
        )
    return _QUAD


def _draw_quad(prog) -> None:
    vao = _CTX.vertex_array(prog, [(_quad(), "2f", "in_pos")])
    vao.render(mode=_CTX.TRIANGLE_STRIP)
    vao.release()


def _lit_targets(width: int, height: int, with_normals: bool):
    key = ("lit", width, height, with_normals)
    cached = _FBO_CACHE.get(key)
    if cached is not None:
        return cached
    ctx = _CTX
    color = ctx.texture((width, height), 4)
    color.filter = (ctx.LINEAR, ctx.LINEAR)
    depth = ctx.depth_texture((width, height))
    depth.filter = (ctx.NEAREST, ctx.NEAREST)
    attachments = [color]
    normal = None
    if with_normals:
        normal = ctx.texture((width, height), 4)
        normal.filter = (ctx.LINEAR, ctx.LINEAR)
        attachments.append(normal)
    fbo = ctx.framebuffer(color_attachments=attachments, depth_attachment=depth)
    ao = ctx.texture((width, height), 1, dtype="f4")
    ao.filter = (ctx.LINEAR, ctx.LINEAR)
    ao_fbo = ctx.simple_framebuffer((width, height), components=4)
    out_fbo = ctx.simple_framebuffer((width, height), components=4)
    packed = {
        "fbo": fbo,
        "color": color,
        "normal": normal,
        "depth": depth,
        "ao": ao,
        "ao_fbo": ao_fbo,
        "out_fbo": out_fbo,
    }
    _FBO_CACHE[key] = packed
    return packed


def _face_normals(verts: np.ndarray, faces: np.ndarray) -> np.ndarray:
    nrm = np.zeros_like(verts)
    v0 = verts[faces[:, 0]]
    v1 = verts[faces[:, 1]]
    v2 = verts[faces[:, 2]]
    fn = np.cross(v1 - v0, v2 - v0)
    for i in range(3):
        np.add.at(nrm, faces[:, i], fn)
    lens = np.linalg.norm(nrm, axis=1, keepdims=True)
    lens = np.maximum(lens, 1e-9)
    return nrm / lens


def _project_meshes(
    asset: SkeletonAsset,
    fitted: list[np.ndarray],
    coef: np.ndarray,
    width: int,
    height: int,
    image_corr: Optional[np.ndarray],
    head_snap: Optional[dict],
) -> list[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    z_all = np.concatenate([v[:, 2] for v in fitted])
    z0, z1 = float(z_all.min()), float(z_all.max())
    span = max(z1 - z0, 1e-4)
    packed = []
    for mesh, verts in zip(asset.meshes, fitted):
        pix = project_points(verts, coef)
        if image_corr is not None:
            pix = apply_image_correction(pix, image_corr)
        if head_snap is not None and mesh.group == "head":
            pix = apply_head_snap(pix, head_snap)
        ndc = np.empty((len(verts), 3), dtype=np.float32)
        ndc[:, 0] = (pix[:, 0] / width) * 2.0 - 1.0
        ndc[:, 1] = 1.0 - (pix[:, 1] / height) * 2.0
        # Smaller MediaPipe z is closer to camera.
        ndc[:, 2] = ((verts[:, 2] - z0) / span) * 1.8 - 0.9
        nrm = _face_normals(verts, mesh.faces).astype(np.float32)
        packed.append(
            (ndc, nrm, verts.astype(np.float32), mesh.faces.astype(np.int32))
        )
    return packed


def _draw_meshes(ctx, prog, packed, with_world: bool) -> None:
    for ndc, nrm, world, faces in packed:
        vbo_p = ctx.buffer(ndc.tobytes())
        vbo_n = ctx.buffer(nrm.tobytes())
        ibo = ctx.buffer(faces.tobytes())
        attribs = [(vbo_p, "3f", "in_pos"), (vbo_n, "3f", "in_nrm")]
        vbo_w = None
        if with_world:
            vbo_w = ctx.buffer(world.tobytes())
            attribs.append((vbo_w, "3f", "in_world"))
        vao = ctx.vertex_array(prog, attribs, ibo)
        vao.render()
        vao.release()
        vbo_p.release()
        vbo_n.release()
        if vbo_w is not None:
            vbo_w.release()
        ibo.release()


def _apply_bone_ao(width: int, height: int, targets: dict) -> None:
    ctx = _CTX
    ao_tex = targets["ao"]
    ao_fbo = targets.get("ao_mrt")
    if ao_fbo is None:
        ao_fbo = ctx.framebuffer(color_attachments=[ao_tex])
        targets["ao_mrt"] = ao_fbo
    ao_prog = _post_prog("ao", _AO_FRAG)
    ao_fbo.use()
    ctx.disable(ctx.DEPTH_TEST)
    ctx.disable(ctx.BLEND)
    targets["depth"].use(0)
    targets["normal"].use(1)
    ao_prog["u_depth"].value = 0
    ao_prog["u_normal"].value = 1
    ao_prog["u_texel"].value = (1.0 / width, 1.0 / height)
    _draw_quad(ao_prog)

    out_fbo = targets["out_fbo"]
    out_fbo.use()
    ctx.clear(0.0, 0.0, 0.0, 0.0)
    comp = _post_prog("bone_composite", _COMPOSITE_FRAG)
    targets["color"].use(0)
    ao_tex.use(1)
    comp["u_color"].value = 0
    comp["u_ao"].value = 1
    _draw_quad(comp)


def render_plate(
    asset: SkeletonAsset,
    fitted: list[np.ndarray],
    coef: np.ndarray,
    width: int,
    height: int,
    field_rgb: tuple[int, int, int] = (245, 245, 245),
    image_corr: Optional[np.ndarray] = None,
    style: str = "gray",
    head_snap: Optional[dict] = None,
) -> Image.Image:
    if style not in STYLES:
        raise ValueError(f"style must be one of {STYLES}")
    ctx, prog = _gl(style)
    packed = _project_meshes(
        asset, fitted, coef, width, height, image_corr, head_snap
    )

    if style in ("xray", "bone"):
        targets = _lit_targets(width, height, with_normals=(style == "bone"))
        fbo = targets["fbo"]
        fbo.use()
        ctx.clear(0.0, 0.0, 0.0, 0.0)
        ctx.enable(ctx.DEPTH_TEST)
        if style == "xray":
            ctx.enable(ctx.BLEND)
            ctx.blend_func = ctx.SRC_ALPHA, ctx.ONE_MINUS_SRC_ALPHA
        else:
            ctx.disable(ctx.BLEND)
        _draw_meshes(ctx, prog, packed, with_world=True)
        if style == "xray":
            raw = fbo.read(components=4, alignment=1)
            img = Image.frombytes("RGBA", (width, height), raw).transpose(
                Image.Transpose.FLIP_TOP_BOTTOM
            )
            ctx.disable(ctx.BLEND)
            return img
        _apply_bone_ao(width, height, targets)
        raw = targets["out_fbo"].read(components=4, alignment=1)
        return Image.frombytes("RGBA", (width, height), raw).transpose(
            Image.Transpose.FLIP_TOP_BOTTOM
        )

    key = (width, height)
    fbo = _FBO_CACHE.get(key)
    if fbo is None:
        fbo = ctx.simple_framebuffer((width, height), components=4)
        _FBO_CACHE[key] = fbo
    fbo.use()
    if style == "metallic":
        ctx.clear(16 / 255.0, 16 / 255.0, 18 / 255.0, 1.0)
        ctx.disable(ctx.BLEND)
    else:
        ctx.clear(field_rgb[0] / 255.0, field_rgb[1] / 255.0, field_rgb[2] / 255.0, 1.0)
        ctx.disable(ctx.BLEND)
    ctx.enable(ctx.DEPTH_TEST)
    # MediaPipe world: camera looks toward +Z, so light from the camera.
    prog["u_light"].value = (0.15, -0.25, -0.96)
    _draw_meshes(ctx, prog, packed, with_world=False)
    raw = fbo.read(components=3, alignment=1)
    img = Image.frombytes("RGB", (width, height), raw).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    return img


def _xray_clinical_overlay(base: Image.Image, plate_rgba: Image.Image) -> Image.Image:
    """Cool translucent bone over the photo, with tissue darkened under the bone.

    Straight alpha compositing of a light plate on skin reads as a faint ghost.
    Darkening the tissue and adding a cool bone tint keeps the photo visible
    through the bone while rims stay brighter than the interior.
    """
    photo = np.asarray(base.convert("RGB")).astype(np.float32)
    plate = np.asarray(plate_rgba.convert("RGBA")).astype(np.float32)
    alpha = np.clip(plate[..., 3:4] / 255.0, 0.0, 1.0)
    alpha = (alpha ** 1.02) * 0.94
    lum = plate[..., :3].mean(axis=2, keepdims=True) / 255.0
    cool = np.array([186.0, 214.0, 236.0], dtype=np.float32) * (0.58 + 0.42 * lum)
    out = photo * (1.0 - 0.22 * alpha) + cool * alpha * 0.78
    knee = 226.0
    over = np.maximum(out - knee, 0.0)
    out = np.where(out < knee, out, knee + over * 0.32)
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))


def overlay_on_clean(
    clean: Image.Image,
    plate: Image.Image,
    alpha: float = 0.55,
    style: str = "gray",
) -> Image.Image:
    base = clean.convert("RGB").resize(plate.size, Image.Resampling.LANCZOS)
    if style == "xray-legacy":
        plate_rgba = plate.convert("RGBA").resize(base.size, Image.Resampling.LANCZOS)
        return Image.alpha_composite(base.convert("RGBA"), plate_rgba).convert("RGB")
    if style in ("xray", "bone"):
        plate_rgba = plate.convert("RGBA").resize(base.size, Image.Resampling.LANCZOS)
        if style == "xray":
            return _xray_clinical_overlay(base, plate_rgba)
        # Ivory bone stays opaque enough for recesses and highlights to read.
        arr = np.asarray(plate_rgba).astype(np.float32)
        arr[..., 3] *= min(max(alpha + 0.38, 0.0), 1.0)
        plate_rgba = Image.fromarray(np.clip(arr, 0, 255).astype(np.uint8), "RGBA")
        return Image.alpha_composite(base.convert("RGBA"), plate_rgba).convert("RGB")
    arr_b = np.asarray(base).astype(np.float32)
    arr_p = np.asarray(plate.convert("RGB")).astype(np.float32)
    lum = arr_p.mean(axis=2, keepdims=True)
    if style == "metallic":
        # Dark field is the transparent ground; metal bone stays opaque.
        mask = np.clip((lum - 28.0) / 24.0, 0.0, 1.0) * min(alpha + 0.25, 1.0)
    else:
        # Treat near-white plate pixels as transparent.
        mask = np.clip((230.0 - lum) / 40.0, 0.0, 1.0) * alpha
    out = arr_b * (1.0 - mask) + arr_p * mask
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
