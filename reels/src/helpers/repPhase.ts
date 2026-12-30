import { analyzePullUps } from "../../../src/lib/sportAnalysis/analyzePullUps";
import type { AngleSeries } from "../types";

export type RepPhase = "HANG" | "PULL" | "TOP" | "LOWER";

export type RepPhaseTimeline = {
  /** Pose-series length the indices below refer to. */
  length: number;
  /** Series index of each counted rep (top of pull). */
  repIndices: number[];
  /** Smoothed mean-elbow angle per series index. */
  smoothed: number[];
  min: number;
  max: number;
  /** Seconds per series sample. */
  intervalSec: number;
};

/** Pull-up rep + phase timeline from elbow angles (same detector as the app). */
export function buildRepPhaseTimeline(
  angles: AngleSeries | null | undefined,
  opts: { frameIntervalSec?: number | null; durationSec: number }
): RepPhaseTimeline | null {
  const left = angles?.leftElbowAngles;
  const right = angles?.rightElbowAngles;
  if (!left?.length || left.length !== right?.length) return null;
  const length = left.length;
  const intervalSec =
    opts.frameIntervalSec && opts.frameIntervalSec > 0
      ? opts.frameIntervalSec
      : opts.durationSec / length;
  const res = analyzePullUps({
    leftElbowAngles: left,
    rightElbowAngles: right,
    frameIntervalSec: intervalSec,
  });
  if (!res.ok) return null;
  const smoothed = res.result.chart_smoothed_combined;
  let min = Infinity;
  let max = -Infinity;
  for (const v of smoothed) {
    if (Number.isFinite(v)) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || max - min < 1) return null;
  return {
    length,
    repIndices: res.result.rep_frame_indices,
    smoothed,
    min,
    max,
    intervalSec,
  };
}

/** Map a composition-local frame onto the pose series (same as AngleSeriesChart). */
export function seriesIndexForFrame(
  localFrame: number,
  durationInFrames: number,
  length: number
): number {
  if (length <= 1) return 0;
  const t = Math.min(1, Math.max(0, localFrame / Math.max(1, durationInFrames - 1)));
  return Math.round(t * (length - 1));
}

export function repStateAt(
  tl: RepPhaseTimeline,
  idx: number
): { count: number; phase: RepPhase; norm: number; angle: number; samplesSinceRep: number | null } {
  let count = 0;
  let last = -1;
  for (const r of tl.repIndices) {
    if (r <= idx) {
      count++;
      last = r;
    }
  }
  const slopeWin = Math.max(2, Math.round(0.15 / tl.intervalSec));
  const a = tl.smoothed[Math.max(0, idx - slopeWin)];
  const b = tl.smoothed[Math.min(tl.length - 1, idx + slopeWin)];
  const v = tl.smoothed[Math.min(tl.length - 1, idx)];
  const norm = (v - tl.min) / (tl.max - tl.min);
  let phase: RepPhase;
  if (norm >= 0.8) phase = "HANG";
  else if (norm <= 0.25) phase = "TOP";
  else phase = b < a ? "PULL" : "LOWER";
  return {
    count,
    phase,
    norm,
    angle: v,
    samplesSinceRep: last >= 0 ? idx - last : null,
  };
}
