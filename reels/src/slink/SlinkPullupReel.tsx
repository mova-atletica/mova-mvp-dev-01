import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AbsoluteFill,
  Easing,
  Html5Audio,
  Img,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { AngleSeriesChart } from "../chart/AngleSeriesChart";
import { copyFrameToCanvas } from "../helpers/plateFrameCanvas";
import { plateFilterCss, resolvePlateGrade } from "../helpers/plateGrade";
import {
  overlayDraftToVisualConfig,
  type ReelOverlayControls,
} from "../overlayControls";
import { PersonMatteLayer } from "../overlay/PersonMatteLayer";
import {
  PoseOverlayCanvas,
  type PoseOverlayPaintApi,
} from "../overlay/PoseOverlayCanvas";
import type {
  AngleSeries,
  JointAngleChart,
  PoseFrame,
  VisualOverlayPreset,
} from "../types";
import { COMP_HEIGHT, COMP_WIDTH } from "../types";
import { clampPlateIndex, plateFrameFile } from "./plateSeq";
import {
  beatFrame,
  beatToFrame,
  CUTS,
  GRID_CELLS,
  GRID_COLS,
  gridCellAppearFrame,
  gridCellsVisible,
  phaseAt,
  playingCellPlateIndex,
  SLINK_DURATION_FRAMES,
  snareFrame,
  syncedPlateIndex,
} from "./timeline";

export type SlinkPullupReelProps = {
  plateFramesDir: string;
  plateCount: number;
  /**
   * Plate/pose frame where elbows are closed (chin over bar).
   * Synced to the snare each bar.
   */
  chinPlateFrame: number;
  /** Native frames between chin hits (~61–62 for Riverside). */
  naturalRepFrames: number;
  audioSrc: string;
  poses: PoseFrame[];
  angles: AngleSeries;
  poseTimestamps?: number[] | null;
  frameIntervalSec?: number | null;
  playbackPixelSize?: { width: number; height: number } | null;
  visualConfig?: VisualOverlayPreset | null;
  overlayControls?: ReelOverlayControls | null;
  charts: JointAngleChart[];
  matte: {
    activityId: string;
    fps: number;
    frameCount: number;
    enabled: boolean;
    httpBase?: string | null;
  };
};

const GAP = 8;

function cellRect(i: number) {
  const col = i % GRID_COLS;
  const row = Math.floor(i / GRID_COLS);
  const w = (COMP_WIDTH - GAP * (GRID_COLS + 1)) / GRID_COLS;
  const h = (COMP_HEIGHT - GAP * (GRID_COLS + 1)) / GRID_COLS;
  return {
    left: GAP + col * (w + GAP),
    top: GAP + row * (h + GAP),
    width: w,
    height: h,
  };
}

/**
 * Riverside × Slink: continuous plate, chin→snare sync, clean (no pulse spam).
 */
