/**
 * Live DualStack HUD metrics — same angle bands / issue keys as app plank analysis.
 */
import { PLANK_ANGLE_PRESET } from "../../../src/lib/sportAnalysis/plankConfig";
import {
  analyzePlankFrame,
  type PlankIssueKey,
} from "../../../src/lib/sportAnalysis/plankGeometry";
import type { PlankFacingSide } from "../../../src/lib/sportAnalysis/plankTypes";
import type { PoseFrame, PoseKeypoint } from "../types";

const COCO_NAMES = [
  "nose",
  "left_eye",
  "right_eye",
  "left_ear",
  "right_ear",
  "left_shoulder",
  "right_shoulder",
  "left_elbow",
  "right_elbow",
  "left_wrist",
  "right_wrist",
  "left_hip",
  "right_hip",
  "left_knee",
  "right_knee",
  "left_ankle",
  "right_ankle",
] as const;

export type PlankHudStatus =
  | "good_line"
  | "hips_high"
  | "hips_sagging"
  | "soft_knees"
  | "shoulders_off"
  | "no_side_view";

export type PlankHudSnapshot = {
  status: PlankHudStatus;
  label: string;
  cue: string | null;
  /** 0–1 how in-zone (1 = good). */
  hips: number | null;
  legs: number | null;
  shoulders: number | null;
  hipDeg: number | null;
  kneeDeg: number | null;
  shoulderDeg: number | null;
};

const STATUS_LABEL: Record<PlankHudStatus, string> = {
  good_line: "Good line",
  hips_high: "Hips high",
  hips_sagging: "Hips sagging",
  soft_knees: "Soft knees",
  shoulders_off: "Shoulders off",
  no_side_view: "No side view",
};

const ISSUE_TO_STATUS: Partial<Record<PlankIssueKey, PlankHudStatus>> = {
  good_form: "good_line",
  hip_high: "hips_high",
  hip_low: "hips_sagging",
  knee_bent: "soft_knees",
  shoulder_off: "shoulders_off",
  not_in_plank: "no_side_view",
};

/** Named keypoints → dense COCO-17 array for index-based plank angles. */
export function poseToCocoIndexed(pose: PoseFrame | null | undefined): {
  keypoints: PoseKeypoint[];
} | null {
  if (!pose?.keypoints?.length) return null;
  const byName = new Map(
    pose.keypoints
      .filter((k) => k?.name)
      .map((k) => [k.name, k] as const)
  );
  // Also accept already-indexed frames (name missing, position by index).
  const dense: PoseKeypoint[] = [];
  for (let i = 0; i < 17; i++) {
    const name = COCO_NAMES[i]!;
    const hit =
      byName.get(name) ??
      pose.keypoints[i] ??
      null;
    dense[i] = hit
      ? {
          name,
          x: hit.x,
          y: hit.y,
          score: hit.score ?? 0.9,
        }
      : { name, x: 0, y: 0, score: 0 };
  }
  return { keypoints: dense };
}

/** Map angle into 0–1 quality inside [lo, hi] (triangular peak at mid). */
function bandQuality(
  deg: number | null,
  lo: number,
  hi: number
): number | null {
  if (deg == null || !Number.isFinite(deg)) return null;
  if (deg >= lo && deg <= hi) {
    const mid = (lo + hi) / 2;
    const half = Math.max(1, (hi - lo) / 2);
    return Math.max(0.55, 1 - Math.abs(deg - mid) / half * 0.45);
  }
  if (deg < lo) {
    const span = Math.max(15, lo - 40);
    return Math.max(0, 1 - (lo - deg) / span) * 0.5;
  }
  const span = Math.max(15, 200 - hi);
  return Math.max(0, 1 - (deg - hi) / span) * 0.5;
}

/** Legs: higher toward locked (knee ≥ min). */
function legsQuality(knee: number | null, minDeg: number): number | null {
  if (knee == null || !Number.isFinite(knee)) return null;
  if (knee >= minDeg) return Math.min(1, 0.7 + ((knee - minDeg) / 25) * 0.3);
  return Math.max(0, (knee - 90) / Math.max(1, minDeg - 90));
}

function pickStatus(
  issues: Array<{ key: PlankIssueKey; severity: number }>
): PlankHudStatus {
  if (!issues.length) return "no_side_view";
  const posture = issues.filter((i) => i.key !== "good_form" && i.key !== "not_in_plank");
  if (posture.length) {
    const worst = [...posture].sort((a, b) => b.severity - a.severity)[0]!;
    return ISSUE_TO_STATUS[worst.key] ?? "no_side_view";
  }
  const first = issues[0]!;
  return ISSUE_TO_STATUS[first.key] ?? "no_side_view";
}

export function evaluatePlankHud(
  pose: PoseFrame | null | undefined,
  facingSide: PlankFacingSide = "right"
): PlankHudSnapshot {
  const indexed = poseToCocoIndexed(pose);
  if (!indexed) {
    return {
      status: "no_side_view",
      label: STATUS_LABEL.no_side_view,
      cue: null,
      hips: null,
      legs: null,
      shoulders: null,
      hipDeg: null,
      kneeDeg: null,
      shoulderDeg: null,
    };
  }

  const frame = analyzePlankFrame(indexed, PLANK_ANGLE_PRESET, { facingSide });
  if (!frame) {
    return {
      status: "no_side_view",
      label: STATUS_LABEL.no_side_view,
      cue: null,
      hips: null,
      legs: null,
      shoulders: null,
      hipDeg: null,
      kneeDeg: null,
      shoulderDeg: null,
    };
  }

  const hip = frame.metrics.hip_angle_deg;
  const knee = frame.metrics.knee_angle_deg;
  const shoulder = frame.metrics.shoulder_angle_deg;
  const status = pickStatus(frame.issues);
  const primary = frame.issues.find((i) => ISSUE_TO_STATUS[i.key] === status);
  const cue =
    status === "good_line" || status === "no_side_view"
      ? null
      : primary?.message ?? null;

  return {
    status,
    label: STATUS_LABEL[status],
    cue,
    hips: bandQuality(
      hip,
      PLANK_ANGLE_PRESET.hip_pike_enter_deg,
      PLANK_ANGLE_PRESET.hip_sag_enter_deg
    ),
    legs: legsQuality(knee, PLANK_ANGLE_PRESET.knee_min_deg),
    shoulders: bandQuality(
      shoulder,
      PLANK_ANGLE_PRESET.shoulder_min_deg,
      PLANK_ANGLE_PRESET.shoulder_max_deg
    ),
    hipDeg: hip,
    kneeDeg: knee,
    shoulderDeg: shoulder,
  };
}

export function statusTone(
  status: PlankHudStatus
): "good" | "warn" | "muted" {
  if (status === "good_line") return "good";
  if (status === "no_side_view") return "muted";
  return "warn";
}
