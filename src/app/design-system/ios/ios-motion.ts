/** Port of the iOS Motion Lab kinematics so the web page draws the same modeled reps. */

export type ExerciseId = "pullups" | "pushups" | "squat";
export type Joint =
  | "nose"
  | "leftShoulder"
  | "rightShoulder"
  | "leftElbow"
  | "rightElbow"
  | "leftWrist"
  | "rightWrist"
  | "leftHip"
  | "rightHip"
  | "leftKnee"
  | "rightKnee"
  | "leftAnkle"
  | "rightAnkle";

export type Point = { x: number; y: number };
export type Pose = Record<Joint, Point>;

export const PEAK_PHASE = 0.47;
export const REP_DURATION = 2.8;
export const SERIES_REPS = 3;
export const SAMPLES_PER_REP = 60;
export const HEAD_RADIUS = 0.11;

export const EXERCISES: { id: ExerciseId; label: string; joint: string }[] = [
  { id: "pullups", label: "Pull-up", joint: "Elbow" },
  { id: "pushups", label: "Push-up", joint: "Elbow" },
  { id: "squat", label: "Squat", joint: "Knee" },
];

export const SPORT_COLORS: Record<
  string,
  { glow: string; counter: string; line: string; label: string }
> = {
  pullups: { glow: "#ff8a2a", counter: "#e85a18", line: "#ffb56a", label: "Pull-ups" },
  pushups: { glow: "#6eb6d4", counter: "#3d6f9a", line: "#9fd4ee", label: "Push-ups" },
  squat: { glow: "#86c48a", counter: "#3f7a62", line: "#b7e4ba", label: "Squat" },
  plank: { glow: "#b1a5c8", counter: "#665a86", line: "#cec4e4", label: "Plank" },
  handstand: { glow: "#5fc4b6", counter: "#2c756e", line: "#98ddd2", label: "Handstand" },
  studio: { glow: "#d8a874", counter: "#6d5a48", line: "#ecd0ad", label: "Studio" },
};

const FULL_BONES: [Joint, Joint][] = [
  ["leftShoulder", "rightShoulder"],
  ["leftShoulder", "leftElbow"],
  ["leftElbow", "leftWrist"],
  ["rightShoulder", "rightElbow"],
  ["rightElbow", "rightWrist"],
  ["leftShoulder", "leftHip"],
  ["rightShoulder", "rightHip"],
  ["leftHip", "rightHip"],
  ["leftHip", "leftKnee"],
  ["leftKnee", "leftAnkle"],
  ["rightHip", "rightKnee"],
  ["rightKnee", "rightAnkle"],
];

const SIDE_BONES: [Joint, Joint][] = [
  ["rightAnkle", "rightKnee"],
  ["rightKnee", "rightHip"],
  ["rightHip", "rightShoulder"],
  ["rightShoulder", "rightElbow"],
  ["rightElbow", "rightWrist"],
];

export function bonesFor(exercise: ExerciseId): [Joint, Joint][] {
  return exercise === "pullups" ? FULL_BONES : SIDE_BONES;
}

export function propsFor(exercise: ExerciseId): { y: number; from: number; to: number }[] {
  if (exercise === "pullups") return [{ y: 2.05, from: -0.52, to: 0.52 }];
  if (exercise === "pushups") return [{ y: 0, from: -0.18, to: 1.62 }];
  return [{ y: 0, from: -0.5, to: 0.6 }];
}

export function effort(phase: number): number {
  const p = phase - Math.floor(phase);
  const smooth = (t: number) => t * t * (3 - 2 * t);
  if (p < 0.42) return smooth(p / 0.42);
  if (p < 0.52) return 1;
  return 1 - smooth((p - 0.52) / 0.48);
}

function ik(root: Point, end: Point, l1: number, l2: number, hint: Point): Point {
  const dx = end.x - root.x;
  const dy = end.y - root.y;
  const length = Math.max(Math.hypot(dx, dy), 1e-4);
  const ux = dx / length;
  const uy = dy / length;
  const d = Math.min(length, l1 + l2 - 1e-4);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const base = { x: root.x + ux * a, y: root.y + uy * a };
  const c1 = { x: base.x - uy * h, y: base.y + ux * h };
  const c2 = { x: base.x + uy * h, y: base.y - ux * h };
  return Math.hypot(c1.x - hint.x, c1.y - hint.y) < Math.hypot(c2.x - hint.x, c2.y - hint.y) ? c1 : c2;
}