export const SlinkPullupReel: React.FC<SlinkPullupReelProps> = (props) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const phase = phaseAt(frame);

  const plateIndex = syncedPlateIndex({
    frame,
    chinPlateFrame: props.chinPlateFrame,
    naturalRepFrames: props.naturalRepFrames,
    plateCount: props.plateCount,
  });
  const plateUrl = plateFrameFile(props.plateFramesDir, plateIndex);

  // Skeleton / charts / matte all share the plate clock.
  const overlayLocalFrame = Math.min(
    plateIndex,
    Math.max(0, (props.poses.length || props.plateCount) - 1)
  );

  const grade = resolvePlateGrade({
    mode: "rightElbow",
    localFrame: plateIndex,
    durationInFrames: Math.max(1, props.naturalRepFrames),
    staticBrightness: 1,
    staticContrast: 1,
    rightElbowAngles: props.angles.rightElbowAngles,
  });
  const plateFilter = plateFilterCss(grade.brightness, grade.contrast);

  const plateBgOpacity = interpolate(
    frame,
    [beatFrame("shrinkStart"), beatFrame("shrinkEnd")],
    [1, 0],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const hudSpring = spring({
    frame,
    fps,
    config: { damping: 16, stiffness: 140, mass: 0.6 },
    durationInFrames: Math.max(1, beatToFrame(1)),
  });
  const hudScale = interpolate(hudSpring, [0, 1], [0.92, 1]);
  const hudOpacity = interpolate(hudSpring, [0, 1], [0, 1]);

  const shrinkT = interpolate(
    frame,
    [beatFrame("shrinkStart"), beatFrame("shrinkEnd")],
    [0, 1],
    {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.inOut(Easing.cubic),
    }
  );
  const tl = cellRect(0);
  const stageScale = interpolate(shrinkT, [0, 1], [1, tl.width / COMP_WIDTH]);
  const stageTX = interpolate(shrinkT, [0, 1], [0, tl.left]);
  const stageTY = interpolate(shrinkT, [0, 1], [0, tl.top]);
  const stageOpacity = frame >= beatFrame("gridStart") ? 0 : 1;

  const ghostOp = (slot: 0 | 1) => {
    const appear = snareFrame(CUTS.ghostBarStart + slot);
    return interpolate(
      frame,
      [appear, appear + 3, beatFrame("shrinkEnd")],
      [0, 0.55, 0],
      { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
    );
  };

  const cellsOn = gridCellsVisible(frame);
  const inGrid =
    phase === "grid" || phase === "gridHold" || phase === "sting";

  const plateCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [plateRevision, setPlateRevision] = useState(0);
  const overlayBehindRef = useRef<PoseOverlayPaintApi | null>(null);
  const overlayFrontRef = useRef<PoseOverlayPaintApi | null>(null);
  const personApiRef = useRef<{ paint: () => boolean } | null>(null);
  const chartGlassSourceRef = useRef<CanvasImageSource | null>(null);
  const chartPaintRegisterRef = useRef<Set<() => void>>(new Set());
  const chipGlassSourceRef = useRef<CanvasImageSource | null>(null);

  const visualConfig = useMemo(() => {
    if (!props.overlayControls) return props.visualConfig ?? null;
    return overlayDraftToVisualConfig(
      props.overlayControls,
      props.visualConfig
    );
  }, [props.overlayControls, props.visualConfig]);

  const samplePlate = useCallback((img: CanvasImageSource) => {
    const sample = copyFrameToCanvas(plateCanvasRef, img);
    if (!sample) return;
    chipGlassSourceRef.current = sample;
    overlayBehindRef.current?.paint(sample);
    overlayFrontRef.current?.paint(sample);
    personApiRef.current?.paint();
    setPlateRevision((n) => n + 1);
  }, []);

  useLayoutEffect(() => {
    if (frame >= beatFrame("gridStart")) return;
    const img = new Image();
    img.onload = () => samplePlate(img);
    img.src = plateUrl;
  }, [frame, plateUrl, samplePlate]);

  const hasPoses = props.poses.length > 0;
  const overlayOpacity = interpolate(
    frame,
    [0, beatToFrame(1)],
    [0, 1],
    { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
  );

  const showMatte = props.matte.enabled && props.matte.frameCount > 0;
  const showOverlays = frame < beatFrame("gridStart");
  const showGhosts = phase === "ghosts" || phase === "shrink";

  const ghostDelays = [0, 1].map((s) =>
    Math.round(props.naturalRepFrames * (0.25 + s * 0.35))
  );

  return (
    <AbsoluteFill style={{ backgroundColor: "#050506" }}>
      <Html5Audio src={staticFile(props.audioSrc)} />

      <AbsoluteFill
        style={{
          opacity: stageOpacity,
          transform: `translate(${stageTX}px, ${stageTY}px) scale(${stageScale})`,
          transformOrigin: "0 0",
        }}
      >
        <AbsoluteFill style={{ opacity: plateBgOpacity }}>
          <Img
            src={plateUrl}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
              filter: plateFilter || undefined,
            }}
          />
        </AbsoluteFill>

        {showGhosts
          ? ghostDelays.map((delay, i) => {
              const gIdx = clampPlateIndex(plateIndex - delay, props.plateCount);
              const op = ghostOp(i as 0 | 1);
              if (op < 0.03) return null;
              return (
                <AbsoluteFill
                  key={`ghost-${i}`}
                  style={{
                    opacity: op,
                    mixBlendMode: "screen",
                    transform: `translate(${(i - 1.5) * 18}px, ${i * 10}px) scale(${1.01 + i * 0.012})`,
                    filter: "brightness(1.15) contrast(1.2)",
                  }}
                >
                  <Img
                    src={plateFrameFile(props.plateFramesDir, gIdx)}
                    style={{
                      width: "100%",
                      height: "100%",
                      objectFit: "cover",
                    }}
                  />
                </AbsoluteFill>
              );
            })
          : null}

        {showOverlays && hasPoses ? (
          <PoseOverlayCanvas
            poses={props.poses}
            localFrame={overlayLocalFrame}
            durationInFrames={SLINK_DURATION_FRAMES}
            visualConfig={visualConfig}
            poseTimestamps={props.poseTimestamps}
            frameIntervalSec={props.frameIntervalSec}
            playbackPixelSize={props.playbackPixelSize}
            opacity={overlayOpacity}
            chipGlassSourceRef={chipGlassSourceRef}
            paintApiRef={overlayBehindRef}
            layerPass="behind"
            layerIds={["joint-angle-trace", "mobility-geometry"]}
          />
        ) : null}

        {showOverlays ? (
          <AbsoluteFill
            style={{
              opacity: hudOpacity,
              transform: `scale(${hudScale})`,
              transformOrigin: "50% 18%",
            }}
          >
            {props.charts.map((chart, i) => (
              <AngleSeriesChart
                key={`${chart.joint}-${i}`}
                angles={props.angles}
                joint={chart.joint}
                localFrame={overlayLocalFrame}
                durationInFrames={Math.max(
                  overlayLocalFrame + 1,
                  beatFrame("ghostBarEnd")
                )}
                x={chart.x ?? (i === 0 ? 0.55 : 0.14)}
                y={chart.y ?? (i === 0 ? 0.15 : 0.28)}
                width={0.29}
                height={0.07}
                glassOpacity={0.25}
                glassBlur={5}
                chartGlassTone="dark"
                lineColor={chart.lineColor ?? "#00ff00"}
                glassSourceRef={chartGlassSourceRef}
                paintRegisterRef={chartPaintRegisterRef}
              />
            ))}
          </AbsoluteFill>
        ) : null}

        {showOverlays && showMatte ? (
          <PersonMatteLayer
            activityId={props.matte.activityId}
            matteFps={props.matte.fps}
            frameCount={props.matte.frameCount}
            localFrame={plateIndex}
            httpBase={props.matte.httpBase}
            plateCanvasRef={plateCanvasRef}
            plateRevision={plateRevision}
            paintApiRef={personApiRef}
          />
        ) : null}

        {showOverlays && hasPoses ? (
          <PoseOverlayCanvas
            poses={props.poses}
            localFrame={overlayLocalFrame}
            durationInFrames={SLINK_DURATION_FRAMES}
            visualConfig={visualConfig}
            poseTimestamps={props.poseTimestamps}
            frameIntervalSec={props.frameIntervalSec}
            playbackPixelSize={props.playbackPixelSize}
            opacity={overlayOpacity}
            chipGlassSourceRef={chipGlassSourceRef}
            paintApiRef={overlayFrontRef}
            layerPass="front"
            layerIds={["skeleton-overlay", "joint-angles"]}
          />
        ) : null}
      </AbsoluteFill>

      {inGrid
        ? Array.from({ length: GRID_CELLS }, (_, i) => {
            if (i >= cellsOn) return null;
            const rect = cellRect(i);
            const gIdx = playingCellPlateIndex({
              frame,
              cellIndex: i,
              chinPlateFrame: props.chinPlateFrame,
              plateCount: props.plateCount,
              naturalRepFrames: props.naturalRepFrames,
            });
            const appearF = gridCellAppearFrame(i);
            const justAppeared = frame >= appearF && frame < appearF + 3;

            return (
              <div
                key={`cell-${i}`}
                style={{
                  position: "absolute",
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                  overflow: "hidden",
                  borderRadius: 6,
                  boxShadow: justAppeared
                    ? "0 0 0 1.5px rgba(0,255,120,0.55)"
                    : "0 0 0 1px rgba(0,255,120,0.2)",
                  zIndex: 10,
                }}
              >
                <Img
                  src={plateFrameFile(props.plateFramesDir, gIdx)}
                  style={{
                    width: "100%",
                    height: "100%",
                    objectFit: "cover",
                    filter: "brightness(0.92) contrast(1.15)",
                  }}
                />
              </div>
            );
          })
        : null}

      {/* Single soft sting flash — no beat pulsing */}
      {phase === "sting" ? (
        <AbsoluteFill
          style={{
            backgroundColor: "#fff",
            opacity: interpolate(
              frame,
              [beatFrame("sting"), beatFrame("sting") + 6, SLINK_DURATION_FRAMES - 1],
              [0.35, 0.08, 0],
              { extrapolateLeft: "clamp", extrapolateRight: "clamp" }
            ),
            pointerEvents: "none",
          }}
        />
      ) : null}
    </AbsoluteFill>
  );
};
