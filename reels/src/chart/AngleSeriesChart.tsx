import React, { useCallback, useLayoutEffect, useRef } from "react";
import {
  AbsoluteFill,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { drawGlassBackground } from "../../../src/lib/canvasGlassChip";
import type { AngleJointKey, AngleSeries, ChartGlassTone } from "../types";
import { CHART_GLASS_TINT } from "../types";

const JOINT_LABELS: Partial<Record<AngleJointKey, string>> = {
  leftKneeAngles: "L Knee",
  rightKneeAngles: "R Knee",
  leftHipAngles: "L Hip",
  rightHipAngles: "R Hip",
  leftElbowAngles: "L Elbow",
  rightElbowAngles: "R Elbow",
  leftShoulderAbdAngles: "L Shoulder",
  rightShoulderAbdAngles: "R Shoulder",
  trunkAngles: "Trunk",
};

/** Card chrome (matches previous HTML padding / label band). */
const CARD_PAD = 14;
const LABEL_BAND = 26;
/** Plot inset as fraction of plot box (was PAD=6 in square SVG viewBox + none). */
const PLOT_PAD_FRAC = 0.06;
const RADIUS = 16;

type Props = {
  angles: AngleSeries;
  joint: AngleJointKey;
  localFrame: number;
  durationInFrames: number;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  glassOpacity?: number;
  glassBlur?: number;
  chartGlassTone?: ChartGlassTone;
  /** Series stroke; falls back to tone default. */
  lineColor?: string;
  /** Composition-sized plate+overlay composite for frost sampling. */
  glassSourceRef?: React.MutableRefObject<CanvasImageSource | null>;
  /** Parent registers paint callbacks so multi-chart glass stays in sync. */
  paintRegisterRef?: React.MutableRefObject<Set<() => void>>;
  /** Card title override. */
  label?: string;
  /** Show live degree readout (default true). */
  showValue?: boolean;
  /** Monospace label. */
  mono?: boolean;
};

/**
 * Glass + series line are both canvas so renderMediaOnWeb (software composer)
 * matches Player / PNG. SVG paths were horizontally squashed on MP4 export.
 */
export const AngleSeriesChart: React.FC<Props> = ({
  angles,
  joint,
  localFrame,
  durationInFrames,
  x = 0.08,
  y = 0.15,
  width = 0.42,
  height = 0.18,
  glassOpacity = 0,
  glassBlur = 5,
  chartGlassTone = "dark",
  lineColor,
  glassSourceRef,
  paintRegisterRef,
  label: labelOverride,
  showValue = true,
  mono = false,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { width: compW, height: compH } = useVideoConfig();

  const tint = CHART_GLASS_TINT[chartGlassTone] ?? CHART_GLASS_TINT.dark;
  const isLight = chartGlassTone === "light";
  const textColor = isLight ? "#111118" : "#f4f4f5";
  const strokeColor =
    lineColor?.trim() ||
    (isLight ? "rgba(20, 120, 90, 0.95)" : "rgba(120, 220, 180, 0.95)");

  const series = angles[joint] ?? [];
  const reveal = Math.max(
    1,
    Math.floor(
      interpolate(
        localFrame,
        [0, Math.max(1, durationInFrames - 1)],
        [1, series.length],
        {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
        }
      )
    )
  );

  const paintChart = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = compW;
    canvas.height = compH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, compW, compH);

    const boxX = x * compW;
    const boxY = y * compH;
    const boxW = width * compW;
    const boxH = height * compH;

    drawGlassBackground(
      ctx,
      glassSourceRef?.current ?? null,
      boxX,
      boxY,
      boxW,
      boxH,
      RADIUS,
      glassBlur,
      tint,
      Math.min(0.85, Math.max(0.12, glassOpacity * 2.2)),
      1
    );

    const contentX = boxX + CARD_PAD;
    const contentY = boxY + CARD_PAD;
    const contentW = Math.max(1, boxW - CARD_PAD * 2);
    const contentH = Math.max(1, boxH - CARD_PAD * 2);
    const plotX = contentX;
    const plotY = contentY + LABEL_BAND;
    const plotW = contentW;
    const plotH = Math.max(1, contentH - LABEL_BAND);

    const padX = plotW * PLOT_PAD_FRAC;
    const padY = plotH * PLOT_PAD_FRAC;
    const innerW = plotW - padX * 2;
    const innerH = plotH - padY * 2;

    // Stretch revealed samples across the full plot width. Fixed full-timeline
    // X left a tiny stub on the left until late in the reel (looked "compressed"
    // in MP4 vs finished PNG / scrubbed preview).
    const xDenom = Math.max(1, reveal - 1);

    const slice = series.slice(0, reveal);
    const valid: { v: number; i: number }[] = [];
    for (let i = 0; i < slice.length; i++) {
      const v = slice[i];
      if (v != null && Number.isFinite(v)) valid.push({ v, i });
    }
    if (valid.length < 2) return;

    ctx.save();
    ctx.beginPath();
    roundClip(ctx, boxX, boxY, boxW, boxH, RADIUS);
    ctx.clip();

    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(2, Math.round(compW / 480));
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let i = 0; i < valid.length; i++) {
      const p = valid[i];
      const px = plotX + padX + (p.i / xDenom) * innerW;
      const clamped = Math.max(0, Math.min(180, p.v));
      const py = plotY + padY + innerH - (clamped / 180) * innerH;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }, [
    compW,
    compH,
    x,
    y,
    width,
    height,
    glassSourceRef,
    glassBlur,
    tint,
    glassOpacity,
    series,
    reveal,
    strokeColor,
  ]);

  useLayoutEffect(() => {
    paintChart();
  }, [paintChart, localFrame]);

  useLayoutEffect(() => {
    const set = paintRegisterRef?.current;
    if (!set) return;
    set.add(paintChart);
    return () => {
      set.delete(paintChart);
    };
  }, [paintChart, paintRegisterRef]);

  const label =
    labelOverride ?? JOINT_LABELS[joint] ?? joint.replace("Angles", "");
  const latest = series[Math.min(reveal - 1, series.length - 1)];
  const latestLabel =
    latest != null && Number.isFinite(latest) ? `${Math.round(latest)}°` : "—";

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <canvas
        ref={canvasRef}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          display: "block",
        }}
      />
      <div
        style={{
          position: "absolute",
          left: `${x * 100}%`,
          top: `${y * 100}%`,
          width: `${width * 100}%`,
          height: `${height * 100}%`,
          borderRadius: RADIUS,
          padding: CARD_PAD,
          background: "transparent",
          display: "flex",
          flexDirection: "column",
          gap: 8,
          fontFamily: mono
            ? "'Roboto Mono', ui-monospace, 'SF Mono', Menlo, monospace"
            : "system-ui, -apple-system, sans-serif",
          color: textColor,
          overflow: "hidden",
        }}
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "baseline",
            fontSize: 18,
            fontWeight: 600,
            letterSpacing: 0.2,
            flexShrink: 0,
          }}
        >
          <span>{label}</span>
          {showValue ? (
            <span style={{ fontVariantNumeric: "tabular-nums", opacity: 0.9 }}>
              {latestLabel}
            </span>
          ) : null}
        </div>
      </div>
    </AbsoluteFill>
  );
};

function roundClip(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

export const AngleSeriesChartFromFrame: React.FC<
  Omit<Props, "localFrame"> & { localFrame?: number }
> = (props) => {
  const frame = useCurrentFrame();
  return <AngleSeriesChart {...props} localFrame={props.localFrame ?? frame} />;
};
