/** Per-frame plate brightness/contrast for custom reel grade modes. */

export type PlateGradeMode = "static" | "timedRamp" | "rightElbow";

export const PLATE_GRADE_BRIGHT_START = 1;
export const PLATE_GRADE_BRIGHT_END = 0.45;
export const PLATE_GRADE_CONTRAST_START = 1;
export const PLATE_GRADE_CONTRAST_END = 1.49;

export type PlateGradeSample = {
  brightness: number;
  contrast: number;
};

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp01(t: number): number {
  if (!Number.isFinite(t)) return 0;
  return Math.min(1, Math.max(0, t));
}

/** Hold last valid sample; fall back to null if none yet. */
export function sampleAngleHold(
  series: (number | null)[] | null | undefined,
  frame: number
): number | null {
  if (!series?.length) return null;
  const i = Math.min(series.length - 1, Math.max(0, Math.floor(frame)));
  const direct = series[i];
  if (direct != null && Number.isFinite(direct)) return direct;
  for (let j = i - 1; j >= 0; j--) {
    const v = series[j];
    if (v != null && Number.isFinite(v)) return v;
  }
  for (let j = i + 1; j < series.length; j++) {
    const v = series[j];
    if (v != null && Number.isFinite(v)) return v;
  }
  return null;
}

function seriesMinMax(series: (number | null)[]): { min: number; max: number } {
  let min = Infinity;
  let max = -Infinity;
  for (const v of series) {
    if (v == null || !Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) {
    return { min: 40, max: 170 };
  }
  return { min, max };
}

/**
 * Resolve plate grade for a frame.
 * rightElbow: more bent (lower angle) → dark end (0.45 / 1.49).
 */
export function resolvePlateGrade(opts: {
  mode: PlateGradeMode | null | undefined;
  localFrame: number;
  durationInFrames: number;
  staticBrightness: number;
  staticContrast: number;
  rightElbowAngles?: (number | null)[] | null;
}): PlateGradeSample {
  const mode = opts.mode ?? "static";
  if (mode === "static") {
    return {
      brightness: opts.staticBrightness,
      contrast: opts.staticContrast,
    };
  }

  if (mode === "timedRamp") {
    const last = Math.max(1, opts.durationInFrames - 1);
    const t = clamp01(opts.localFrame / last);
    return {
      brightness: lerp(PLATE_GRADE_BRIGHT_START, PLATE_GRADE_BRIGHT_END, t),
      contrast: lerp(PLATE_GRADE_CONTRAST_START, PLATE_GRADE_CONTRAST_END, t),
    };
  }

  // rightElbow
  const series = opts.rightElbowAngles ?? [];
  const angle = sampleAngleHold(series, opts.localFrame);
  if (angle == null) {
    return {
      brightness: PLATE_GRADE_BRIGHT_START,
      contrast: PLATE_GRADE_CONTRAST_START,
    };
  }
  const { min, max } = seriesMinMax(series);
  // High angle (open) → t=0 (bright); low angle (bent) → t=1 (dark)
  const t = clamp01((max - angle) / (max - min));
  return {
    brightness: lerp(PLATE_GRADE_BRIGHT_START, PLATE_GRADE_BRIGHT_END, t),
    contrast: lerp(PLATE_GRADE_CONTRAST_START, PLATE_GRADE_CONTRAST_END, t),
  };
}

export function plateFilterCss(brightness: number, contrast: number): string | undefined {
  if (brightness === 1 && contrast === 1) return undefined;
  return `brightness(${brightness}) contrast(${contrast})`;
}
