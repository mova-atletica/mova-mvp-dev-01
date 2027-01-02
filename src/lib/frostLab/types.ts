/** Frost-lab recipe — shared with scripts/scan-truth recipes/*.json */

export type FrostSource =
  | "clean"
  | "scene"
  | "body_graded"
  | "ascii"
  | "ascii_graded"
  | "color_bands"
  | "color_bands_graded"
  | "skeleton"
  | "skeleton_anatomy"
  | "ghost";
/** Anatomical plate look. Gray is the fit proof; x-ray, metallic, and bone are display styles. */
export type AnatomyStyle = "gray" | "xray" | "metallic" | "bone";

export const ANATOMY_STYLES: { value: AnatomyStyle; label: string }[] = [
  { value: "gray", label: "gray (fit proof)" },
  { value: "xray", label: "x-ray" },
  { value: "metallic", label: "metallic" },
  { value: "bone", label: "bone" },
];

export function normalizeAnatomyStyle(raw: unknown): AnatomyStyle {
  if (raw === "xray" || raw === "metallic" || raw === "bone" || raw === "gray") return raw;
  return "gray";
}
export type FrostGrade = "none" | "cyan_orange" | "warm" | "cool" | "invert";
/** One open edge where sharp body/ghost may spill past the peek frame. */
export type PeekBleedEdge = "left" | "right" | "top" | "bottom";
/** Multi-select open edges (empty = hard crop). */
export type PeekBleed = PeekBleedEdge[];

export const PEEK_BLEED_EDGES: PeekBleedEdge[] = [
  "left",
  "right",
  "top",
  "bottom",
];

/** Normalize recipe/UI bleed — accepts legacy single strings or edge arrays. */
export function normalizePeekBleed(raw: unknown): PeekBleed {
  if (Array.isArray(raw)) {
    return raw.filter(
      (e): e is PeekBleedEdge =>
        e === "left" || e === "right" || e === "top" || e === "bottom"
    );
  }
  if (typeof raw !== "string" || !raw || raw === "none") return [];
  if (raw === "left-right") return ["left", "right"];
  if (raw === "left" || raw === "right" || raw === "top" || raw === "bottom") {
    return [raw];
  }
  return [];
}

export function peekBleedActive(raw: unknown): boolean {
  return normalizePeekBleed(raw).length > 0;
}

/** Peek stays on unless a recipe or knob set explicitly turns it off. */
export function peekIsOn(peek: { enabled?: boolean } | null | undefined): boolean {
  return peek?.enabled !== false;
}

/** Roboto family only (weights + mono) — matches app next/font. */
export type FrostTypeface =
  | "roboto-light"
  | "roboto"
  | "roboto-medium"
  | "roboto-bold"
  | "roboto-black"
  | "roboto-mono"
  | "roboto-mono-bold";

export type FrostText = {
  /** Supports multiple lines via \\n */
  text: string;
  xFrac: number;
  yFrac: number;
  /** Pixel size at 1080×1920 — chrome default ~22 */
  sizePx: number;
  typeface: FrostTypeface;
  /** CSS hex, e.g. #ffffff */
  color: string;
};

export const FROST_TYPEFACES: {
  id: FrostTypeface;
  label: string;
  weight: number;
  mono: boolean;
}[] = [
  { id: "roboto-light", label: "Roboto Light", weight: 300, mono: false },
  { id: "roboto", label: "Roboto", weight: 400, mono: false },
  { id: "roboto-medium", label: "Roboto Medium", weight: 500, mono: false },
  { id: "roboto-bold", label: "Roboto Bold", weight: 700, mono: false },
  { id: "roboto-black", label: "Roboto Black", weight: 900, mono: false },
  { id: "roboto-mono", label: "Roboto Mono", weight: 400, mono: true },
  { id: "roboto-mono-bold", label: "Roboto Mono Bold", weight: 700, mono: true },
];

function resolvedRobotoFamily(mono: boolean): string {
  if (typeof document === "undefined") {
    return mono ? "Roboto Mono" : "Roboto";
  }
  const raw = getComputedStyle(document.documentElement)
    .getPropertyValue(mono ? "--font-roboto-mono" : "--font-roboto")
    .trim();
  // next/font variable is often a quoted family list
  return raw || (mono ? "Roboto Mono, monospace" : "Roboto, sans-serif");
}

/** Canvas `ctx.font` string for a chrome text line. */
export function frostTextCanvasFont(
  typeface: FrostTypeface | string | undefined,
  sizePx: number
): string {
  const face =
    FROST_TYPEFACES.find((f) => f.id === typeface) ?? FROST_TYPEFACES[1];
  const family = resolvedRobotoFamily(face.mono);
  return `${face.weight} ${Math.max(8, sizePx)}px ${family}`;
}

/** One independent Mova overlay stack (skeleton ± mobility). */
export type FrostOverlayLayer = {
  enabled: boolean;
  opacity: number;
  skeleton: boolean;
  mobility: boolean;
  showBones: boolean;
  showJoints: boolean;
  boneColor: string;
  jointColor: string;
  axisColor: string;
  boneWeight: number;
  jointSize: number;
  /** solid | dashed | dotted — matches in-app skeleton overlay */
  boneLineStyle: "solid" | "dashed" | "dotted";
  /** COCO bone keys e.g. "5-7"; null/empty = all */
  selectedBones: string[] | null;
  /** COCO joint indices; null/empty = all */
  selectedJoints: number[] | null;
};

