import type { PoseFrame } from "../types";
import type { BoneLineStyle } from "../../../src/lib/effects/skeletonOverlay";
import type {
  MobilityGeometryArc,
  MobilityGeometryAxis,
} from "../../../src/lib/effects/stats";

export type DualStackStraightnessEnds = {
  from: "right_shoulder";
  to: "right_ankle" | "right_heel";
};

export type OverlayDepth = "front" | "behind";

export type DualStackLineStyle = BoneLineStyle;

export type DualStackBandBind = {
  /** Absolute Next public or Remotion publicDir path (continuous source preferred). */
  plateSrc: string;
  /** Optional pose JSON path under pack (02-poses/gf-poses.json). */
  posesPath?: string | null;
  /** Intrinsic plate size for cover mapping. */
  playbackPixelSize?: { width: number; height: number } | null;
  /** Live poses when hydrated into Remotion props (not persisted). */
  poses?: PoseFrame[] | null;
  /** Absolute source timestamps aligned 1:1 with poses (offline bake). */
  poseTimestamps?: number[] | null;
  /** Uniform sample interval when timestamps absent. */
  frameIntervalSec?: number | null;
  /**
   * Source-second at composition frame 0 for this band (continuous plate seek).
   */
  sourceStartSec?: number | null;
  /** Extra cover zoom (1 = fit cover; >1 punches in). */
  coverScale?: number;
  /** Pan as fraction of band (−0.5…0.5). */
  coverOffsetX?: number;
  coverOffsetY?: number;
};

/**
 * Slide window on continuous sources (seconds).
 * Preview seeks continuous sources — no ffmpeg re-cut required.
 */
export type DualStackCuts = {
  gfStart: number;
  gfEnd: number;
  treyStart: number;
  treyEnd: number;
  gfFile?: string;
  treyFile?: string;
};

/** Side-view plank right chain (default). */
export const DUAL_STACK_RIGHT_BONES = [
  "6-8",
  "8-10",
  "12-14",
  "14-16",
  "6-12",
] as const;
export const DUAL_STACK_RIGHT_JOINTS = [6, 8, 10, 12, 14, 16] as const;
/** Left leg for raised-leg / both-legs slides. */
export const DUAL_STACK_LEFT_LEG_BONES = ["11-13", "13-15"] as const;
export const DUAL_STACK_LEFT_LEG_JOINTS = [11, 13, 15] as const;

export type DualStackSkeletonStyle = {
  enabled: boolean;
  side: "right" | "both";
  showBones: boolean;
  showJoints: boolean;
  boneWeight: number;
  jointSize: number;
  boneLineStyle: DualStackLineStyle;
  /**
   * Optional override; normally Camila/Trey colors (`colors.gf` / `colors.trey`)
   * drive skeleton bone + joint paint.
   */
  boneColor?: string | null;
  jointColor?: string | null;
  /** In front of body matte, or behind it. */
  depth: OverlayDepth;
  /** COCO bone keys e.g. "6-8" — same as app skeleton-overlay. */
  selectedBones?: string[] | null;
  /** COCO joint indices — same as app skeleton-overlay. */
  selectedJoints?: number[] | null;
};

export type DualStackMobilityCap = "none" | "tick" | "dot" | "bracket";

export type DualStackMobilityAxis = MobilityGeometryAxis;
export type DualStackMobilityArc = MobilityGeometryArc;

export function defaultDualStackMobilityAxes(
  color = "#fbbf24",
  lineWidth = 1.5,
  lineLength = 260,
  lineStyle: DualStackLineStyle = "solid",
  capStyle: DualStackMobilityCap = "dot",
  opacity = 1
): DualStackMobilityAxis[] {
  return [
    {
      id: "axis-v-right-shoulder",
      target: "right_shoulder",
      orient: "vertical",
      color,
      lineWidth,
      lineLength,
      lineStyle,
      capStyle,
      opacity,
    },
    {
      id: "axis-h-right-hip",
      target: "right_hip",
      orient: "horizontal",
      color,
      lineWidth,
      lineLength,
      lineStyle,
      capStyle,
      opacity,
    },
  ];
}