function sideView(p: {
  ankle: Point;
  knee: Point;
  hip: Point;
  shoulder: Point;
  elbow: Point;
  wrist: Point;
  nose: Point;
}): Pose {
  return {
    nose: p.nose,
    leftShoulder: p.shoulder,
    rightShoulder: p.shoulder,
    leftElbow: p.elbow,
    rightElbow: p.elbow,
    leftWrist: p.wrist,
    rightWrist: p.wrist,
    leftHip: p.hip,
    rightHip: p.hip,
    leftKnee: p.knee,
    rightKnee: p.knee,
    leftAnkle: p.ankle,
    rightAnkle: p.ankle,
  };
}

export function poseAt(exercise: ExerciseId, phase: number, depth = 1): Pose {
  const s = effort(phase) * depth;
  if (exercise === "pullups") {
    const handY = 2.05;
    const shoulderY = 1.5 + 0.36 * s;
    const sL = { x: -0.19, y: shoulderY };
    const sR = { x: 0.19, y: shoulderY };
    const wL = { x: -0.25, y: handY };
    const wR = { x: 0.25, y: handY };
    const eL = ik(sL, wL, 0.29, 0.27, { x: -1.5, y: shoulderY });
    const eR = ik(sR, wR, 0.29, 0.27, { x: 1.5, y: shoulderY });
    const hipY = shoulderY - 0.5;
    const kneeY = hipY - 0.42;
    const ankleY = kneeY - (0.36 - 0.08 * s);
    return {
      nose: { x: 0, y: shoulderY + 0.21 },
      leftShoulder: sL,
      rightShoulder: sR,
      leftElbow: eL,
      rightElbow: eR,
      leftWrist: wL,
      rightWrist: wR,
      leftHip: { x: -0.11, y: hipY },
      rightHip: { x: 0.11, y: hipY },
      leftKnee: { x: -0.1, y: kneeY },
      rightKnee: { x: 0.1, y: kneeY },
      leftAnkle: { x: -0.06, y: ankleY },
      rightAnkle: { x: 0.06, y: ankleY },
    };
  }
  if (exercise === "pushups") {
    const total = 1.38;
    const ankle = { x: 0, y: 0.06 };
    const topHeight = 0.56;
    const bottomHeight = 0.16;
    const height = topHeight - (topHeight - bottomHeight) * s;
    const theta = Math.asin(Math.min(0.99, (height - ankle.y) / total));
    const thetaTop = Math.asin((topHeight - ankle.y) / total);
    const dir = { x: Math.cos(theta), y: Math.sin(theta) };
    const add = (a: Point, b: Point, k: number) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
    const knee = add(ankle, dir, 0.44);
    const hip = add(ankle, dir, 0.88);
    const shoulder = add(ankle, dir, total);
    const wrist = { x: ankle.x + total * Math.cos(thetaTop), y: 0.02 };
    const elbow = ik(shoulder, wrist, 0.29, 0.27, { x: shoulder.x - 0.6, y: shoulder.y + 0.6 });
    const nose = { x: shoulder.x + dir.x * 0.24 + 0.02, y: shoulder.y + dir.y * 0.24 + 0.03 };
    return sideView({ ankle, knee, hip, shoulder, elbow, wrist, nose });
  }
  const rad = (d: number) => (d * Math.PI) / 180;
  const ankle = { x: 0, y: 0.08 };
  const shin = rad(30 * s);
  const thigh = rad(8 + 88 * s);
  const torso = rad(6 + 40 * s);
  const arm = rad(15 + 75 * s);
  const knee = { x: ankle.x + Math.sin(shin) * 0.44, y: ankle.y + Math.cos(shin) * 0.44 };
  const hip = { x: knee.x - Math.sin(thigh) * 0.44, y: knee.y + Math.cos(thigh) * 0.44 };
  const torsoDir = { x: Math.sin(torso), y: Math.cos(torso) };
  const shoulder = { x: hip.x + torsoDir.x * 0.52, y: hip.y + torsoDir.y * 0.52 };
  const armDir = { x: Math.sin(arm), y: -Math.cos(arm) };
  const elbow = { x: shoulder.x + armDir.x * 0.29, y: shoulder.y + armDir.y * 0.29 };
  const wrist = { x: elbow.x + armDir.x * 0.27, y: elbow.y + armDir.y * 0.27 };
  const nose = { x: shoulder.x + torsoDir.x * 0.22 + 0.05, y: shoulder.y + torsoDir.y * 0.22 };
  return sideView({ ankle, knee, hip, shoulder, elbow, wrist, nose });
}