export type FrostKnobs = {
  surface: {
    blur: number;
    grain: number;
    desat: number;
    mono: boolean;
  };
  peek: {
    /**
     * When false, the peek window, bleed, frame, and in-peek overlay are not drawn.
     * Missing means on, so older recipes keep the peek.
     */
    enabled?: boolean;
    xFrac: number;
    yFrac: number;
    wFrac: number;
    hFrac: number;
    source: FrostSource;
    blur: number;
    grain: number;
    grade: FrostGrade;
    gradeStrength: number;
    /** Open edges where body/ghost may exit the peek frame (multi-select). */
    bleed: PeekBleed;
    /** Max spill distance in px past each open edge (no-matte strip). */
    bleedPx: number;
  };
  /** Plate look used when peek or behind source is skeleton_anatomy. */
  anatomyStyle: AnatomyStyle;
  behind: {
    source: FrostSource;
    /**
     * Invert behind plate before frosting.
     * Rule: always B/W luminance invert (never per-channel color invert).
     */
    invert: boolean;
    /**
     * Keep color through the frost (ignore surface mono/desat).
     * Off = B&W / desaturated glass (default).
     */
    color: boolean;
  };
  ghost: {
    lags: number[];
    spreadPx: number;
    /** Classic cyan↔orange lag tint (0 = natural trails). */
    tintStrength: number;
    streak: boolean;
  };
  /**
   * Mova overlays — three independent stacks:
   * - behindGlass: drawn on behind plate, then frosted
   * - peek: inside peek window (also spills through bleed)
   * - overGlass: on top of frost + peek, under chrome text
   */
  overlays: {
    behindGlass: FrostOverlayLayer;
    peek: FrostOverlayLayer;
    overGlass: FrostOverlayLayer;
  };
  chrome: {
    border: number;
    reticle: boolean;
    texts: FrostText[];
  };
  /**
   * Invert final composite.
   * Rule: always B/W luminance invert (never per-channel color invert).
   */
  invertFrame: boolean;
  hold_s: number;
};

export type FrostBeat = Partial<FrostKnobs> & {
  angle: "side" | "front";
  hub: number;
};

export type DrumTrackId = "kick" | "snare" | "hat" | "perc";

/** Steps per bar: 4 = quarters, 8 = 8ths, 16 = 16ths (4/4). */
export type StepsPerBar = 4 | 8 | 16;

export type DrumMachine = {
  /** 4/4 bars in the pattern */
  bars: number;
  stepsPerBar: StepsPerBar;
  /**
   * Drum steps per frost peek cut.
   * e.g. stepsPerBar=16, stepsPerCut=4 → peek every quarter note.
   */
  stepsPerCut: number;
  tracks: Record<DrumTrackId, boolean[]>;
  gains: Record<DrumTrackId, number>;
  /** Optional sample name labels (buffers live in memory only) */
  sampleNames?: Partial<Record<DrumTrackId, string>>;
};

export type ScaleName = "major" | "minor" | "dorian" | "pentatonic";

export type PoseSynthConfig = {
  enabled: boolean;
  joint:
    | "left_shoulder"
    | "right_shoulder"
    | "left_elbow"
    | "right_elbow"
    | "left_wrist_y"
    | "right_wrist_y";
  keyRoot: number;
  scale: ScaleName;
  octave: number;
  gain: number;
};

export type DroneConfig = {
  enabled: boolean;
  source: "shoulder_width" | "hip_shoulder" | "body_y";
  keyRoot: number;
  scale: ScaleName;
  gain: number;
};

export type SoundDesign = {
  enabled: boolean;
  bpm: number;
  syncHoldToBpm: boolean;
  /** @deprecated use drums.stepsPerCut; kept for older recipes */
  beatsPerCut?: number;
  /**
   * When true, frost peek also advances on kick hits (in addition to stepsPerCut),
   * so picture lands with the kick.
   */
  snapVisualToKick?: boolean;
  drums: DrumMachine;
  synth: PoseSynthConfig;
  drone: DroneConfig;
  masterGain: number;
};

export type FrostRecipe = {
  version: 1;
  name: string;
  pack?: string;
  defaults: FrostKnobs;
  sequence: FrostBeat[];
  sound?: SoundDesign;
};

export const FROST_W = 1080;
export const FROST_H = 1920;

export const NICO_SKELETON_HUBS = Array.from({ length: 26 }, (_, i) => (i + 1) * 10);

export const DRUM_TRACKS: DrumTrackId[] = ["kick", "snare", "hat", "perc"];

export function totalDrumSteps(drums: Pick<DrumMachine, "bars" | "stepsPerBar">): number {
  return Math.max(1, drums.bars) * drums.stepsPerBar;
}

/** Duration of one drum grid step in seconds (quarter = 60/bpm). */
export function drumStepDurationSec(bpm: number, stepsPerBar: StepsPerBar): number {
  const quarter = 60 / Math.max(40, bpm);
  return quarter * (4 / stepsPerBar);
}
