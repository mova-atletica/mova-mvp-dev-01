import type { JointName, NormPoint } from "./types";

const KEYPOINT_NAME_TO_INDEX: Record<string, number> = {
  nose: 0,
  left_eye: 1,
  right_eye: 2,
  left_ear: 3,
  right_ear: 4,
  left_shoulder: 5,
  right_shoulder: 6,
  left_elbow: 7,
  right_elbow: 8,
  left_wrist: 9,
  right_wrist: 10,
  left_hip: 11,
  right_hip: 12,
  left_knee: 13,
  right_knee: 14,
  left_ankle: 15,
  right_ankle: 16,
};

type RawKp = { x: number; y: number; score?: number; name?: string };

function valid(kp: RawKp | null | undefined): kp is RawKp {
  return Boolean(
    kp &&
      Number.isFinite(kp.x) &&
      Number.isFinite(kp.y) &&
      (kp.score ?? 1) >= 0.2
  );
}

function getNamed(keypoints: RawKp[], name: string): RawKp | null {
  const byName = keypoints.find((k) => k.name === name);
  if (valid(byName)) return byName;
  const i = KEYPOINT_NAME_TO_INDEX[name];
  if (i == null) return null;
  const kp = keypoints[i];
  return valid(kp) ? kp : null;
}

function mid(a: RawKp, b: RawKp): RawKp {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, score: 1 };
}

/** Resolve joint / mid targets in pixel space. */
export function resolveJointPx(
  keypoints: RawKp[] | undefined,
  name: JointName
): { x: number; y: number } | null {
  if (!keypoints?.length) return null;
  if (name === "shoulder_mid") {
    const l = getNamed(keypoints, "left_shoulder");
    const r = getNamed(keypoints, "right_shoulder");
    return l && r ? mid(l, r) : null;
  }
  if (name === "hip_mid") {
    const l = getNamed(keypoints, "left_hip");
    const r = getNamed(keypoints, "right_hip");
    return l && r ? mid(l, r) : null;
  }
  if (name === "body_center") {
    const s = resolveJointPx(keypoints, "shoulder_mid");
    const h = resolveJointPx(keypoints, "hip_mid");
    if (s && h) return { x: (s.x + h.x) / 2, y: (s.y + h.y) / 2 };
    return s ?? h;
  }
  const kp = getNamed(keypoints, name);
  return kp ? { x: kp.x, y: kp.y } : null;
}

export function toNorm(
  p: { x: number; y: number },
  plateW: number,
  plateH: number
): NormPoint {
  const w = Math.max(1, plateW);
  const h = Math.max(1, plateH);
  return {
    x: Math.min(1, Math.max(0, p.x / w)),
    y: Math.min(1, Math.max(0, p.y / h)),
  };
}

export function resolveJointNorm(
  keypoints: RawKp[] | undefined,
  name: JointName,
  plateW: number,
  plateH: number
): NormPoint | null {
  const px = resolveJointPx(keypoints, name);
  return px ? toNorm(px, plateW, plateH) : null;
}

export const MOBILITY_ARC_JOINTS: Record<
  string,
  [JointName, JointName, JointName]
> = {
  left_knee: ["left_hip", "left_knee", "left_ankle"],
  right_knee: ["right_hip", "right_knee", "right_ankle"],
  left_hip: ["left_shoulder", "left_hip", "left_knee"],
  right_hip: ["right_shoulder", "right_hip", "right_knee"],
  left_shoulder: ["left_hip", "left_shoulder", "left_elbow"],
  right_shoulder: ["right_hip", "right_shoulder", "right_elbow"],
  left_elbow: ["left_shoulder", "left_elbow", "left_wrist"],
  right_elbow: ["right_shoulder", "right_elbow", "right_wrist"],
};

export const DEFAULT_AUTO_AXIS_TARGETS: {
  target: JointName;
  orient: "h" | "v";
}[] = [
  { target: "shoulder_mid", orient: "h" },
  { target: "hip_mid", orient: "h" },
  { target: "body_center", orient: "v" },
];

export const DEFAULT_AUTO_ARC_JOINTS = [
  "left_shoulder",
  "right_shoulder",
] as const;
