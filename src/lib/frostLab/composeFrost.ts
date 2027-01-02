import { renderActivityOverlaysCanvas } from "../effects/paintActivityOverlays";
import type { VisualOverlayPreset } from "../visualOverlayPreset";
import { drawMovaOverlay } from "./drawMovaOverlay";
import type { PoseKeypoint } from "./poseMusic";
import type {
  FrostGrade,
  FrostKnobs,
  FrostOverlayLayer,
  PeekBleedEdge,
} from "./types";
import {
  buildKyleeBehindPlate,
  buildKyleePeekPlate,
  frostBackgroundFamily,
  isKyleePeekPlate,
  kyleeFrostSurfaceForBehind,
} from "./kyleeFrostLook";
import {
  FROST_H,
  FROST_W,
  frostTextCanvasFont,
  normalizePeekBleed,
  peekBleedActive,
  peekIsOn,
} from "./types";

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function peekRect(w: number, h: number, peek: FrostKnobs["peek"]) {
  const x0 = Math.floor(w * peek.xFrac);
  const y0 = Math.floor(h * peek.yFrac);
  const x1 = x0 + Math.floor(w * peek.wFrac);
  const y1 = y0 + Math.floor(h * peek.hFrac);
  return {
    x0: clamp(x0, 0, w),
    y0: clamp(y0, 0, h),
    x1: clamp(x1, 0, w),
    y1: clamp(y1, 0, h),
  };
}

function applyGrade(
  ctx: CanvasRenderingContext2D,
  grade: FrostGrade,
  strength: number,
  w: number,
  h: number
) {
  if (!grade || grade === "none" || strength <= 0) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];
    if (grade === "invert") {
      // Rule: invert is always B/W — luminance → grey → invert (never RGB flip)
      const y = 0.299 * r + 0.587 * g + 0.114 * b;
      const inv = 255 - y;
      const out = (1 - strength) * y + strength * inv;
      r = out;
      g = out;
      b = out;
    } else {
      const x = ((i / 4) % w) / w;
      let tr = r;
      let tg = g;
      let tb = b;
      if (grade === "warm") {
        tr = 255;
        tg = 160;
        tb = 80;
      } else if (grade === "cool") {
        tr = 80;
        tg = 190;
        tb = 230;
      } else if (grade === "cyan_orange") {
        tr = 80 + (255 - 80) * x;
        tg = 200 + (140 - 200) * x;
        tb = 230 + (60 - 230) * x;
      }
      r = (1 - strength) * r + strength * (0.5 * r + 0.5 * tr);
      g = (1 - strength) * g + strength * (0.5 * g + 0.5 * tg);
      b = (1 - strength) * b + strength * (0.5 * b + 0.5 * tb);
    }
    d[i] = clamp(r, 0, 255);
    d[i + 1] = clamp(g, 0, 255);
    d[i + 2] = clamp(b, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
}

function addGrain(ctx: CanvasRenderingContext2D, amount: number, w: number, h: number) {
  if (amount <= 0) return;
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 2 * amount;
    d[i] = clamp(d[i] + n, 0, 255);
    d[i + 1] = clamp(d[i + 1] + n, 0, 255);
    d[i + 2] = clamp(d[i + 2] + n, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
}

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: CanvasImageSource,
  w: number,
  h: number
) {
  ctx.drawImage(img, 0, 0, w, h);
}

/**
 * Edge-clamped frost blur. A plain canvas blur samples empty pixels outside
 * the plate, so the glass looks like it tapers/fades at the frame edges.
 */
