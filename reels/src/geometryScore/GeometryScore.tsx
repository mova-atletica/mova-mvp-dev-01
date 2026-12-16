import React, { useMemo } from "react";
import {
  AbsoluteFill,
  Img,
  interpolate,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type {
  GeometryScoreHud,
  GeometryScoreSound,
  ScorePrimitive,
  SonifyHit,
} from "../../../src/lib/geometryScore/types";
import { KEY_ROOT_LABELS } from "../../../src/lib/geometryScore/types";
import { hitsAtScrub, midiToNoteName } from "../../../src/lib/geometryScore/sonify";

export const GEOMETRY_SCORE_WIDTH = 1080;
export const GEOMETRY_SCORE_HEIGHT = 1920;

export type GeometryScoreProps = {
  plateUrl: string;
  primitives: ScorePrimitive[];
  sound: GeometryScoreSound;
  hud: GeometryScoreHud;
  /** Optional override; default from sound.scrubDurationSec * fps */
  durationInFrames?: number;
};

function glassStyle(): React.CSSProperties {
  return {
    backgroundColor: "rgba(18, 20, 21, 0.28)",
    border: "1px solid rgba(255,255,255,0.22)",
    boxShadow:
      "0 12px 40px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.32)",
    backdropFilter: "blur(32px) saturate(1.45)",
    WebkitBackdropFilter: "blur(32px) saturate(1.45)",
    borderRadius: 12,
    color: "rgba(255,255,255,0.95)",
    fontFamily:
      'var(--font-roboto-mono), "Roboto Mono", ui-monospace, monospace',
  };
}

function PrimitiveSvg({
  primitives,
  w,
  h,
}: {
  primitives: ScorePrimitive[];
  w: number;
  h: number;
}) {
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{ position: "absolute", inset: 0 }}
    >
      {primitives.map((p) => {
        if (p.kind === "segment") {
          return (
            <line
              key={p.id}
              x1={p.a.x * w}
              y1={p.a.y * h}
              x2={p.b.x * w}
              y2={p.b.y * h}
              stroke={p.color}
              strokeWidth={2.5}
              strokeLinecap="round"
            />
          );
        }
        const d = p.points
          .map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x * w} ${pt.y * h}`)
          .join(" ");
        return (
          <path
            key={p.id}
            d={d}
            fill="none"
            stroke={p.color}
            strokeWidth={2.5}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        );
      })}
    </svg>
  );
}

function PlayheadDots({
  t,
  hits,
  w,
  h,
}: {
  t: number;
  hits: SonifyHit[];
  w: number;
  h: number;
}) {
  const x = t * w;
  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{ position: "absolute", inset: 0, pointerEvents: "none" }}
    >
      <line
        x1={x}
        y1={0}
        x2={x}
        y2={h}
        stroke="rgba(255,255,255,0.5)"
        strokeWidth={1.5}
        strokeDasharray="6 8"
      />
      {hits.map((hit, i) => (
        <circle
          key={`${hit.primitiveId}-${i}`}
          cx={x}
          cy={hit.y * h}
          r={7}
          fill={
            hit.transient
              ? "rgba(255,200,120,0.95)"
              : "rgba(120,220,176,0.95)"
          }
          stroke="rgba(0,0,0,0.35)"
          strokeWidth={1}
        />
      ))}
    </svg>
  );
}

export const GeometryScore: React.FC<GeometryScoreProps> = ({
  plateUrl,
  primitives,
  sound,
  hud,
}) => {
  const frame = useCurrentFrame();
  const { fps, width, height, durationInFrames } = useVideoConfig();
  const t = interpolate(frame, [0, Math.max(1, durationInFrames - 1)], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });

  const hits = useMemo(
    () => hitsAtScrub(primitives, t, sound),
    [primitives, t, sound]
  );

  const noteLabels = [...new Set(hits.map((h) => h.noteName))];
  const root = KEY_ROOT_LABELS[((sound.keyRoot % 12) + 12) % 12] ?? "C";
  const keyText = `${root} ${sound.scale}`;
  const scrubText = `${Math.round(t * 100)}% · ${(t * sound.scrubDurationSec).toFixed(1)}s`;

  // silence unused import path for note name helper in props edge cases
  void midiToNoteName;

  return (
    <AbsoluteFill style={{ backgroundColor: "#0a0a0a" }}>
      {plateUrl ? (
        <Img
          src={plateUrl}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
            backgroundColor: "#111",
          }}
        />
      ) : (
        <AbsoluteFill
          style={{
            alignItems: "center",
            justifyContent: "center",
            color: "rgba(255,255,255,0.4)",
            fontFamily: "monospace",
          }}
        >
          No plate
        </AbsoluteFill>
      )}

      <PrimitiveSvg primitives={primitives} w={width} h={height} />
      <PlayheadDots t={t} hits={hits} w={width} h={height} />

      <div
        style={{
          position: "absolute",
          left: 40,
          right: 40,
          bottom: 56,
          display: "flex",
          gap: 12,
          flexWrap: "wrap",
          alignItems: "flex-end",
        }}
      >
        {hud.showKey && (
          <div style={{ ...glassStyle(), padding: "10px 14px", fontSize: 18 }}>
            {keyText}
          </div>
        )}
        {hud.showScrubReadout && (
          <div style={{ ...glassStyle(), padding: "10px 14px", fontSize: 18 }}>
            {scrubText}
          </div>
        )}
        {hud.showNotes && (
          <div
            style={{
              ...glassStyle(),
              padding: "10px 14px",
              fontSize: 18,
              minWidth: 120,
            }}
          >
            {noteLabels.length ? noteLabels.join(" · ") : "—"}
          </div>
        )}
      </div>

      {/* fps stamp unused visually but keeps config wired */}
      <span style={{ display: "none" }}>{fps}</span>
    </AbsoluteFill>
  );
};

export function geometryScoreDurationFrames(
  scrubDurationSec: number,
  fps = 30
): number {
  return Math.max(1, Math.round(scrubDurationSec * fps));
}
