import type { PoseKeypoint } from "./poseMusic";
import type { FrostOverlayLayer } from "./types";
import {
  applyBoneLineStyle,
  normalizeBoneLineStyle,
  resetBoneLineStyle,
} from "../effects/skeletonOverlay";

const CONF_MIN = 0.3;

/** Same COCO connections as paintActivityOverlays / in-app skeleton. */
const ALL_CONNECTIONS: [number, number][] = [
  [5, 7],
  [7, 9],
  [6, 8],
  [8, 10],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [5, 6],
  [11, 12],
  [5, 11],
  [6, 12],
];

function kpXY(
  keypoints: PoseKeypoint[],
  idxOrName: number | string
): { x: number; y: number } | null {
  if (typeof idxOrName === "string") {
    if (idxOrName === "shoulder_mid") {
      const a = kpXY(keypoints, 5);
      const b = kpXY(keypoints, 6);
      if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return a || b;
    }
    if (idxOrName === "hip_mid") {
      const a = kpXY(keypoints, 11);
      const b = kpXY(keypoints, 12);
      if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return a || b;
    }
    const byName = keypoints.find((k) => k.name === idxOrName);
    if (byName && (byName.score ?? 1) > CONF_MIN) {
      return { x: byName.x, y: byName.y };
    }
    return null;
  }
  const k = keypoints[idxOrName];
  if (!k || (k.score ?? 1) <= CONF_MIN) return null;
  return { x: k.x, y: k.y };
}

function withAlpha(hex: string, opacity: number): string {
  const c = hex.replace("#", "");
  if (c.length !== 6) return hex;
  const a = Math.round(Math.max(0, Math.min(1, opacity)) * 255)
    .toString(16)
    .padStart(2, "0");
  return `#${c}${a}`;
}

/**
 * Draw Mova skeleton (+ optional mobility axes) onto a transparent canvas.
 * Keypoints expected in plate pixel space (1080×1920 for frost-lab).
 * Stroke weights match in-app display-px (no extra plate scale).
 */
export function drawMovaOverlay(
  w: number,
  h: number,
  keypoints: PoseKeypoint[] | undefined | null,
  layer: FrostOverlayLayer
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  if (!layer.enabled || !keypoints?.length || layer.opacity <= 0) return c;

  const op = layer.opacity;
  const boneColor = withAlpha(layer.boneColor || "#00ff00", op);
  const jointColor = withAlpha(layer.jointColor || "#00ff00", op);
  const boneW = Math.max(1, layer.boneWeight ?? 2);
  const jointR = Math.max(1, layer.jointSize ?? 4);
  const boneLineStyle = normalizeBoneLineStyle(layer.boneLineStyle);
  const selectedBones = layer.selectedBones;
  const selectedJoints = layer.selectedJoints;
  const showBones = layer.showBones !== false;
  const showJoints = layer.showJoints !== false;

  if (layer.skeleton) {
    if (showBones) {
      ctx.strokeStyle = boneColor;
      ctx.lineWidth = boneW;
      for (const [i, j] of ALL_CONNECTIONS) {
        const key = `${i}-${j}`;
        if (selectedBones && selectedBones.length > 0 && !selectedBones.includes(key)) {
          continue;
        }
        const a = kpXY(keypoints, i);
        const b = kpXY(keypoints, j);
        if (!a || !b) continue;
        applyBoneLineStyle(ctx, boneLineStyle);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        resetBoneLineStyle(ctx);
      }
    }
    if (showJoints) {
      ctx.fillStyle = jointColor;
      for (let i = 0; i < 17; i++) {
        if (
          selectedJoints &&
          selectedJoints.length > 0 &&
          !selectedJoints.includes(i)
        ) {
          continue;
        }
        const p = kpXY(keypoints, i);
        if (!p) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, jointR, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (layer.mobility) {
    const axisColor = withAlpha(layer.axisColor || "#ffffff", op * 0.85);
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = Math.max(1, 1.5);
    for (const target of [
      "left_shoulder",
      "right_shoulder",
      "left_hip",
      "right_hip",
    ] as const) {
      const p = kpXY(keypoints, target);
      if (!p) continue;
      const half = 180;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y - half);
      ctx.lineTo(p.x, p.y + half);
      ctx.stroke();
    }
    for (const side of ["left", "right"] as const) {
      const joint = kpXY(keypoints, `${side}_shoulder`);
      const el = kpXY(keypoints, `${side}_elbow`);
      const hip = kpXY(keypoints, `${side}_hip`);
      if (!joint) continue;
      const r = 48;
      ctx.beginPath();
      if (hip && el) {
        const a0 = Math.atan2(hip.y - joint.y, hip.x - joint.x);
        const a1 = Math.atan2(el.y - joint.y, el.x - joint.x);
        ctx.arc(joint.x, joint.y, r, a0, a1);
      } else {
        ctx.arc(joint.x, joint.y, r, 0, Math.PI * 1.5);
      }
      ctx.stroke();
    }
  }

  return c;
}
