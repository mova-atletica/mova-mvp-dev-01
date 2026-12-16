import type { PoseFrame, PoseKeypoint } from "../types";
import {
  applyBoneLineStyle,
  normalizeBoneLineStyle,
  resetBoneLineStyle,
} from "../../../src/lib/effects/skeletonOverlay";
import { paintActivityOverlays } from "../../../src/lib/effects/paintActivityOverlays";
import { poseIndexAtTime } from "../../../src/lib/poseIndexAtTime";
import type { VisualOverlayPreset } from "../../../src/lib/visualOverlayPreset";
import {
  DUAL_STACK_RIGHT_BONES,
  DUAL_STACK_RIGHT_JOINTS,
  defaultDualStackMobilityArcs,
  defaultDualStackMobilityAxes,
  type DualStackGeometryStyle,
  type DualStackSlideConfig,
  type DualStackSkeletonStyle,
} from "./types";

const CONF_MIN = 0.25;

/** COCO-17 name → index (same map as stats / skeleton-overlay). */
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

const INDEX_TO_NAME = Object.fromEntries(
  Object.entries(KEYPOINT_NAME_TO_INDEX).map(([n, i]) => [i, n])
) as Record<number, string>;

function kpByName(
  keypoints: PoseKeypoint[] | undefined,
  name: string
): PoseKeypoint | null {
  if (!keypoints?.length) return null;
  const hit = keypoints.find((k) => k.name === name);
  if (!hit || (hit.score ?? 0) < CONF_MIN) return null;
  return hit;
}

function coverTransform(
  bandW: number,
  bandH: number,
  plateW: number,
  plateH: number
): { scale: number; ox: number; oy: number } {
  const scale = Math.max(bandW / plateW, bandH / plateH);
  return {
    scale,
    ox: (bandW - plateW * scale) / 2,
    oy: (bandH - plateH * scale) / 2,
  };
}

type BandXform = {
  scale: number;
  ox: number;
  oy: number;
  coverScale: number;
  offsetX: number;
  offsetY: number;
  bandW: number;
  bandH: number;
};

/** Map plate keypoints → band space, matching CSS cover + scale + pan. */
function toBand(p: PoseKeypoint, t: BandXform): { x: number; y: number } {
  const baseX = t.ox + p.x * t.scale;
  const baseY = t.oy + p.y * t.scale;
  const cx = t.bandW / 2;
  const cy = t.bandH / 2;
  const s = t.coverScale > 0 ? t.coverScale : 1;
  return {
    x: cx + (baseX - cx) * s + t.offsetX * t.bandW,
    y: cy + (baseY - cy) * s + t.offsetY * t.bandH,
  };
}

function angleDeg(
  a: { x: number; y: number },
  vertex: { x: number; y: number },
  b: { x: number; y: number }
): number {
  const v1x = a.x - vertex.x;
  const v1y = a.y - vertex.y;
  const v2x = b.x - vertex.x;
  const v2y = b.y - vertex.y;
  const dot = v1x * v2x + v1y * v2y;
  const n1 = Math.hypot(v1x, v1y) || 1;
  const n2 = Math.hypot(v2x, v2y) || 1;
  const c = Math.max(-1, Math.min(1, dot / (n1 * n2)));
  return (Math.acos(c) * 180) / Math.PI;
}

/** Trunk/line tilt vs horizontal (0° = flat). */
export function trunkStraightnessDeg(kps: PoseKeypoint[]): number | null {
  const s = kpByName(kps, "right_shoulder");
  const h = kpByName(kps, "right_hip");
  const a = kpByName(kps, "right_ankle");
  if (!s || !h) return null;
  const end = a ?? h;
  const deg = (Math.atan2(end.y - s.y, end.x - s.x) * 180) / Math.PI;
  return Math.abs(deg);
}

export function rightHipDeg(kps: PoseKeypoint[]): number | null {
  const s = kpByName(kps, "right_shoulder");
  const h = kpByName(kps, "right_hip");
  const k = kpByName(kps, "right_knee");
  if (!s || !h || !k) return null;
  return angleDeg(s, h, k);
}

export function poseAt(
  poses: PoseFrame[] | null | undefined,
  localFrame: number,
  durationInFrames: number
): PoseFrame | null {
  if (!poses?.length) return null;
  const tNorm =
    durationInFrames > 1
      ? Math.min(1, Math.max(0, localFrame / (durationInFrames - 1)))
      : 0;
  const poseIdx = Math.min(
    poses.length - 1,
    Math.max(0, Math.round(tNorm * (poses.length - 1)))
  );
  return poses[poseIdx] ?? null;
}