function frostFrom(
  src: HTMLCanvasElement | HTMLImageElement,
  knobs: FrostKnobs["surface"],
  w: number,
  h: number
): HTMLCanvasElement {
  const blurPx = Math.max(0, knobs.blur);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;

  if (blurPx > 0) {
    const pad = Math.ceil(blurPx * 2);
    const pw = w + pad * 2;
    const ph = h + pad * 2;
    const padded = document.createElement("canvas");
    padded.width = pw;
    padded.height = ph;
    const pctx = padded.getContext("2d")!;
    // Center plate
    pctx.drawImage(src, 0, 0, w, h, pad, pad, w, h);
    // Stretch edge pixels outward (clamp) so blur has real color at borders
    pctx.drawImage(src, 0, 0, 1, h, 0, pad, pad, h);
    pctx.drawImage(src, w - 1, 0, 1, h, pad + w, pad, pad, h);
    pctx.drawImage(src, 0, 0, w, 1, pad, 0, w, pad);
    pctx.drawImage(src, 0, h - 1, w, 1, pad, pad + h, w, pad);
    pctx.drawImage(src, 0, 0, 1, 1, 0, 0, pad, pad);
    pctx.drawImage(src, w - 1, 0, 1, 1, pad + w, 0, pad, pad);
    pctx.drawImage(src, 0, h - 1, 1, 1, 0, pad + h, pad, pad);
    pctx.drawImage(src, w - 1, h - 1, 1, 1, pad + w, pad + h, pad, pad);

    const blurred = document.createElement("canvas");
    blurred.width = pw;
    blurred.height = ph;
    const bctx = blurred.getContext("2d")!;
    bctx.filter = `blur(${blurPx}px)`;
    bctx.drawImage(padded, 0, 0);
    bctx.filter = "none";
    ctx.drawImage(blurred, pad, pad, w, h, 0, 0, w, h);
  } else {
    drawImageCover(ctx, src, w, h);
  }

  if (knobs.mono || knobs.desat > 0) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    const desat = knobs.mono ? 1 : knobs.desat;
    for (let i = 0; i < d.length; i += 4) {
      const y = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      d[i] = d[i] * (1 - desat) + y * desat;
      d[i + 1] = d[i + 1] * (1 - desat) + y * desat;
      d[i + 2] = d[i + 2] * (1 - desat) + y * desat;
    }
    ctx.putImageData(img, 0, 0);
  }
  addGrain(ctx, knobs.grain, w, h);
  return c;
}

