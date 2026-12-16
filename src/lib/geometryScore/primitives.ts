import {
  DEFAULT_AUTO_ARC_JOINTS,
  DEFAULT_AUTO_AXIS_TARGETS,
  MOBILITY_ARC_JOINTS,
  resolveJointNorm,
  resolveJointPx,
  toNorm,
} from "./joints";
import type {
  GeometryScoreRecipe,
  JointName,
  NormPoint,
  ScorePrimitive,
} from "./types";

const VERTICAL_EPS = 0.008; // ~0.8% of plate width
const DEFAULT_AXIS_LENGTH_FRAC = 0.28;
const ARC_SAMPLES = 24;
const DEFAULT_ARC_RADIUS_FRAC = 0.045;

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}

function isVertical(a: NormPoint, b: NormPoint): boolean {
  return Math.abs(a.x - b.x) < VERTICAL_EPS;
}

function sampleArc(
  a: NormPoint,
  b: NormPoint,
  c: NormPoint,
  radiusFrac: number
): NormPoint[] {
  const start = Math.atan2(a.y - b.y, a.x - b.x);
  let end = Math.atan2(c.y - b.y, c.x - b.x);
  while (end < start) end += Math.PI * 2;
  const span = end - start;
  const takeLongWay = span > Math.PI;
  const from = takeLongWay ? end : start;
  const to = takeLongWay ? start + Math.PI * 2 : end;
  const delta = to - from;
  const pts: NormPoint[] = [];
  for (let i = 0; i <= ARC_SAMPLES; i++) {
    const t = i / ARC_SAMPLES;
    const ang = from + delta * t;
    pts.push({
      x: b.x + Math.cos(ang) * radiusFrac,
      y: b.y + Math.sin(ang) * radiusFrac,
    });
  }
  return pts;
}

function pushSegment(
  out: ScorePrimitive[],
  id: string,
  a: NormPoint,
  b: NormPoint,
  color: string
) {
  out.push({
    id,
    kind: "segment",
    a,
    b,
    color,
    vertical: isVertical(a, b),
  });
}

export function buildScorePrimitives(
  recipe: GeometryScoreRecipe,
  keypoints: { x: number; y: number; score?: number; name?: string }[] | undefined,
  plateW: number,
  plateH: number
): ScorePrimitive[] {
  const out: ScorePrimitive[] = [];
  const colorAuto = "rgba(255,255,255,0.85)";
  const { auto, strokes } = recipe.geometry;

  if (auto.mobilityAxes) {
    for (const axis of DEFAULT_AUTO_AXIS_TARGETS) {
      const c = resolveJointNorm(keypoints, axis.target, plateW, plateH);
      if (!c) continue;
      const half =
        axis.orient === "v"
          ? DEFAULT_AXIS_LENGTH_FRAC / 2
          : DEFAULT_AXIS_LENGTH_FRAC / 2;
      const a: NormPoint =
        axis.orient === "v"
          ? { x: c.x, y: Math.max(0, c.y - half) }
          : { x: Math.max(0, c.x - half), y: c.y };
      const b: NormPoint =
        axis.orient === "v"
          ? { x: c.x, y: Math.min(1, c.y + half) }
          : { x: Math.min(1, c.x + half), y: c.y };
      pushSegment(out, `auto-axis-${axis.target}-${axis.orient}`, a, b, colorAuto);
    }
  }

  if (auto.mobilityArcs) {
    for (const joint of DEFAULT_AUTO_ARC_JOINTS) {
      const triple = MOBILITY_ARC_JOINTS[joint];
      if (!triple) continue;
      const [na, nb, nc] = triple;
      const a = resolveJointNorm(keypoints, na, plateW, plateH);
      const b = resolveJointNorm(keypoints, nb, plateW, plateH);
      const c = resolveJointNorm(keypoints, nc, plateW, plateH);
      if (!a || !b || !c) continue;
      const points = sampleArc(a, b, c, DEFAULT_ARC_RADIUS_FRAC);
      out.push({
        id: `auto-arc-${joint}`,
        kind: "polyline",
        points,
        color: colorAuto,
      });
    }
  }

  for (const stroke of strokes) {
    const color = stroke.style?.color ?? "rgba(120,220,176,0.95)";
    if (stroke.type === "segment") {
      const a = resolveJointNorm(keypoints, stroke.joints[0], plateW, plateH);
      const b = resolveJointNorm(keypoints, stroke.joints[1], plateW, plateH);
      if (!a || !b) continue;
      pushSegment(out, stroke.id, a, b, color);
    } else if (stroke.type === "triangle") {
      const [j0, j1, j2] = stroke.joints;
      const p0 = resolveJointNorm(keypoints, j0, plateW, plateH);
      const p1 = resolveJointNorm(keypoints, j1, plateW, plateH);
      const p2 = resolveJointNorm(keypoints, j2, plateW, plateH);
      if (!p0 || !p1 || !p2) continue;
      pushSegment(out, `${stroke.id}-e0`, p0, p1, color);
      pushSegment(out, `${stroke.id}-e1`, p1, p2, color);
      pushSegment(out, `${stroke.id}-e2`, p2, p0, color);
    } else if (stroke.type === "axis") {
      const cPx = resolveJointPx(keypoints, stroke.joint);
      if (!cPx) continue;
      const c = toNorm(cPx, plateW, plateH);
      const lenPx = stroke.lengthPx ?? Math.min(plateW, plateH) * 0.28;
      const half =
        stroke.orient === "v"
          ? lenPx / (2 * Math.max(1, plateH))
          : lenPx / (2 * Math.max(1, plateW));
      const a: NormPoint =
        stroke.orient === "v"
          ? { x: c.x, y: Math.max(0, c.y - half) }
          : { x: Math.max(0, c.x - half), y: c.y };
      const b: NormPoint =
        stroke.orient === "v"
          ? { x: c.x, y: Math.min(1, c.y + half) }
          : { x: Math.min(1, c.x + half), y: c.y };
      pushSegment(out, stroke.id, a, b, color);
    }
  }

  return out;
}

export function newStrokeId(type: string): string {
  return uid(type);
}

export type { JointName };
