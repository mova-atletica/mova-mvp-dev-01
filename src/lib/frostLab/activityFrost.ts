import type { OpenMoveActivityHydration } from "../loadActivityHydration";
import type { VisualOverlayPreset } from "../visualOverlayPreset";
import type { PoseKeypoint } from "./poseMusic";
import { FROST_H, FROST_W } from "./types";
import { defaultFrostKnobs, defaultOverlayLayer, mergeKnobs } from "./defaults";
import { kyleeFrostKnobsPatch } from "./kyleeFrostLook";
import type { FrostKnobs, FrostOverlayLayer } from "./types";

/** Defaults tuned for activity video (temporal ghost frames, no rembg). */
/** Kylee first-look defaults: body grade peek, color frost, skeleton overlays off. */
export function kyleeActivityFrostKnobs(): FrostKnobs {
  return mergeKnobs(activityFrostKnobs(), kyleeFrostKnobsPatch());
}

export function activityFrostKnobs(): FrostKnobs {
  const base = defaultFrostKnobs();
  return {
    ...base,
    behind: { source: "ghost", invert: false, color: true },
    peek: {
      ...base.peek,
      source: "clean",
      grade: "none",
      // Strength ready so picking a grade in the UI actually shows
      gradeStrength: 0.45,
      // Body usually exits the bottom of an upper-body peek; add L/R if arms cross
      bleed: ["bottom"],
      bleedPx: 220,
    },
    // Shorter lags so trails appear sooner while the ring buffer fills
    ghost: {
      ...base.ghost,
      lags: [-12, -8, -4, 0],
      spreadPx: 4,
      tintStrength: 0,
      streak: true,
    },
    overlays: {
      behindGlass: defaultOverlayLayer(),
      peek: defaultOverlayLayer(),
      overGlass: defaultOverlayLayer({
        enabled: true,
        skeleton: true,
        mobility: true,
      }),
    },
  };
}

/** Shared skeleton style from activity visualConfig (app display-px weights). */
function skeletonStyleFromVisualConfig(
  vc: VisualOverlayPreset | null | undefined
): Partial<FrostOverlayLayer> {
  const effects = vc?.effects ?? [];
  const sk = effects.find((e) => e.id === "skeleton-overlay" && e.enabled);
  const mob = effects.find((e) => e.id === "mobility-geometry" && e.enabled);
  const cfg = (sk?.config ?? {}) as Record<string, unknown>;
  return {
    skeleton: sk ? true : !vc,
    mobility: Boolean(mob),
    showBones: cfg.showBones !== false,
    showJoints: cfg.showJoints !== false,
    boneColor: typeof cfg.boneColor === "string" ? cfg.boneColor : "#00ff00",
    jointColor: typeof cfg.jointColor === "string" ? cfg.jointColor : "#00ff00",
    boneWeight: typeof cfg.boneWeight === "number" ? cfg.boneWeight : 2,
    jointSize: typeof cfg.jointSize === "number" ? cfg.jointSize : 4,
    boneLineStyle:
      cfg.boneLineStyle === "dashed" || cfg.boneLineStyle === "dotted"
        ? cfg.boneLineStyle
        : "solid",
    selectedBones: Array.isArray(cfg.selectedBones)
      ? (cfg.selectedBones as string[])
      : null,
    selectedJoints: Array.isArray(cfg.selectedJoints)
      ? (cfg.selectedJoints as number[])
      : null,
    opacity: 0.95,
  };
}

/**
 * Map activity visualConfig → frost overlay drawer.
 * Style (colors/weights) is shared across layers; only over-glass starts on
 * (matches app “on top of video”). Peek / behind-glass keep the same style
 * so enabling them matches the activity config instead of thin defaults.
 */
export function overlaysFromVisualConfig(
  vc: VisualOverlayPreset | null | undefined
): FrostKnobs["overlays"] {
  const style = skeletonStyleFromVisualConfig(vc);
  const active = Boolean(
    vc?.effects?.some(
      (e) =>
        e.enabled &&
        (e.id === "skeleton-overlay" || e.id === "mobility-geometry")
    )
  );
  const on = active || !vc;
  // Behind glass is frosted afterward — bump weight so it still reads.
  const boneWeight = style.boneWeight ?? 2;
  const jointSize = style.jointSize ?? 4;
  const behindWeight = Math.max(boneWeight, boneWeight * 1.4);
  const behindJoint = Math.max(jointSize, jointSize * 1.25);
  return {
    behindGlass: defaultOverlayLayer({
      ...style,
      enabled: false,
      boneWeight: behindWeight,
      jointSize: behindJoint,
    }),
    peek: defaultOverlayLayer({
      ...style,
      enabled: false,
    }),
    overGlass: defaultOverlayLayer({
      ...style,
      enabled: on,
      skeleton: style.skeleton,
      mobility: style.mobility,
    }),
  };
}