/** Dense COCO-17 array so index-based skeleton-overlay bones resolve. */
function toCoco17Frame(frame: PoseFrame): PoseFrame {
  const named = frame.keypoints ?? [];
  const byName = new Map(named.map((k) => [k.name, k]));
  const keypoints: PoseKeypoint[] = [];
  for (let i = 0; i < 17; i++) {
    const name = INDEX_TO_NAME[i] ?? `kp_${i}`;
    const hit = byName.get(name);
    keypoints[i] = hit
      ? { name, x: hit.x, y: hit.y, score: hit.score ?? 0.9 }
      : { name, x: 0, y: 0, score: 0 };
  }
  return { ...frame, keypoints };
}

function buildVisualConfig(args: {
  color: string;
  skeleton: DualStackSkeletonStyle;
  geometry: DualStackGeometryStyle;
  jointAngleTrace: DualStackSlideConfig["jointAngleTrace"];
}): VisualOverlayPreset {
  const { color, skeleton, geometry, jointAngleTrace } = args;
  // Person colors (Camila/Trey) drive skeleton unless explicitly overridden.
  const boneColor = skeleton.boneColor || color;
  const jointColor = skeleton.jointColor || color;
  const mobilityColor =
    geometry.mobilityColor || geometry.axisColor || "#ffffff";
  const effects: VisualOverlayPreset["effects"] = [];

  if (skeleton.enabled) {
    effects.push({
      id: "skeleton-overlay",
      enabled: true,
      order: 0,
      config: {
        depth: skeleton.depth ?? "front",
        showBones: skeleton.showBones !== false,
        showJoints: skeleton.showJoints !== false,
        boneColor,
        jointColor,
        boneWeight: skeleton.boneWeight,
        jointSize: skeleton.jointSize,
        boneLineStyle: skeleton.boneLineStyle ?? "solid",
        selectedBones: skeleton.selectedBones ?? [...DUAL_STACK_RIGHT_BONES],
        selectedJoints: skeleton.selectedJoints ?? [...DUAL_STACK_RIGHT_JOINTS],
      },
    });
  }

  if (geometry.enabled && geometry.mobility) {
    const mw =
      geometry.mobilityLineWidth ?? geometry.lineWidth ?? 1.5;
    const ms =
      geometry.mobilityLineStyle || geometry.lineStyle || "solid";
    const cap = geometry.mobilityCapStyle ?? "dot";
    const opacity = geometry.mobilityOpacity ?? 0.9;
    const length = geometry.mobilityLineLength ?? 260;
    const axes =
      geometry.mobilityAxes != null
        ? geometry.mobilityAxes
        : defaultDualStackMobilityAxes(
            mobilityColor,
            mw,
            length,
            ms,
            cap,
            opacity
          );
    const arcs =
      geometry.mobilityArcs != null
        ? geometry.mobilityArcs
        : defaultDualStackMobilityArcs(mobilityColor, mw, ms, opacity);
    effects.push({
      id: "mobility-geometry",
      enabled: true,
      order: 1,
      config: {
        depth: geometry.mobilityDepth ?? "behind",
        showMobilityGeometry: true,
        mobilityGeometryColor: mobilityColor,
        mobilityGeometryLineWidth: mw,
        mobilityGeometryLineLength: length,
        mobilityGeometryLineStyle: ms,
        mobilityGeometryCapStyle: cap,
        mobilityGeometryOpacity: opacity,
        // Prefer explicit per-slide items (app-style add/remove).
        mobilityGeometryAxes: axes,
        mobilityGeometryArcs: arcs,
        mobilityGeometryVerticalTargets: undefined,
        mobilityGeometryHorizontalTargets: undefined,
        mobilityGeometryAngleJoints: undefined,
      },
    });
  }

  if (jointAngleTrace?.enabled) {
    effects.push({
      id: "joint-angle-trace",
      enabled: true,
      order: 2,
      config: {
        depth: jointAngleTrace.depth ?? "front",
        showJointAngleChart: true,
        jointAngleChartJointA: jointAngleTrace.jointA || "right_hip",
        jointAngleChartJointB: jointAngleTrace.jointB || "right_knee",
        jointAngleChartSecondSeries: jointAngleTrace.secondSeries !== false,
        jointAngleChartColorA: jointAngleTrace.colorA || color,
        jointAngleChartColorB: jointAngleTrace.colorB || "#ffffff",
        jointAngleChartLineStyleA: jointAngleTrace.lineStyleA || "solid",
        jointAngleChartLineStyleB: jointAngleTrace.lineStyleB || "solid",
        jointAngleChartLineThickness: jointAngleTrace.lineThickness ?? 3,
        jointAngleChartHeight: jointAngleTrace.height ?? 0.25,
        jointAngleChartVerticalOffset: jointAngleTrace.verticalOffset ?? 0.5,
      },
    });
  }

  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    effects,
  };
}

