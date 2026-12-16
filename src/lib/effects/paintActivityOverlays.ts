/**
 * Shared activity visualConfig overlay painter — same draw path as
 * Remotion PoseOverlayCanvas / Open Move (skeleton line style, selected
 * bones/joints, mobility geometry, joint-angle chips).
 */
import type { VisualOverlayPreset } from "../visualOverlayPreset";
import { poseIndexAtTime } from "../poseIndexAtTime";
import {
  applyBoneLineStyle,
  normalizeBoneLineStyle,
  resetBoneLineStyle,
} from "./skeletonOverlay";
import {
  extractJointAngles,
  renderJointAngleChart,
  renderJointAngles,
  renderMobilityGeometry,
  type StatsConfig,
} from "./stats";

export type OverlayLayerPass = "all" | "behind" | "front";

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

const CONF_MIN = 0.3;

type PoseKeypointLike = {
  x: number;
  y: number;
  score?: number;
  name?: string;
};

type PoseFrameLike = {
  keypoints?: PoseKeypointLike[];
};

function getEffect(
  visualConfig: VisualOverlayPreset | null | undefined,
  id: string
): { enabled: boolean; config: Record<string, unknown> } | null {
  const e = visualConfig?.effects?.find((x) => x.id === id);
  if (!e) return null;
  return { enabled: e.enabled, config: e.config ?? {} };
}

function inferSourceSize(
  playbackPixelSize: { width: number; height: number } | null | undefined,
  kps: PoseKeypointLike[],
  fallbackW: number,
  fallbackH: number
): { sw: number; sh: number } {
  if (
    playbackPixelSize &&
    playbackPixelSize.width > 1 &&
    playbackPixelSize.height > 1
  ) {
    return { sw: playbackPixelSize.width, sh: playbackPixelSize.height };
  }
  let maxX = 0;
  let maxY = 0;
  for (const kp of kps) {
    if (!kp) continue;
    if (kp.x > maxX) maxX = kp.x;
    if (kp.y > maxY) maxY = kp.y;
  }
  return {
    sw: maxX > 1 ? Math.ceil(maxX) : fallbackW,
    sh: maxY > 1 ? Math.ceil(maxY) : fallbackH,
  };
}

export type PaintActivityOverlaysArgs = {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  poses: PoseFrameLike[];
  tSec: number;
  visualConfig?: VisualOverlayPreset | null;
  poseTimestamps?: number[] | null;
  frameIntervalSec?: number | null;
  durationSec?: number | null;
  playbackPixelSize?: { width: number; height: number } | null;
  opacity?: number;
  /** Plate for frosted joint-angle chips when config requests glass. */
  chipGlassSource?: CanvasImageSource | null;
  /**
   * Filter by effect.config.depth ("behind"|"front"). Default "all".
   * Prefer `layerIds` when the host already resolved depth.
   */
  layerPass?: OverlayLayerPass;
  /** Explicit allow-list of effect ids for this paint pass. */
  layerIds?: string[] | null;
};

function defaultDepthForId(id: string): "behind" | "front" {
  if (id === "mobility-geometry" || id === "joint-angle-trace") return "behind";
  return "front";
}

function allowEffect(
  id: string,
  config: Record<string, unknown> | undefined,
  layerPass: OverlayLayerPass,
  layerIds: string[] | null | undefined
): boolean {
  if (layerIds != null) return layerIds.includes(id);
  if (layerPass === "all") return true;
  const d = config?.depth;
  const depth =
    d === "behind" || d === "front" ? d : defaultDepthForId(id);
  return depth === layerPass;
}

