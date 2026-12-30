import React, { useMemo } from "react";
import { AbsoluteFill, interpolate, useVideoConfig } from "remotion";
import {
  buildRepPhaseTimeline,
  repStateAt,
  seriesIndexForFrame,
  type RepPhase,
} from "../helpers/repPhase";
import type { AngleSeries } from "../types";

export type RepHudControls = {
  enabled: boolean;
  showCounter: boolean;
  showPhase: boolean;
  /** Normalized center X / top Y of the counter stack. */
  x: number;
  y: number;
  /** Size multiplier (1 = counter 168px). */
  scale?: number;
};

export const DEFAULT_REP_HUD: RepHudControls = {
  enabled: false,
  showCounter: true,
  showPhase: true,
  x: 0.5,
  y: 0.07,
  scale: 1,
};

const PHASE_COLOR: Record<RepPhase, string> = {
  HANG: "#E4E4E7",
  PULL: "#5CE1FF",
  TOP: "#5CFF8A",
  LOWER: "#FFB020",
};

type Props = {
  angles: AngleSeries | null | undefined;
  frameIntervalSec?: number | null;
  localFrame: number;
  durationInFrames: number;
  controls: RepHudControls;
  opacity?: number;
};

/** Rep counter + phase chip from elbow angles. Solid fills (no backdrop-filter) so web export matches preview. */
export const RepPhaseHud: React.FC<Props> = ({
  angles,
  frameIntervalSec,
  localFrame,
  durationInFrames,
  controls,
  opacity = 1,
}) => {
  const { fps } = useVideoConfig();
  const timeline = useMemo(
    () =>
      buildRepPhaseTimeline(angles, {
        frameIntervalSec,
        durationSec: durationInFrames / fps,
      }),
    [angles, frameIntervalSec, durationInFrames, fps]
  );
  if (!controls.enabled || !timeline) return null;

  const idx = seriesIndexForFrame(localFrame, durationInFrames, timeline.length);
  const st = repStateAt(timeline, idx);
  const framesSinceRep =
    st.samplesSinceRep == null
      ? null
      : (st.samplesSinceRep * timeline.intervalSec) * fps;
  const pop =
    framesSinceRep == null
      ? 1
      : interpolate(framesSinceRep, [0, 4, 12], [1.35, 1.35, 1], {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        });
  const color = PHASE_COLOR[st.phase];

  return (
    <AbsoluteFill style={{ pointerEvents: "none", opacity }}>
      <div
        style={{
          position: "absolute",
          left: `${controls.x * 100}%`,
          top: `${controls.y * 100}%`,
          transform: `translateX(-50%) scale(${controls.scale ?? 1})`,
          transformOrigin: "50% 0%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 14,
          fontFamily: "system-ui, -apple-system, sans-serif",
          color: "#fff",
          textShadow: "0 2px 12px rgba(0,0,0,0.55)",
        }}
      >
        {controls.showCounter ? (
          <div style={{ textAlign: "center", lineHeight: 1 }}>
            <div
              style={{
                fontSize: 168,
                fontWeight: 800,
                fontVariantNumeric: "tabular-nums",
                transform: `scale(${pop})`,
                transformOrigin: "50% 60%",
              }}
            >
              {st.count}
            </div>
            <div
              style={{
                marginTop: 4,
                fontSize: 30,
                fontWeight: 700,
                letterSpacing: 8,
                opacity: 0.85,
              }}
            >
              REPS
            </div>
          </div>
        ) : null}
        {controls.showPhase ? (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 14,
              padding: "10px 26px",
              borderRadius: 999,
              background: "rgba(10,10,14,0.62)",
              border: `2px solid ${color}`,
              fontSize: 34,
              fontWeight: 700,
              letterSpacing: 4,
              textShadow: "none",
            }}
          >
            <span
              style={{
                width: 14,
                height: 14,
                borderRadius: 999,
                background: color,
                display: "inline-block",
              }}
            />
            <span style={{ color }}>{st.phase}</span>
          </div>
        ) : null}
      </div>
    </AbsoluteFill>
  );
};
