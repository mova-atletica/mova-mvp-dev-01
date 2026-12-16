import type { ScaleName } from "./types";

const SCALE_INTERVALS: Record<ScaleName, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  pentatonic: [0, 3, 5, 7, 10],
};

export type PoseKeypoint = {
  x: number;
  y: number;
  score?: number;
  name?: string;
};

const KP_INDEX: Record<string, number> = {
  nose: 0,
  left_shoulder: 5,
  right_shoulder: 6,
  left_elbow: 7,
  right_elbow: 8,
  left_wrist: 9,
  right_wrist: 10,
  left_hip: 11,
  right_hip: 12,
};

function kp(keypoints: PoseKeypoint[], name: string): PoseKeypoint | null {
  const byName = keypoints.find((k) => k.name === name);
  if (byName && (byName.score ?? 1) > 0.2) return byName;
  const i = KP_INDEX[name];
  if (i == null || !keypoints[i]) return null;
  if ((keypoints[i].score ?? 1) <= 0.2) return null;
  return keypoints[i];
}

function angleDeg(
  a: PoseKeypoint,
  b: PoseKeypoint,
  c: PoseKeypoint
): number {
  const ang =
    (Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x)) *
    (180 / Math.PI);
  let d = Math.abs(ang);
  if (d > 180) d = 360 - d;
  return d;
}

/** Normalize a 0–1 control value from pose for a joint mapping. */
export function poseControlValue(
  keypoints: PoseKeypoint[],
  joint: string
): number {
  if (joint === "left_wrist_y" || joint === "right_wrist_y") {
    const side = joint.startsWith("left") ? "left" : "right";
    const w = kp(keypoints, `${side}_wrist`);
    if (!w) return 0.5;
    // y grows downward; invert so raised = higher pitch
    return Math.min(1, Math.max(0, 1 - w.y / 1920));
  }
  if (joint.endsWith("_shoulder")) {
    const side = joint.startsWith("left") ? "left" : "right";
    const hip = kp(keypoints, `${side}_hip`);
    const sh = kp(keypoints, `${side}_shoulder`);
    const el = kp(keypoints, `${side}_elbow`);
    if (!hip || !sh || !el) return 0.5;
    return Math.min(1, Math.max(0, angleDeg(hip, sh, el) / 180));
  }
  if (joint.endsWith("_elbow")) {
    const side = joint.startsWith("left") ? "left" : "right";
    const sh = kp(keypoints, `${side}_shoulder`);
    const el = kp(keypoints, `${side}_elbow`);
    const wr = kp(keypoints, `${side}_wrist`);
    if (!sh || !el || !wr) return 0.5;
    return Math.min(1, Math.max(0, angleDeg(sh, el, wr) / 180));
  }
  return 0.5;
}

export function droneControlValue(
  keypoints: PoseKeypoint[],
  source: "shoulder_width" | "hip_shoulder" | "body_y"
): number {
  const ls = kp(keypoints, "left_shoulder");
  const rs = kp(keypoints, "right_shoulder");
  const lh = kp(keypoints, "left_hip");
  const rh = kp(keypoints, "right_hip");
  if (source === "shoulder_width") {
    if (!ls || !rs) return 0.5;
    const w = Math.hypot(rs.x - ls.x, rs.y - ls.y);
    return Math.min(1, Math.max(0, w / 400));
  }
  if (source === "hip_shoulder") {
    if (!ls || !rs || !lh || !rh) return 0.5;
    const smx = (ls.x + rs.x) / 2;
    const smy = (ls.y + rs.y) / 2;
    const hmx = (lh.x + rh.x) / 2;
    const hmy = (lh.y + rh.y) / 2;
    const d = Math.hypot(smx - hmx, smy - hmy);
    return Math.min(1, Math.max(0, d / 500));
  }
  // body_y
  if (!ls || !rs || !lh || !rh) return 0.5;
  const cy = (ls.y + rs.y + lh.y + rh.y) / 4;
  return Math.min(1, Math.max(0, 1 - cy / 1920));
}

export function midiFromControl(
  t: number,
  keyRoot: number,
  scale: ScaleName,
  octave: number
): number {
  const intervals = SCALE_INTERVALS[scale] || SCALE_INTERVALS.minor;
  const deg = Math.floor(Math.min(0.999, Math.max(0, t)) * intervals.length);
  const oct = octave + Math.floor(t * 2); // slight octave lift at top
  return 12 * oct + (keyRoot % 12) + intervals[deg];
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export const KEY_ROOT_LABELS = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];
