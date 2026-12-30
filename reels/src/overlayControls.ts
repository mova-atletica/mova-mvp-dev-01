/** Local remotion overlay overrides — hydrate from visualConfig, edit without saving. */

import type { PlateGradeMode } from "./helpers/plateGrade";
import { DEFAULT_REP_HUD, type RepHudControls } from "./hud/RepPhaseHud";
import type { OverlayEffectConfig, VisualOverlayPreset } from "./types";

export type OverlayDepth = "behind" | "front";
export type TraceMode = "realtime" | "finished";
export type { PlateGradeMode };

export type OverlayLayerId =
  | "skeleton-overlay"
  | "mobility-geometry"
  | "joint-angles"
  | "joint-angle-trace";

export type OverlayLayerDraft = {
  id: OverlayLayerId;
  enabled: boolean;
  depth: OverlayDepth;
  /** joint-angle-trace: grow with playhead vs full series */
  traceMode?: TraceMode;
  /** joint-angle-trace vertical placement 0–1 (passed as jointAngleChartVerticalOffset) */
  verticalOffset?: number;
  config: Record<string, unknown>;
};

export type MatteBind = {
  activityId: string;
  fps: number;
  frameCount: number;
  enabled: boolean;
};

export type ReelOverlayControls = {
  layers: OverlayLayerDraft[];
  /** Glass HUD charts relative to person matte */
  chartsDepth: OverlayDepth;
  /** UI device PiP relative to person matte */
  uiDeviceDepth: OverlayDepth;
  /** CSS-ish plate grade (1 = unchanged); used when plateGradeMode is static */
  plateBrightness: number;
  plateContrast: number;
  plateFilter?: string;
  bodyFilter?: string;
  /** Override static sliders with animated / angle-driven grade */
  plateGradeMode: PlateGradeMode;
  /** Pull-up rep counter + phase chip */
  repHud?: RepHudControls;
  matte: MatteBind | null;
  /** Snapshot-only: force finished traces/charts for PNG */
  snapshotFinishedTrace?: boolean;
  snapshotFinishedCharts?: boolean;
};

export const OVERLAY_LAYER_IDS: OverlayLayerId[] = [
  "skeleton-overlay",
  "mobility-geometry",
  "joint-angles",
  "joint-angle-trace",
];

export const OVERLAY_LAYER_LABELS: Record<OverlayLayerId, string> = {
  "skeleton-overlay": "Skeleton",
  "mobility-geometry": "Mobility / geometry",
  "joint-angles": "Joint angle chips",
  "joint-angle-trace": "Joint angle trace",
};

const DEFAULT_DEPTH: Record<OverlayLayerId, OverlayDepth> = {
  "skeleton-overlay": "front",
  "mobility-geometry": "behind",
  "joint-angles": "front",
  "joint-angle-trace": "behind",
};

/** Open Move defaults + remotion-visible stroke colors on dark plate. */
export const JOINT_ANGLE_TRACE_DEFAULTS: Record<string, unknown> = {
  safeZoneEnabled: true,
  jointAngleChartJointA: "left_knee",
  jointAngleChartJointB: "right_knee",
  jointAngleChartColorA: "#5CE1FF",
  jointAngleChartColorB: "#FFB020",
  jointAngleChartSecondSeries: true,
  jointAngleChartLineStyleA: "solid",
  jointAngleChartLineStyleB: "solid",
  jointAngleChartLineThickness: 3,
  jointAngleChartInterpolateGaps: true,
  jointAngleChartMaxInterpGapFrames: 20,
  jointAngleChartVerticalOffset: 0.5,
  jointAngleChartHeight: 0.25,
};

function effectFromVc(
  vc: VisualOverlayPreset | null | undefined,
  id: OverlayLayerId
): OverlayEffectConfig | null {
  return vc?.effects?.find((e) => e.id === id) ?? null;
}

/** Seed local draft from activity visualConfig (depth defaults for remotion). */
export function hydrateOverlayControls(
  vc: VisualOverlayPreset | null | undefined,
  matte: MatteBind | null = null
): ReelOverlayControls {
  const layers: OverlayLayerDraft[] = OVERLAY_LAYER_IDS.map((id) => {
    const fx = effectFromVc(vc, id);
    const baseConfig =
      id === "joint-angle-trace"
        ? { ...JOINT_ANGLE_TRACE_DEFAULTS, ...(fx?.config ?? {}) }
        : { ...(fx?.config ?? {}) };
    return {
      id,
      enabled: fx?.enabled === true,
      depth: DEFAULT_DEPTH[id],
      traceMode: "realtime" as TraceMode,
      verticalOffset:
        typeof baseConfig.jointAngleChartVerticalOffset === "number"
          ? (baseConfig.jointAngleChartVerticalOffset as number)
          : 0.5,
      config: baseConfig,
    };
  });
  // If no visualConfig effects, keep skeleton on as Remotion default
  if (!vc?.effects?.length) {
    const sk = layers.find((l) => l.id === "skeleton-overlay");
    if (sk) sk.enabled = true;
  }
  return {
    layers,
    chartsDepth: "behind",
    uiDeviceDepth: "front",
    plateBrightness: 1,
    plateContrast: 1,
    plateGradeMode: "static",
    repHud: { ...DEFAULT_REP_HUD },
    matte,
  };
}

export function defaultOverlayControls(): ReelOverlayControls {
  return hydrateOverlayControls(null, null);
}

/** Merge draft into a visualConfig-shaped preset for the shared painter. */
export function overlayDraftToVisualConfig(
  controls: ReelOverlayControls,
  base: VisualOverlayPreset | null | undefined,
  opts?: { finishedTrace?: boolean }
): VisualOverlayPreset {
  const finished = opts?.finishedTrace === true;
  const effects: OverlayEffectConfig[] = controls.layers.map((layer, i) => {
    const config: Record<string, unknown> =
      layer.id === "joint-angle-trace"
        ? {
            ...JOINT_ANGLE_TRACE_DEFAULTS,
            ...layer.config,
            depth: layer.depth,
            showJointAngleChart: layer.enabled,
          }
        : {
            ...layer.config,
            depth: layer.depth,
          };
    if (layer.id === "joint-angle-trace") {
      if (typeof layer.verticalOffset === "number") {
        config.jointAngleChartVerticalOffset = layer.verticalOffset;
      }
      if (finished || layer.traceMode === "finished") {
        config.jointAngleChartForceFinished = true;
      }
    }
    return {
      id: layer.id,
      enabled: layer.enabled,
      order: i * 10,
      config,
    };
  });
  return {
    version: base?.version ?? 1,
    updatedAt: base?.updatedAt ?? new Date().toISOString(),
    effects,
  };
}

export function layersForPass(
  controls: ReelOverlayControls,
  pass: OverlayDepth
): OverlayLayerDraft[] {
  return controls.layers.filter((l) => l.enabled && l.depth === pass);
}