function jointAngle(a: Point, mid: Point, b: Point): number {
  const v1 = { x: a.x - mid.x, y: a.y - mid.y };
  const v2 = { x: b.x - mid.x, y: b.y - mid.y };
  const n1 = Math.hypot(v1.x, v1.y);
  const n2 = Math.hypot(v2.x, v2.y);
  const cos = Math.max(-1, Math.min(1, (v1.x * v2.x + v1.y * v2.y) / (n1 * n2)));
  return (Math.acos(cos) * 180) / Math.PI;
}

export function flexionAt(exercise: ExerciseId, phase: number, depth = 1): number {
  const p = poseAt(exercise, phase, depth);
  const angle =
    exercise === "squat"
      ? jointAngle(p.rightHip, p.rightKnee, p.rightAnkle)
      : jointAngle(p.rightShoulder, p.rightElbow, p.rightWrist);
  return 180 - angle;
}

export function flexionSeries(exercise: ExerciseId): number[] {
  const depths = [1, 0.96, 0.88];
  const out: number[] = [];
  for (let rep = 0; rep < SERIES_REPS; rep++) {
    for (let i = 0; i < SAMPLES_PER_REP; i++) {
      const phase = i / SAMPLES_PER_REP;
      const index = rep * SAMPLES_PER_REP + i;
      out.push(flexionAt(exercise, phase, depths[rep]) + 1.2 * Math.sin(index * 0.23) + 0.4 * Math.sin(index * 0.61));
    }
  }
  out.push(flexionAt(exercise, 0));
  return out;
}

export type Bounds = { minX: number; minY: number; maxX: number; maxY: number };

const boundsCache = new Map<ExerciseId, Bounds>();

export function boundsFor(exercise: ExerciseId): Bounds {
  const cached = boundsCache.get(exercise);
  if (cached) return cached;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const include = (p: Point, pad = 0) => {
    minX = Math.min(minX, p.x - pad);
    maxX = Math.max(maxX, p.x + pad);
    minY = Math.min(minY, p.y - pad);
    maxY = Math.max(maxY, p.y + pad);
  };
  for (let step = 0; step <= 50; step++) {
    const pose = poseAt(exercise, step / 50);
    (Object.keys(pose) as Joint[]).forEach((joint) => include(pose[joint], joint === "nose" ? HEAD_RADIUS : 0));
  }
  propsFor(exercise).forEach((prop) => {
    include({ x: prop.from, y: prop.y });
    include({ x: prop.to, y: prop.y });
  });
  const b = { minX: minX - 0.06, minY: minY - 0.06, maxX: maxX + 0.06, maxY: maxY + 0.06 };
  boundsCache.set(exercise, b);
  return b;
}

export function traceJoints(exercise: ExerciseId): { joint: Joint; primary: boolean }[] {
  if (exercise === "pullups") {
    return [
      { joint: "leftElbow", primary: true },
      { joint: "rightElbow", primary: true },
      { joint: "nose", primary: false },
    ];
  }
  if (exercise === "pushups") {
    return [
      { joint: "rightHip", primary: false },
      { joint: "rightShoulder", primary: false },
      { joint: "rightElbow", primary: true },
      { joint: "nose", primary: false },
    ];
  }
  return [
    { joint: "rightShoulder", primary: false },
    { joint: "rightWrist", primary: false },
    { joint: "rightKnee", primary: false },
    { joint: "rightHip", primary: true },
  ];
}

export function clamp(x: number) {
  return Math.min(1, Math.max(0, x));
}
export function outCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}
export function inOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
export function interval(t: number, begin: number, end: number, curve: (t: number) => number = (v) => v) {
  if (t <= begin) return 0;
  if (t >= end) return 1;
  return curve((t - begin) / (end - begin));
}