function tintMatte(
  matte: CanvasImageSource,
  rgb: [number, number, number],
  strength: number,
  opacity: number,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(matte, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = d[i + 3]! / 255;
    if (a < 0.05) continue;
    d[i] = clamp((1 - strength) * d[i]! + strength * rgb[0], 0, 255);
    d[i + 1] = clamp((1 - strength) * d[i + 1]! + strength * rgb[1], 0, 255);
    d[i + 2] = clamp((1 - strength) * d[i + 2]! + strength * rgb[2], 0, 255);
    d[i + 3] = clamp(d[i + 3]! * opacity, 0, 255);
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Sharp RGB masked by matte alpha → body that can spill past the frame. */
function maskedSharp(
  sharp: HTMLCanvasElement,
  matte: CanvasImageSource | null,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(sharp, 0, 0);
  if (matte) {
    ctx.globalCompositeOperation = "destination-in";
    ctx.drawImage(matte, 0, 0, w, h);
    ctx.globalCompositeOperation = "source-over";
  }
  return c;
}

/** Tint a full plate frame (no alpha matte) for temporal ghost echoes. */
function tintPlateFrame(
  src: CanvasImageSource,
  rgb: [number, number, number],
  strength: number,
  opacity: number,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.globalAlpha = Math.max(0.05, Math.min(1, opacity));
  ctx.drawImage(src, 0, 0, w, h);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-atop";
  ctx.fillStyle = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${Math.max(0, Math.min(1, strength))})`;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = "source-over";
  return c;
}

function ghostLayerSource(
  assets: FrostAssets,
  lag: number
): CanvasImageSource | null {
  const matte = assets.mattes.get(lag) ?? (lag === 0 ? assets.mattes.get(0) : undefined);
  if (matte) return matte;
  return assets.ghostFrames?.get(lag) ?? (lag === 0 ? assets.ghostFrames?.get(0) : undefined) ?? null;
}

/** Draw lagged cyan/orange ghosts (mattes preferred; else full-frame echoes). */
function paintGhostLayers(
  ctx: CanvasRenderingContext2D,
  assets: FrostAssets,
  ghost: FrostKnobs["ghost"],
  w: number,
  h: number,
  opts: { includeNow: boolean; includeStreak: boolean }
) {
  const lags = ghost.lags.length ? ghost.lags : [0];
  const n = lags.length;
  const useMattes = assets.mattes.size > 0;
  lags.forEach((lag, i) => {
    if (lag === 0) return;
    const src = ghostLayerSource(assets, lag);
    if (!src) return;
    const t = n <= 1 ? 1 : i / (n - 1);
    const dx = Math.round(
      -ghost.spreadPx * (1 - t) + ghost.spreadPx * 0.25 * t
    );
    const op = 0.25 + 0.45 * t;
    const tint = Math.max(0, Math.min(1, ghost.tintStrength ?? 0));
    // tintStrength 0 → natural matte trails (no cyan/orange wash)
    const rgb: [number, number, number] =
      tint <= 0
        ? [0, 0, 0]
        : i < n / 2
          ? [80, 200, 230]
          : [255, 140, 60];
    const tinted = useMattes
      ? tintMatte(src, rgb, tint, op, w, h)
      : // Full-frame echoes (no rembg): keep tint/opacity low so trails read
        // as motion ghost, not a grade wash over the whole peek/behind plate.
        tintPlateFrame(src, rgb, tint * 0.22, op * 0.4, w, h);
    ctx.globalCompositeOperation = useMattes ? "source-over" : "screen";
    ctx.drawImage(tinted, dx, 0);
    ctx.globalCompositeOperation = "source-over";
  });
  const now = ghostLayerSource(assets, 0) ?? assets.clean;
  if (opts.includeStreak && ghost.streak && now) {
    const strip = document.createElement("canvas");
    strip.width = w;
    strip.height = Math.floor(h * 0.22);
    const sctx = strip.getContext("2d")!;
    sctx.filter = "blur(18px)";
    sctx.drawImage(now, 0, -Math.floor(h * 0.78), w, h);
    sctx.filter = "none";
    ctx.globalAlpha = 0.55;
    ctx.drawImage(strip, 0, Math.floor(h * 0.78));
    ctx.globalAlpha = 1;
  }
  if (opts.includeNow && useMattes && now) ctx.drawImage(now, 0, 0, w, h);
}

function hasGhostSource(assets: FrostAssets): boolean {
  return assets.mattes.size > 0 || (assets.ghostFrames?.size ?? 0) > 0;
}

function skeletonPlateForSource(
  assets: FrostAssets,
  source: string
): CanvasImageSource {
  if (source === "skeleton_anatomy") {
    return assets.skeletonAnatomy ?? assets.skeleton ?? assets.clean;
  }
  return assets.skeleton ?? assets.clean;
}

function isSkeletonSource(source: string): boolean {
  return source === "skeleton" || source === "skeleton_anatomy";
}

/** Draw a skeleton plate. X-ray and bone anatomy keep the clean photo underneath. */
function drawSkeletonPlate(
  ctx: CanvasRenderingContext2D,
  assets: FrostAssets,
  knobs: FrostKnobs,
  source: string,
  w: number,
  h: number
) {
  const plate = skeletonPlateForSource(assets, source);
  if (
    source === "skeleton_anatomy" &&
    (knobs.anatomyStyle === "xray" || knobs.anatomyStyle === "bone")
  ) {
    drawImageCover(ctx, assets.clean, w, h);
  }
  drawImageCover(ctx, plate, w, h);
}

/** Clean plate + lagged ghost mattes on top. */
function buildGhostPlate(
  assets: FrostAssets,
  ghost: FrostKnobs["ghost"],
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  drawImageCover(ctx, assets.clean, w, h);
  paintGhostLayers(ctx, assets, ghost, w, h, {
    includeNow: true,
    includeStreak: true,
  });
  return c;
}

/**
 * Transparent spill for peek∪bleed: lagged trails, then the peek plate
 * masked by the person matte. Do not paste raw rembg "now" on top — that
 * wiped the double-exposure trails inside the body.
 */
function buildGhostSpill(
  assets: FrostAssets,
  ghost: FrostKnobs["ghost"],
  w: number,
  h: number,
  peekCanvas: HTMLCanvasElement,
  matte: CanvasImageSource
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  paintGhostLayers(ctx, assets, ghost, w, h, {
    includeNow: false,
    includeStreak: false,
  });
  ctx.drawImage(maskedSharp(peekCanvas, matte, w, h), 0, 0);
  return c;
}

/**
 * Bleed clips outside the peek rect for each selected edge (never overlaps
 * into the peek). `bleedPx` caps spill distance on every path (matte + no-matte).
 * Adjacent open sides also fill the outer corner so diagonal limbs aren't cut.
 */
function addBleedExtensions(
  ctx: CanvasRenderingContext2D,
  edges: PeekBleedEdge[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  bleedPx: number,
  w: number,
  h: number,
  opts?: { fullBody?: boolean; borderW?: number }
) {
  const fullBody = opts?.fullBody === true;
  const px = Math.max(0, Math.floor(bleedPx));
  // Matte path with bleedPx 0: fall back to frame edge (legacy pop-out).
  // Otherwise bleedPx is the hard cap so the slider always does something when > 0.
  const open = new Set(edges);
  const rightAvail = Math.max(0, w - x1);
  const leftAvail = Math.max(0, x0);
  const bottomAvail = Math.max(0, h - y1);
  const topAvail = Math.max(0, y0);
  const rightExt = open.has("right")
    ? px > 0
      ? Math.min(px, rightAvail)
      : fullBody
        ? rightAvail
        : 0
    : 0;
  const leftExt = open.has("left")
    ? px > 0
      ? Math.min(px, leftAvail)
      : fullBody
        ? leftAvail
        : 0
    : 0;
  const bottomExt = open.has("bottom")
    ? px > 0
      ? Math.min(px, bottomAvail)
      : fullBody
        ? bottomAvail
        : 0
    : 0;
  const topExt = open.has("top")
    ? px > 0
      ? Math.min(px, topAvail)
      : fullBody
        ? topAvail
        : 0
    : 0;
  if (rightExt + leftExt + bottomExt + topExt <= 0) return;

  // Edge strips (peek band), expanded into open adjacent sides so corners join.
  if (rightExt > 0 && y1 > y0) {
    const yy = y0 - topExt;
    const hh = y1 - y0 + topExt + bottomExt;
    if (hh > 0) ctx.rect(x1, yy, rightExt, hh);
  }
  if (leftExt > 0 && y1 > y0) {
    const yy = y0 - topExt;
    const hh = y1 - y0 + topExt + bottomExt;
    if (hh > 0) ctx.rect(x0 - leftExt, yy, leftExt, hh);
  }
  if (bottomExt > 0 && x1 > x0) {
    const xx = x0 - leftExt;
    const ww = x1 - x0 + leftExt + rightExt;
    if (ww > 0) ctx.rect(xx, y1, ww, bottomExt);
  }
  if (topExt > 0 && x1 > x0) {
    const xx = x0 - leftExt;
    const ww = x1 - x0 + leftExt + rightExt;
    if (ww > 0) ctx.rect(xx, y0 - topExt, ww, topExt);
  }
}

/** Draw matte-masked spill (body + optional overlays) into the current clip. */
function drawMatteSpill(
  ctx: CanvasRenderingContext2D,
  spillPlate: CanvasImageSource,
  peekOverlay: HTMLCanvasElement | null,
  matte: CanvasImageSource,
  w: number,
  h: number
) {
  ctx.drawImage(spillPlate, 0, 0);
  if (!peekOverlay) return;
  const ov = document.createElement("canvas");
  ov.width = w;
  ov.height = h;
  const octx = ov.getContext("2d")!;
  octx.drawImage(peekOverlay, 0, 0);
  octx.globalCompositeOperation = "destination-in";
  octx.drawImage(matte, 0, 0, w, h);
  ctx.drawImage(ov, 0, 0);
}

/**
 * White peek chrome — box size never depends on bleed.
 * All four edges keep their stroke; bleed only controls spill outside the box.
 */
function strokePeekFrame(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  borderW: number
) {
  ctx.strokeStyle = "#fff";
  ctx.lineCap = "square";
  ctx.lineJoin = "miter";
  ctx.lineWidth = 1;
  for (let i = 0; i < borderW; i++) {
    const l = x0 - i;
    const t = y0 - i;
    const r = x1 + i;
    const b = y1 + i;
    ctx.beginPath();
    ctx.moveTo(l, t);
    ctx.lineTo(r, t);
    ctx.lineTo(r, b);
    ctx.lineTo(l, b);
    ctx.closePath();
    ctx.stroke();
  }
}

export type FrostAssets = {
  /** Current plate (still or video frame). CanvasImageSource for live video. */
  clean: CanvasImageSource;
  /** Optional HF / style plate; falls back to clean when absent. */
  skeleton?: CanvasImageSource | null;
  /** Local BodyParts3D plate fitted to pose; falls back to HF then clean. */
  skeletonAnatomy?: CanvasImageSource | null;
  /** lag index → person matte (RGBA). Preferred for ghost when present. */
  mattes: Map<number, CanvasImageSource>;
  /**
   * lag index → full video/still frame for ghost without mattes
   * (temporal echo of the plate).
   */
  ghostFrames?: Map<number, CanvasImageSource>;
  /**
   * Fallback stick figure when no activity visualConfig (Nico stills lab).
   * Prefer visualConfig + poses for exact exercise parity.
   */
  keypoints?: PoseKeypoint[];
  /** Activity visualConfig — same painter as Remotion PoseOverlayCanvas. */
  visualConfig?: VisualOverlayPreset | null;
  /** Raw activity poses (playback pixel space); required for visualConfig path. */
  poses?: Array<{ keypoints?: PoseKeypoint[] }>;
  tSec?: number;
  poseTimestamps?: number[] | null;
  frameIntervalSec?: number | null;
  durationSec?: number | null;
  playbackPixelSize?: { width: number; height: number } | null;
};

/** Apply frost layer style knobs onto activity visualConfig skeleton/mobility. */
function visualConfigWithLayer(
  base: NonNullable<FrostAssets["visualConfig"]>,
  layer: FrostOverlayLayer
): NonNullable<FrostAssets["visualConfig"]> {
  const effects = (base.effects ?? []).map((e) => {
    if (e.id === "skeleton-overlay") {
      return {
        ...e,
        enabled: layer.enabled && layer.skeleton,
        config: {
          ...e.config,
          showBones: layer.showBones !== false,
          showJoints: layer.showJoints !== false,
          boneColor: layer.boneColor,
          jointColor: layer.jointColor,
          boneWeight: layer.boneWeight,
          jointSize: layer.jointSize,
          boneLineStyle: layer.boneLineStyle ?? "solid",
          selectedBones: layer.selectedBones ?? undefined,
          selectedJoints: layer.selectedJoints ?? undefined,
        },
      };
    }
    if (e.id === "mobility-geometry") {
      return {
        ...e,
        enabled: layer.enabled && layer.mobility,
        config: {
          ...e.config,
          axisColor: layer.axisColor,
        },
      };
    }
    return e;
  });
  const hasSkel = effects.some((e) => e.id === "skeleton-overlay");
  const hasMob = effects.some((e) => e.id === "mobility-geometry");
  const next = [...effects];
  if (!hasSkel && layer.skeleton) {
    next.push({
      id: "skeleton-overlay",
      enabled: layer.enabled,
      order: next.length,
      config: {
        showBones: layer.showBones !== false,
        showJoints: layer.showJoints !== false,
        boneColor: layer.boneColor,
        jointColor: layer.jointColor,
        boneWeight: layer.boneWeight,
        jointSize: layer.jointSize,
        boneLineStyle: layer.boneLineStyle ?? "solid",
        selectedBones: layer.selectedBones ?? undefined,
        selectedJoints: layer.selectedJoints ?? undefined,
      },
    });
  }
  if (!hasMob && layer.mobility) {
    next.push({
      id: "mobility-geometry",
      enabled: layer.enabled,
      order: next.length,
      config: { axisColor: layer.axisColor },
    });
  }
  return { ...base, effects: next };
}

/** Exact activity overlay when visualConfig+poses exist; else frost stick figure. */
function overlayPlateForLayer(
  assets: FrostAssets,
  layer: FrostOverlayLayer,
  w: number,
  h: number,
  chipGlass: CanvasImageSource | null
): HTMLCanvasElement {
  if (assets.visualConfig && assets.poses?.length) {
    return renderActivityOverlaysCanvas({
      width: w,
      height: h,
      poses: assets.poses,
      tSec: assets.tSec ?? 0,
      visualConfig: visualConfigWithLayer(assets.visualConfig, layer),
      poseTimestamps: assets.poseTimestamps,
      frameIntervalSec: assets.frameIntervalSec,
      durationSec: assets.durationSec,
      playbackPixelSize: assets.playbackPixelSize,
      opacity: layer.opacity,
      chipGlassSource: chipGlass,
    });
  }
  return drawMovaOverlay(w, h, assets.keypoints, layer);
}

export function composeFrostFrame(
  target: HTMLCanvasElement,
  assets: FrostAssets,
  knobs: FrostKnobs
) {
  const w = FROST_W;
  const h = FROST_H;
  target.width = w;
  target.height = h;
  const ctx = target.getContext("2d")!;

  // --- behind ---
  const behind = document.createElement("canvas");
  behind.width = w;
  behind.height = h;
  const bctx = behind.getContext("2d")!;

  const matteNow = assets.mattes.get(0) ?? null;
  if (isSkeletonSource(knobs.behind.source)) {
    drawSkeletonPlate(bctx, assets, knobs, knobs.behind.source, w, h);
  } else if (knobs.behind.source === "ghost" && hasGhostSource(assets)) {
    bctx.drawImage(buildGhostPlate(assets, knobs.ghost, w, h), 0, 0);
  } else if (
    knobs.behind.source === "ascii" ||
    knobs.behind.source === "color_bands"
  ) {
    bctx.drawImage(
      buildKyleeBehindPlate(
        assets.clean,
        matteNow,
        knobs.behind.source,
        w,
        h
      ),
      0,
      0
    );
  } else {
    // clean / scene, or ghost with no history yet → plate frame
    drawImageCover(bctx, assets.clean, w, h);
  }

  // Mova overlays under glass → frosted with the behind plate
  const ovBehind = knobs.overlays?.behindGlass;
  if (ovBehind?.enabled) {
    bctx.drawImage(
      overlayPlateForLayer(assets, ovBehind, w, h, assets.clean),
      0,
      0
    );
  }

  if (knobs.behind.invert) {
    // B/W luminance invert only (see applyGrade invert rule)
    applyGrade(bctx, "invert", 1, w, h);
  }

  // Color behind: frost blur/grain only — skip mono/desat so clean stays chromatic
  const behindFamily = frostBackgroundFamily(knobs.behind.source);
  let frostSurface = knobs.behind.color
    ? { ...knobs.surface, mono: false, desat: 0 }
    : knobs.surface;
  if (knobs.behind.color) {
    frostSurface = kyleeFrostSurfaceForBehind(behindFamily, frostSurface);
  }
  const frost = frostFrom(behind, frostSurface, w, h);
  ctx.drawImage(frost, 0, 0);

  // Peek off leaves the frosted glass. Source and geometry stay on the knobs
  // so turning peek back on restores the previous window.
  if (peekIsOn(knobs.peek)) {
    // --- peek source (full frame sharp; ghost trails only — keep current plate natural) ---
    const peekCanvas = document.createElement("canvas");
    peekCanvas.width = w;
    peekCanvas.height = h;
    const pctx = peekCanvas.getContext("2d")!;
    if (isSkeletonSource(knobs.peek.source)) {
      drawSkeletonPlate(pctx, assets, knobs, knobs.peek.source, w, h);
    } else if (knobs.peek.source === "ghost" && hasGhostSource(assets)) {
      // Clean "now" + tinted lagged echoes. Do NOT use buildGhostPlate here —
      // that recolors the whole window even when grade is none.
      drawImageCover(pctx, assets.clean, w, h);
      paintGhostLayers(pctx, assets, knobs.ghost, w, h, {
        includeNow: false,
        includeStreak: false,
      });
    } else if (isKyleePeekPlate(knobs.peek.source)) {
      pctx.drawImage(
        buildKyleePeekPlate(
          assets.clean,
          matteNow,
          knobs.peek.source,
          w,
          h
        ),
        0,
        0
      );
    } else {
      drawImageCover(pctx, assets.clean, w, h);
    }
    if (knobs.peek.blur > 0) {
      pctx.filter = `blur(${knobs.peek.blur}px)`;
      pctx.drawImage(peekCanvas, 0, 0);
      pctx.filter = "none";
    }
    applyGrade(pctx, knobs.peek.grade, knobs.peek.gradeStrength, w, h);
    addGrain(pctx, knobs.peek.grain, w, h);

    const ovPeek = knobs.overlays?.peek;
    const peekOverlay = ovPeek?.enabled
      ? overlayPlateForLayer(assets, ovPeek, w, h, peekCanvas)
      : null;

    // Peek frame stays fixed. With a person matte, body spills past the open
    // edge ON TOP of chrome (true pop-out). Without, rectangular spill stays under.
    const { x0, y0, x1, y1 } = peekRect(w, h, knobs.peek);
    const borderW = Math.max(1, knobs.chrome.border);
    const bleedEdges = normalizePeekBleed(knobs.peek.bleed);
    const bleedPx = knobs.peek.bleedPx ?? 0;
    const matte0 = assets.mattes.get(0) ?? null;
    const bleeding = peekBleedActive(bleedEdges) && (bleedPx > 0 || !!matte0);

    // 1) Sharp peek window
    ctx.save();
    ctx.beginPath();
    ctx.rect(x0, y0, x1 - x0, y1 - y0);
    ctx.clip();
    ctx.drawImage(peekCanvas, 0, 0);
    if (peekOverlay) ctx.drawImage(peekOverlay, 0, 0);
    ctx.restore();

    const spillPlate =
      bleeding && matte0
        ? knobs.peek.source === "ghost" && hasGhostSource(assets)
          ? buildGhostSpill(assets, knobs.ghost, w, h, peekCanvas, matte0)
          : maskedSharp(peekCanvas, matte0, w, h)
        : bleeding
          ? peekCanvas
          : null;

    // 2) No-matte spill UNDER chrome (rectangular plate must not cover the frame)
    if (bleeding && spillPlate && !matte0) {
      ctx.save();
      ctx.beginPath();
      addBleedExtensions(ctx, bleedEdges, x0, y0, x1, y1, bleedPx, w, h);
      ctx.clip();
      ctx.drawImage(spillPlate, 0, 0);
      if (peekOverlay) ctx.drawImage(peekOverlay, 0, 0);
      ctx.restore();
    }

    // 3) Chrome under the body — full box stroke on all sides
    strokePeekFrame(ctx, x0, y0, x1, y1, borderW);
    if (knobs.chrome.reticle) {
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const arm = Math.max(8, (x1 - x0) / 18);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = borderW;
      ctx.beginPath();
      ctx.moveTo(cx - arm, cy);
      ctx.lineTo(cx + arm, cy);
      ctx.moveTo(cx, cy - arm);
      ctx.lineTo(cx, cy + arm);
      ctx.stroke();
    }

    // 4) Matte body ON TOP of chrome — silhouette pops over the stroke.
    //    Clip = peek (expanded by border) ∪ open-side bleed (peek-band only).
    if (matte0) {
      const bodyPlate =
        spillPlate ??
        (knobs.peek.source === "ghost" && hasGhostSource(assets)
          ? buildGhostSpill(assets, knobs.ghost, w, h, peekCanvas, matte0)
          : maskedSharp(peekCanvas, matte0, w, h));
      ctx.save();
      ctx.beginPath();
      ctx.rect(
        x0 - borderW,
        y0 - borderW,
        x1 - x0 + 2 * borderW,
        y1 - y0 + 2 * borderW
      );
      if (bleeding) {
        addBleedExtensions(ctx, bleedEdges, x0, y0, x1, y1, bleedPx, w, h, {
          fullBody: true,
          borderW,
        });
      }
      ctx.clip();
      drawMatteSpill(ctx, bodyPlate, peekOverlay, matte0, w, h);
      ctx.restore();
    }
  }

  // Mova overlays over glass (full frame, under chrome text)
  const ovOver = knobs.overlays?.overGlass;
  if (ovOver?.enabled) {
    ctx.drawImage(
      overlayPlateForLayer(assets, ovOver, w, h, assets.clean),
      0,
      0
    );
  }

  ctx.textBaseline = "top";
  for (const t of knobs.chrome.texts) {
    if (!t.text) continue;
    const size = t.sizePx ?? 22;
    const lineH = size * 1.25;
    ctx.font = frostTextCanvasFont(t.typeface, size);
    ctx.fillStyle = t.color || "#ffffff";
    const lines = t.text.split("\n");
    const x = w * t.xFrac;
    let y = h * t.yFrac;
    for (const line of lines) {
      ctx.fillText(line, x, y);
      y += lineH;
    }
  }

  if (knobs.invertFrame) {
    applyGrade(ctx, "invert", 1, w, h);
  }
}

export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}