export function poseIndexAtTime(
  tSec: number,
  hydration: Pick<
    OpenMoveActivityHydration,
    "poses" | "poseTimestamps" | "frameIntervalSec"
  >
): number {
  const n = hydration.poses?.length ?? 0;
  if (n <= 0) return 0;
  const stamps = hydration.poseTimestamps;
  if (stamps && stamps.length === n) {
    let best = 0;
    let bestDist = Infinity;
    for (let i = 0; i < stamps.length; i++) {
      const d = Math.abs(stamps[i]! - tSec);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best;
  }
  const interval = hydration.frameIntervalSec ?? 0.1;
  return Math.max(0, Math.min(n - 1, Math.round(tSec / Math.max(0.001, interval))));
}

export function scaleKeypointsToFrost(
  keypoints: PoseKeypoint[] | undefined | null,
  playbackPixelSize?: { width: number; height: number } | null
): PoseKeypoint[] {
  if (!keypoints?.length) return [];
  const pw = playbackPixelSize?.width ?? FROST_W;
  const ph = playbackPixelSize?.height ?? FROST_H;
  const sx = FROST_W / Math.max(1, pw);
  const sy = FROST_H / Math.max(1, ph);
  if (Math.abs(sx - 1) < 1e-6 && Math.abs(sy - 1) < 1e-6) {
    return keypoints;
  }
  return keypoints.map((k) => ({
    ...k,
    x: k.x * sx,
    y: k.y * sy,
  }));
}

export function keypointsAtVideoTime(
  hydration: OpenMoveActivityHydration,
  tSec: number
): PoseKeypoint[] {
  const idx = poseIndexAtTime(tSec, hydration);
  const frame = hydration.poses?.[idx];
  let list: PoseKeypoint[] = [];
  if (frame && typeof frame === "object") {
    if (Array.isArray((frame as { keypoints?: unknown }).keypoints)) {
      list = (frame as { keypoints: PoseKeypoint[] }).keypoints;
    } else if (Array.isArray(frame)) {
      list = frame as PoseKeypoint[];
    }
  }
  return scaleKeypointsToFrost(list, hydration.playbackPixelSize);
}

/** Draw <video> cover-fit into an offscreen frost-sized canvas. */
export function captureVideoFrame(
  video: HTMLVideoElement,
  target?: HTMLCanvasElement
): HTMLCanvasElement {
  const c = target ?? document.createElement("canvas");
  c.width = FROST_W;
  c.height = FROST_H;
  const ctx = c.getContext("2d")!;
  const vw = video.videoWidth || FROST_W;
  const vh = video.videoHeight || FROST_H;
  const scale = Math.max(FROST_W / vw, FROST_H / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (FROST_W - dw) / 2;
  const dy = (FROST_H - dh) / 2;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, FROST_W, FROST_H);
  ctx.drawImage(video, dx, dy, dw, dh);
  return c;
}

export function cloneFrostFrame(src: HTMLCanvasElement): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  c.getContext("2d")!.drawImage(src, 0, 0);
  return c;
}

/** Ring buffer of past plates for temporal ghost (no rembg). */
export function pushGhostHistory(
  history: HTMLCanvasElement[],
  frame: HTMLCanvasElement,
  maxLen: number
): HTMLCanvasElement[] {
  history.push(cloneFrostFrame(frame));
  while (history.length > maxLen) history.shift();
  return history;
}

/**
 * Map knobs.ghost.lags (e.g. -12, -6, 0) → frames from history.
 * lag 0 = newest; lag -N = N samples earlier.
 */
export function ghostFramesFromHistory(
  history: HTMLCanvasElement[],
  lags: number[]
): Map<number, CanvasImageSource> {
  const m = new Map<number, CanvasImageSource>();
  if (!history.length) return m;
  const last = history.length - 1;
  for (const lag of lags) {
    const back = Math.abs(Math.trunc(lag));
    const idx = last - back;
    if (idx >= 0 && idx < history.length) {
      m.set(lag, history[idx]!);
    }
  }
  if (!m.has(0)) m.set(0, history[last]!);
  return m;
}