/** Right hip angle arc (default plank form). */
export function defaultDualStackMobilityArcs(
  color = "#fbbf24",
  lineWidth = 1.5,
  lineStyle: DualStackLineStyle = "solid",
  opacity = 1
): DualStackMobilityArc[] {
  return [
    {
      id: "arc-right-hip",
      joint: "right_hip",
      color,
      lineWidth,
      lineStyle,
      arcRadius: 48,
      opacity,
      // Opposite of interior wedge — arches the other way at the hip.
      invert: true,
    },
  ];
}

export type DualStackGeometryStyle = {
  enabled: boolean;
  /** Shoulder→ankle form line (DualStack guide, not an app effect). */
  straightness: boolean;
  fullWidth: boolean;
  from: DualStackStraightnessEnds["from"];
  to: DualStackStraightnessEnds["to"];
  /** Form line color (independent of skeleton / person colors). */
  formColor?: string | null;
  formLineWidth: number;
  formLineStyle: DualStackLineStyle;
  formDepth: OverlayDepth;
  /** App `mobility-geometry` effect. */
  mobility: boolean;
  mobilityColor?: string | null;
  mobilityLineWidth: number;
  mobilityLineLength: number;
  mobilityLineStyle: DualStackLineStyle;
  mobilityCapStyle: DualStackMobilityCap;
  mobilityOpacity: number;
  mobilityDepth: OverlayDepth;
  /** Per-slide axes (add/remove like app mobility-geometry). */
  mobilityAxes: DualStackMobilityAxis[];
  /** Per-slide joint arcs (e.g. right_hip / left_knee). */
  mobilityArcs: DualStackMobilityArc[];
  /** @deprecated Prefer formLineWidth / mobilityLineWidth. */
  lineWidth?: number;
  /** @deprecated Prefer formLineStyle / mobilityLineStyle. */
  lineStyle?: DualStackLineStyle;
  /** @deprecated Prefer mobilityColor. */
  axisColor?: string | null;
};

/** Layout box as fractions of composition (0–1). */
export type DualStackChromeBox = {
  /** Left edge as fraction of width. */
  x: number;
  /** Top edge as fraction of height. */
  y: number;
  /** Width as fraction of composition width. */
  width: number;
  /** Height as fraction of composition height (optional for auto title). */
  height: number;
  /** Multiplier on default type scale. */
  fontScale: number;
};

export type DualStackGlassStyle = {
  blur: number;
  saturate: number;
  /** Glass fill alpha 0–1. */
  bgAlpha: number;
  /** Border alpha 0–1. */
  borderAlpha: number;
  radius: number;
};

export type DualStackTitleChrome = DualStackChromeBox & {
  enabled: boolean;
};

/** @deprecated Legacy degree charts — Mid HUD now uses app plank status meters. */
export type DualStackLegacyHudChart = "trunk" | "rightHip" | "straightnessDeg";

export type DualStackMidHudChrome = DualStackChromeBox & {
  enabled: boolean;
  /** Show Hips / Legs / Shoulders quality meters. */
  showMeters: boolean;
  /** Show short coach cue under status when form breaks. */
  showCue: boolean;
  /** Side facing camera for Camila (app plank analyzer). */
  facingGf: "left" | "right";
  /** Side facing camera for Trey. */
  facingTrey: "left" | "right";
  /** @deprecated Ignored — kept for older slide JSON. */
  charts?: DualStackLegacyHudChart[];
};