export type DrawBandOverlayOpts = {
  ctx: CanvasRenderingContext2D;
  bandW: number;
  bandH: number;
  poses: PoseFrame[] | null | undefined;
  localFrame: number;
  durationInFrames: number;
  /** Absolute seconds on the continuous source timeline. */
  absoluteSourceSec?: number | null;
  poseTimestamps?: number[] | null;
  frameIntervalSec?: number | null;
  playbackPixelSize?: { width: number; height: number } | null;
  color: string;
  skeleton: DualStackSkeletonStyle;
  geometry: DualStackGeometryStyle;
  coverScale?: number;
  coverOffsetX?: number;
  coverOffsetY?: number;
  jointAngleTrace: DualStackSlideConfig["jointAngleTrace"];
  /** Which depth pass is painting (filters effects by their own depth). */
  layerPass: "front" | "behind";
};

export function drawBandOverlays(opts: DrawBandOverlayOpts): void {
  const {
    ctx,
    bandW,
    bandH,
    poses,
    localFrame,
    durationInFrames,
    absoluteSourceSec,
    poseTimestamps,
    frameIntervalSec,
    playbackPixelSize,
    color,
    skeleton,
    geometry,
    coverScale = 1,
    coverOffsetX = 0,
    coverOffsetY = 0,
    jointAngleTrace,
    layerPass,
  } = opts;

  if (!poses?.length) return;

  const durationSec = durationInFrames / 30;
  const tSec =
    absoluteSourceSec != null && Number.isFinite(absoluteSourceSec)
      ? absoluteSourceSec
      : durationInFrames > 1
        ? (localFrame / (durationInFrames - 1)) * durationSec
        : 0;

  const idx =
    absoluteSourceSec != null
      ? poseIndexAtTime(tSec, poses.length, {
          timestamps: poseTimestamps,
          frameIntervalSec: frameIntervalSec ?? 0.1,
        })
      : null;
  const pose =
    idx != null
      ? poses[idx] ?? null
      : poseAt(poses, localFrame, durationInFrames);
  const kps = pose?.keypoints;
  if (!kps?.length) return;

  const plateW = playbackPixelSize?.width ?? 1920;
  const plateH = playbackPixelSize?.height ?? 1080;
  const base = coverTransform(bandW, bandH, plateW, plateH);
  const t: BandXform = {
    ...base,
    coverScale,
    offsetX: coverOffsetX,
    offsetY: coverOffsetY,
    bandW,
    bandH,
  };

  // App path: skeleton-overlay + mobility-geometry + joint-angle-trace on full band.
  const cocoPoses = poses.map(toCoco17Frame);
  paintActivityOverlays({
    ctx,
    width: bandW,
    height: bandH,
    poses: cocoPoses,
    tSec,
    durationSec,
    poseTimestamps: poseTimestamps ?? undefined,
    frameIntervalSec: frameIntervalSec ?? undefined,
    playbackPixelSize: { width: plateW, height: plateH },
    visualConfig: buildVisualConfig({
      color,
      skeleton,
      geometry,
      jointAngleTrace,
    }),
    layerPass,
  });

  // DualStack form guide — own color/style/depth (not skeleton person color).
  const formDepth = geometry.formDepth ?? "front";
  if (
    geometry.enabled &&
    geometry.straightness &&
    formDepth === layerPass
  ) {
    const from = kpByName(kps, geometry.from);
    const toName =
      geometry.to === "right_heel" ? "right_ankle" : geometry.to;
    const to = kpByName(kps, toName);
    if (from && to) {
      const A = toBand(from, t);
      const B = toBand(to, t);
      const formColor = geometry.formColor || "#ffffff";
      const formWidth =
        geometry.formLineWidth ?? geometry.lineWidth ?? 2;
      const formStyle =
        geometry.formLineStyle || geometry.lineStyle || "dashed";
      ctx.save();
      ctx.strokeStyle = formColor;
      ctx.globalAlpha = 0.9;
      ctx.lineWidth = Math.max(1, formWidth);
      applyBoneLineStyle(ctx, normalizeBoneLineStyle(formStyle));
      if (geometry.fullWidth) {
        const dx = B.x - A.x;
        const dy = B.y - A.y;
        const len = Math.hypot(dx, dy) || 1;
        const ux = dx / len;
        const uy = dy / len;
        const extend = Math.max(bandW, bandH) * 1.2;
        ctx.beginPath();
        ctx.moveTo(A.x - ux * extend, A.y - uy * extend);
        ctx.lineTo(B.x + ux * extend, B.y + uy * extend);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.lineTo(B.x, B.y);
        ctx.stroke();
      }
      resetBoneLineStyle(ctx);
      ctx.restore();
    }
  }
}