/** Returns true if anything was drawn. */
export function paintActivityOverlays(
  args: PaintActivityOverlaysArgs
): boolean {
  const {
    ctx,
    width,
    height,
    poses,
    tSec,
    visualConfig,
    poseTimestamps,
    frameIntervalSec,
    durationSec,
    playbackPixelSize,
    opacity = 1,
    chipGlassSource = null,
    layerPass = "all",
    layerIds = null,
  } = args;

  if (opacity < 0.01 || !poses?.length) return false;

  const idx = poseIndexAtTime(tSec, poses.length, {
    timestamps: poseTimestamps,
    frameIntervalSec,
    durationSec,
  });
  if (idx == null) return false;
  const pose = poses[idx];
  const kps = pose?.keypoints;
  if (!kps?.length) return false;

  const { sw, sh } = inferSourceSize(playbackPixelSize, kps, width, height);
  const coverScale = Math.max(width / sw, height / sh);
  const ox = (width - sw * coverScale) / 2;
  const oy = (height - sh * coverScale) / 2;

  ctx.save();
  ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
  ctx.setTransform(coverScale, 0, 0, coverScale, ox, oy);

  const skeleton = getEffect(visualConfig, "skeleton-overlay");
  const jointAnglesFx = getEffect(visualConfig, "joint-angles");
  const mobility = getEffect(visualConfig, "mobility-geometry");
  const traceFx = getEffect(visualConfig, "joint-angle-trace");

  const showSkeleton =
    (skeleton?.enabled === true || !visualConfig?.effects?.length) &&
    allowEffect("skeleton-overlay", skeleton?.config, layerPass, layerIds);
  const showJointsFx =
    jointAnglesFx?.enabled === true &&
    allowEffect("joint-angles", jointAnglesFx?.config, layerPass, layerIds);
  const showMobility =
    mobility?.enabled === true &&
    allowEffect("mobility-geometry", mobility?.config, layerPass, layerIds);
  const showTrace =
    (traceFx?.enabled === true ||
      traceFx?.config?.showJointAngleChart === true) &&
    allowEffect("joint-angle-trace", traceFx?.config, layerPass, layerIds);

  let drew = false;

  if (showSkeleton) {
    const cfg = skeleton?.config ?? {};
    const showBones = cfg.showBones !== false;
    const showJoints = cfg.showJoints !== false;
    const boneColor = (cfg.boneColor as string) || "#00ff00";
    const jointColor = (cfg.jointColor as string) || "#00ff00";
    const boneWeight =
      typeof cfg.boneWeight === "number" ? cfg.boneWeight : 2;
    const jointSize = typeof cfg.jointSize === "number" ? cfg.jointSize : 4;
    const boneLineStyle = normalizeBoneLineStyle(cfg.boneLineStyle);
    const selectedBones = Array.isArray(cfg.selectedBones)
      ? (cfg.selectedBones as string[])
      : null;
    const selectedJoints = Array.isArray(cfg.selectedJoints)
      ? (cfg.selectedJoints as number[])
      : null;

    if (showBones) {
      ctx.strokeStyle = boneColor;
      ctx.lineWidth = boneWeight;
      for (const [start, end] of ALL_CONNECTIONS) {
        const key = `${start}-${end}`;
        if (selectedBones && !selectedBones.includes(key)) continue;
        const startPoint = kps[start];
        const endPoint = kps[end];
        if (
          !startPoint ||
          !endPoint ||
          !((startPoint.score ?? 0) > CONF_MIN) ||
          !((endPoint.score ?? 0) > CONF_MIN)
        ) {
          continue;
        }
        applyBoneLineStyle(ctx, boneLineStyle);
        ctx.beginPath();
        ctx.moveTo(startPoint.x, startPoint.y);
        ctx.lineTo(endPoint.x, endPoint.y);
        ctx.stroke();
        resetBoneLineStyle(ctx);
        drew = true;
      }
    }

    if (showJoints) {
      ctx.fillStyle = jointColor;
      for (let i = 0; i < kps.length; i++) {
        if (selectedJoints && !selectedJoints.includes(i)) continue;
        const kp = kps[i];
        if (!kp || !((kp.score ?? 0) > CONF_MIN)) continue;
        ctx.beginPath();
        ctx.arc(kp.x, kp.y, jointSize, 0, Math.PI * 2);
        ctx.fill();
        drew = true;
      }
    }
  }

  if (showMobility && mobility) {
    const cfg = {
      ...mobility.config,
      showMobilityGeometry: true,
    } as Partial<StatsConfig>;
    renderMobilityGeometry(ctx, poses as any[], cfg, idx);
    drew = true;
  }

  if (showJointsFx && jointAnglesFx) {
    const cfg = {
      ...jointAnglesFx.config,
      showJointAngles: true,
    } as Partial<StatsConfig>;
    const jointAngles = extractJointAngles(poses as any[], idx);
    renderJointAngles(ctx, jointAngles, cfg, chipGlassSource);
    drew = true;
  }

  ctx.restore();

  // Joint-angle-trace uses composition/safe-zone space — paint after cover transform.
  if (showTrace) {
    const cfg = (traceFx?.config ?? {}) as Partial<StatsConfig> &
      Record<string, unknown>;
    const forceFinished = cfg.jointAngleChartForceFinished === true;
    const chartIdx = forceFinished ? Math.max(0, poses.length - 1) : idx;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = Math.min(1, Math.max(0, opacity));
    renderJointAngleChart(
      ctx,
      poses as any[],
      {
        safeZoneEnabled: true,
        jointAngleChartJointA: "left_knee",
        jointAngleChartJointB: "right_knee",
        jointAngleChartColorA: "#5CE1FF",
        jointAngleChartColorB: "#FFB020",
        jointAngleChartSecondSeries: true,
        jointAngleChartLineThickness: 3,
        ...cfg,
        showJointAngleChart: true,
      },
      chartIdx
    );
    ctx.restore();
    drew = true;
  }

  return drew;
}

/** Paint overlays onto a fresh transparent canvas (frost / partner labs). */
export function renderActivityOverlaysCanvas(
  args: Omit<PaintActivityOverlaysArgs, "ctx"> & {
    width: number;
    height: number;
  }
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = args.width;
  c.height = args.height;
  const ctx = c.getContext("2d")!;
  paintActivityOverlays({ ...args, ctx });
  return c;
}