export type DualStackSlideConfig = {
  version: 1;
  slug: string;
  title: string;
  seriesTitle: string;
  /** @deprecated Removed from layout — kept optional for older saved JSON. */
  footer?: string;
  durationInFrames: number;
  colors: { gf: string; trey: string };
  skeleton: DualStackSkeletonStyle;
  geometry: DualStackGeometryStyle;
  /** @deprecated Prefer geometry.straightness — kept for older JSON. */
  straightness?: {
    enabled: boolean;
    from: DualStackStraightnessEnds["from"];
    to: DualStackStraightnessEnds["to"];
    fullWidth: boolean;
  };
  /** Same fields as app `joint-angle-trace` / StatsConfig chart knobs. */
  jointAngleTrace: {
    enabled: boolean;
    jointA: string;
    jointB: string;
    secondSeries: boolean;
    /** Null → Camila/Trey person color. */
    colorA?: string | null;
    colorB?: string | null;
    lineStyleA: "solid" | "dashed";
    lineStyleB: "solid" | "dashed";
    lineThickness: number;
    /** Fraction of band/safe height (app default ~0.25). */
    height: number;
    /** 0–1 vertical placement in safe zone (app default 0.5). */
    verticalOffset: number;
    depth: OverlayDepth;
  };
  titleChrome: DualStackTitleChrome;
  midHud: DualStackMidHudChrome;
  glass: DualStackGlassStyle;
  /**
   * @deprecated Per-effect `depth` fields replace this.
   * Kept so older slide JSON still loads.
   */
  overlayDepth?: OverlayDepth;
  /** Composite baked body mattes between behind/front overlay passes. */
  matte: { gf: boolean; trey: boolean };
  cuts: DualStackCuts;
  gf: DualStackBandBind;
  trey: DualStackBandBind;
};

export type DualStackManifestRow = {
  slug: string;
  exercise: string;
  carousel: boolean;
  viral: boolean;
  gf_file: string;
  gf_start: number;
  gf_end: number;
  trey_file: string;
  trey_start: number;
  trey_end: number;
  notes: string;
};

export const DEFAULT_GF_COLOR = "#38bdf8";
export const DEFAULT_TREY_COLOR = "#f97316";

export function defaultSlideConfig(
  slug: string,
  title: string,
  durationSec = 4,
  cuts?: Partial<DualStackCuts>
): DualStackSlideConfig {
  const durationInFrames = Math.max(30, Math.round(durationSec * 30));
  const gfStart = cuts?.gfStart ?? 0;
  const gfEnd = cuts?.gfEnd ?? durationSec;
  const treyStart = cuts?.treyStart ?? 0;
  const treyEnd = cuts?.treyEnd ?? durationSec;
  const includeLeftLeg = slug === "elevacion-piernas";
  return {
    version: 1,
    slug,
    title,
    seriesTitle: "13 min of planks · checking form",
    durationInFrames,
    colors: { gf: DEFAULT_GF_COLOR, trey: DEFAULT_TREY_COLOR },
    skeleton: {
      enabled: true,
      side: includeLeftLeg ? "both" : "right",
      showBones: true,
      showJoints: true,
      boneWeight: 3,
      jointSize: 5,
      boneLineStyle: "solid",
      boneColor: null,
      jointColor: null,
      depth: "front",
      selectedBones: includeLeftLeg
        ? [...DUAL_STACK_RIGHT_BONES, ...DUAL_STACK_LEFT_LEG_BONES]
        : [...DUAL_STACK_RIGHT_BONES],
      selectedJoints: includeLeftLeg
        ? [
            ...new Set([
              ...DUAL_STACK_RIGHT_JOINTS,
              ...DUAL_STACK_LEFT_LEG_JOINTS,
            ]),
          ].sort((a, b) => a - b)
        : [...DUAL_STACK_RIGHT_JOINTS],
    },
    geometry: {
      enabled: true,
      straightness: true,
      fullWidth: true,
      from: "right_shoulder",
      to: "right_ankle",
      formColor: "#ffffff",
      formLineWidth: 2,
      formLineStyle: "dashed",
      formDepth: "front",
      mobility: true,
      mobilityColor: "#fbbf24",
      mobilityLineWidth: 1.5,
      mobilityLineLength: 260,
      mobilityLineStyle: "solid",
      mobilityCapStyle: "dot",
      mobilityOpacity: 1,
      mobilityDepth: "behind",
      mobilityAxes: defaultDualStackMobilityAxes(),
      mobilityArcs: defaultDualStackMobilityArcs(),
    },
    jointAngleTrace: {
      // Off for slides — mainly for thumbnail stills (with body matte).
      enabled: false,
      // Side-view plank: right chain is the visible side.
      jointA: "right_hip",
      jointB: "right_knee",
      secondSeries: true,
      colorA: null,
      colorB: "#ffffff",
      lineStyleA: "solid",
      lineStyleB: "solid",
      lineThickness: 3,
      height: 0.25,
      verticalOffset: 0.5,
      depth: "front",
    },
    titleChrome: {
      enabled: true,
      x: 16 / 1920,
      y: 16 / 2160,
      width: 0.55,
      height: 0.08,
      fontScale: 1,
    },
    midHud: {
      enabled: true,
      showMeters: true,
      showCue: true,
      // Side-view pack: right chain toward camera (matches skeleton defaults).
      facingGf: "right",
      facingTrey: "right",
      // Centered on the band seam by default.
      x: 16 / 1920,
      y: (1080 - 90) / 2160,
      width: 1 - 32 / 1920,
      height: 180 / 2160,
      fontScale: 1,
    },
    glass: {
      blur: 32,
      saturate: 1.45,
      bgAlpha: 0.28,
      borderAlpha: 0.22,
      radius: 12,
    },
    matte: { gf: false, trey: false },
    cuts: {
      gfStart,
      gfEnd,
      treyStart,
      treyEnd,
      gfFile: cuts?.gfFile,
      treyFile: cuts?.treyFile,
    },
    gf: {
      plateSrc: `/api/partner/dual-stack/asset?kind=source&file=IMG_5590_1_1_1.mp4`,
      posesPath: "02-poses/gf-poses.json",
      playbackPixelSize: { width: 1920, height: 1080 },
      sourceStartSec: gfStart,
      // Zoom baked into continuous source (IMG_5590); keep 1 unless fine-tuning.
      coverScale: 1,
      coverOffsetX: 0,
      coverOffsetY: 0,
    },
    trey: {
      plateSrc: `/api/partner/dual-stack/asset?kind=source&file=IMG_5589.mov`,
      posesPath: "02-poses/trey-poses.json",
      playbackPixelSize: { width: 1920, height: 1080 },
      sourceStartSec: treyStart,
      coverScale: 1,
      coverOffsetX: 0,
      coverOffsetY: 0,
    },
  };
}

