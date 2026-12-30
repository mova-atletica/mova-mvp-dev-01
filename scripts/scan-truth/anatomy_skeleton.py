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

    frontal = need("frontal bone")
    joints["nose"] = frontal[frontal[:, 1].argmin()]
    joints["left_ear"] = need("left temporal bone").mean(axis=0)
    joints["right_ear"] = need("right temporal bone").mean(axis=0)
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

    head_keys = ["nose", "left_ear", "right_ear", "neck"]
    rest_head = np.stack([rest[k] for k in head_keys])
    pose_head = np.stack([pose_j[k] for k in head_keys])
    h_scale, h_rot, h_trans = _similarity(rest_head, pose_head)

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
        "side": bool(pose["side"]),
        "notes": notes,
        "attribution": ATTRIBUTION,
    }
    return fitted, meta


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
_PROG = None
_FBO_CACHE: dict[tuple[int, int], object] = {}


def _gl():
    global _CTX, _PROG
    if _CTX is not None:
        return _CTX, _PROG
    import moderngl

    ctx = moderngl.create_standalone_context()
    prog = ctx.program(
        vertex_shader="""
            #version 410
            in vec3 in_pos;
            in vec3 in_nrm;
            uniform vec3 u_light;
            out float v_lit;
            void main() {
                gl_Position = vec4(in_pos, 1.0);
                float ndotl = max(dot(normalize(in_nrm), normalize(u_light)), 0.0);
                float facing = abs(normalize(in_nrm).z);
                v_lit = 0.18 + 0.42 * ndotl + 0.40 * facing;
            }
        """,
        fragment_shader="""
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
    )
    _CTX, _PROG = ctx, prog
    return ctx, prog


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


def render_plate(
    asset: SkeletonAsset,
    fitted: list[np.ndarray],
    coef: np.ndarray,
    width: int,
    height: int,
    field_rgb: tuple[int, int, int] = (245, 245, 245),
    image_corr: Optional[np.ndarray] = None,
) -> Image.Image:
    ctx, prog = _gl()
    key = (width, height)
    fbo = _FBO_CACHE.get(key)
    if fbo is None:
        fbo = ctx.simple_framebuffer((width, height), components=4)
        _FBO_CACHE[key] = fbo
    fbo.use()
    ctx.clear(field_rgb[0] / 255.0, field_rgb[1] / 255.0, field_rgb[2] / 255.0, 1.0)
    ctx.enable(ctx.DEPTH_TEST)
    # MediaPipe world: camera looks toward +Z, so light from the camera.
    prog["u_light"].value = (0.15, -0.25, -0.96)

    z_all = np.concatenate([v[:, 2] for v in fitted])
    z0, z1 = float(z_all.min()), float(z_all.max())
    span = max(z1 - z0, 1e-4)

    pos_all = []
    for mesh, verts in zip(asset.meshes, fitted):
        pix = project_points(verts, coef)
        if image_corr is not None:
            pix = apply_image_correction(pix, image_corr)
        ndc = np.empty((len(verts), 3), dtype=np.float32)
        ndc[:, 0] = (pix[:, 0] / width) * 2.0 - 1.0
        ndc[:, 1] = 1.0 - (pix[:, 1] / height) * 2.0
        # Smaller MediaPipe z is closer to camera.
        ndc[:, 2] = ((verts[:, 2] - z0) / span) * 1.8 - 0.9
        nrm = _face_normals(verts, mesh.faces).astype(np.float32)
        pos_all.append((ndc, nrm, mesh.faces.astype(np.int32)))

    for ndc, nrm, faces in pos_all:
        vbo_p = ctx.buffer(ndc.tobytes())
        vbo_n = ctx.buffer(nrm.tobytes())
        ibo = ctx.buffer(faces.tobytes())
        vao = ctx.vertex_array(
            prog,
            [(vbo_p, "3f", "in_pos"), (vbo_n, "3f", "in_nrm")],
            ibo,
        )
        vao.render()
        vao.release()
        vbo_p.release()
        vbo_n.release()
        ibo.release()

    raw = fbo.read(components=3, alignment=1)
    img = Image.frombytes("RGB", (width, height), raw).transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    return img


def overlay_on_clean(clean: Image.Image, plate: Image.Image, alpha: float = 0.55) -> Image.Image:
    base = clean.convert("RGB").resize(plate.size, Image.Resampling.LANCZOS)
    arr_b = np.asarray(base).astype(np.float32)
    arr_p = np.asarray(plate.convert("RGB")).astype(np.float32)
    # Treat near-white plate pixels as transparent.
    lum = arr_p.mean(axis=2, keepdims=True)
    mask = np.clip((230.0 - lum) / 40.0, 0.0, 1.0) * alpha
    out = arr_b * (1.0 - mask) + arr_p * mask
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8))