export function defaultSlideConfigFromRow(
  row: DualStackManifestRow
): DualStackSlideConfig {
  const dur = Math.max(2, row.gf_end - row.gf_start);
  return defaultSlideConfig(row.slug, row.exercise, dur, {
    gfStart: row.gf_start,
    gfEnd: row.gf_end,
    treyStart: row.trey_start,
    treyEnd: row.trey_end,
    gfFile: row.gf_file,
    treyFile: row.trey_file,
  });
}

/** Normalize older saved configs. */
export function normalizeSlideConfig(
  raw: DualStackSlideConfig
): DualStackSlideConfig {
  const base = defaultSlideConfig(raw.slug, raw.title, raw.durationInFrames / 30);
  const legacyStraight = raw.straightness;
  return {
    ...base,
    ...raw,
    skeleton: {
      ...base.skeleton,
      ...raw.skeleton,
      side: raw.skeleton?.side ?? base.skeleton.side,
      depth:
        raw.skeleton?.depth ??
        raw.overlayDepth ??
        base.skeleton.depth,
      selectedBones:
        raw.skeleton?.selectedBones ?? base.skeleton.selectedBones ?? null,
      selectedJoints:
        raw.skeleton?.selectedJoints ?? base.skeleton.selectedJoints ?? null,
    },
    geometry: {
      ...base.geometry,
      ...raw.geometry,
      straightness:
        raw.geometry?.straightness ??
        legacyStraight?.enabled ??
        base.geometry.straightness,
      fullWidth:
        raw.geometry?.fullWidth ??
        legacyStraight?.fullWidth ??
        base.geometry.fullWidth,
      from: raw.geometry?.from ?? legacyStraight?.from ?? base.geometry.from,
      to: raw.geometry?.to ?? legacyStraight?.to ?? base.geometry.to,
      formColor:
        raw.geometry?.formColor ??
        raw.geometry?.axisColor ??
        base.geometry.formColor,
      formLineWidth:
        raw.geometry?.formLineWidth ??
        raw.geometry?.lineWidth ??
        base.geometry.formLineWidth,
      formLineStyle:
        raw.geometry?.formLineStyle ??
        raw.geometry?.lineStyle ??
        base.geometry.formLineStyle,
      formDepth:
        raw.geometry?.formDepth ??
        raw.overlayDepth ??
        base.geometry.formDepth,
      mobilityColor:
        raw.geometry?.mobilityColor ??
        raw.geometry?.axisColor ??
        base.geometry.mobilityColor,
      mobilityLineWidth:
        raw.geometry?.mobilityLineWidth ??
        raw.geometry?.lineWidth ??
        base.geometry.mobilityLineWidth,
      mobilityLineLength:
        raw.geometry?.mobilityLineLength ??
        base.geometry.mobilityLineLength,
      mobilityLineStyle:
        raw.geometry?.mobilityLineStyle ??
        raw.geometry?.lineStyle ??
        base.geometry.mobilityLineStyle,
      mobilityCapStyle:
        raw.geometry?.mobilityCapStyle ?? base.geometry.mobilityCapStyle,
      mobilityOpacity:
        raw.geometry?.mobilityOpacity ?? base.geometry.mobilityOpacity,
      mobilityDepth:
        raw.geometry?.mobilityDepth ??
        raw.overlayDepth ??
        base.geometry.mobilityDepth,
      mobilityAxes: Array.isArray(raw.geometry?.mobilityAxes)
        ? raw.geometry!.mobilityAxes!
        : base.geometry.mobilityAxes,
      mobilityArcs: Array.isArray(raw.geometry?.mobilityArcs)
        ? raw.geometry!.mobilityArcs!
        : base.geometry.mobilityArcs,
    },
    jointAngleTrace: {
      ...base.jointAngleTrace,
      ...raw.jointAngleTrace,
      jointA: raw.jointAngleTrace?.jointA ?? base.jointAngleTrace.jointA,
      jointB: raw.jointAngleTrace?.jointB ?? base.jointAngleTrace.jointB,
      depth:
        raw.jointAngleTrace?.depth ??
        raw.overlayDepth ??
        base.jointAngleTrace.depth,
    },
    matte: {
      gf: raw.matte?.gf ?? base.matte.gf,
      trey: raw.matte?.trey ?? base.matte.trey,
    },
    titleChrome: {
      ...base.titleChrome,
      ...raw.titleChrome,
    },
    midHud: {
      ...base.midHud,
      ...raw.midHud,
      showMeters: raw.midHud?.showMeters ?? base.midHud.showMeters,
      showCue: raw.midHud?.showCue ?? base.midHud.showCue,
      facingGf: raw.midHud?.facingGf ?? base.midHud.facingGf,
      facingTrey: raw.midHud?.facingTrey ?? base.midHud.facingTrey,
      charts: raw.midHud?.charts ?? base.midHud.charts,
    },
    glass: {
      ...base.glass,
      ...raw.glass,
    },
    overlayDepth: raw.overlayDepth ?? "front",
    colors: { ...base.colors, ...raw.colors },
    cuts: { ...base.cuts, ...raw.cuts },
    gf: {
      ...base.gf,
      ...raw.gf,
      poses: raw.gf?.poses ?? null,
      poseTimestamps: raw.gf?.poseTimestamps ?? null,
      frameIntervalSec: raw.gf?.frameIntervalSec ?? null,
      sourceStartSec:
        raw.gf?.sourceStartSec ??
        raw.cuts?.gfStart ??
        base.gf.sourceStartSec ??
        null,
      coverScale: raw.gf?.coverScale ?? base.gf.coverScale,
      coverOffsetX: raw.gf?.coverOffsetX ?? base.gf.coverOffsetX,
      coverOffsetY: raw.gf?.coverOffsetY ?? base.gf.coverOffsetY,
    },
    trey: {
      ...base.trey,
      ...raw.trey,
      poses: raw.trey?.poses ?? null,
      poseTimestamps: raw.trey?.poseTimestamps ?? null,
      frameIntervalSec: raw.trey?.frameIntervalSec ?? null,
      sourceStartSec:
        raw.trey?.sourceStartSec ??
        raw.cuts?.treyStart ??
        base.trey.sourceStartSec ??
        null,
      coverScale: raw.trey?.coverScale ?? base.trey.coverScale,
      coverOffsetX: raw.trey?.coverOffsetX ?? base.trey.coverOffsetX,
      coverOffsetY: raw.trey?.coverOffsetY ?? base.trey.coverOffsetY,
    },
  };
}
