import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  Easing,
  interpolate,
  Series,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
  type OnVideoFrame,
} from "remotion";
import { AngleSeriesChart } from "./chart/AngleSeriesChart";
import { RepPhaseHud } from "./hud/RepPhaseHud";
import { buildGlassComposite, copyFrameToCanvas } from "./helpers/plateFrameCanvas";
import { computeEntryAnim, computeChartEntryAnim } from "./helpers/entryAnim";
import { useBlobMediaUrl } from "./helpers/useBlobMediaUrl";
import {
  PoseOverlayCanvas,
  type PoseOverlayPaintApi,
} from "./overlay/PoseOverlayCanvas";
import { PersonMatteLayer } from "./overlay/PersonMatteLayer";
import {
  overlayDraftToVisualConfig,
  type ReelOverlayControls,
} from "./overlayControls";
import type {
  ChartGlassTone,
  JointAngleChart,
  ProductInUseProps,
  ProductOverlayControls,
  ResolvedSegment,
} from "./types";
import {
  DEFAULT_CHART_H,
  DEFAULT_CHART_W,
  DEFAULT_CHART_X,
  DEFAULT_CHART_Y,
  normalizeJointCharts,
  resolveChartLayout,
} from "./types";
import {
  plateFilterCss,
  resolvePlateGrade,
} from "./helpers/plateGrade";
import { CoverVideo } from "./ui/CoverVideo";
import { CtaOverlay } from "./ui/CtaOverlay";
import { GlassDeviceFrame } from "./ui/GlassDeviceFrame";

const DEVICE_BASE_W = 420;
const DEVICE_BASE_H = 760;

type ChartHudKnobs = {
  chartGlassTone: ChartGlassTone;
  glassOpacity: number;
  glassBlur: number;
  chartX: number;
  chartY: number;
  chartWidth: number;
  chartHeight: number;
  defaultFadeStartFrame: number;
  defaultFadeDurationFrames: number;
};

function activeCharts(segment: ResolvedSegment): JointAngleChart[] {
  return normalizeJointCharts(segment.charts, segment.chart ?? null).filter(
    (c) => segment.angles && Array.isArray(segment.angles[c.joint])
  );
}

function asReelControls(
  controls: ProductOverlayControls | null | undefined
): ReelOverlayControls | null {
  if (!controls) return null;
  return controls as ReelOverlayControls;
}

function layerIdsForPass(
  controls: ReelOverlayControls | null,
  pass: "behind" | "front"
): string[] | null {
  if (!controls) return null;
  return controls.layers
    .filter((l) => l.enabled && l.depth === pass)
    .map((l) => l.id);
}

function SegmentLayer({
  segment,
  localFrame,
  compositionFrame,
  overlayOpacity,
  glass,
  overlayControls,
  uiNode,
  ctaNode,
}: {
  segment: ResolvedSegment;
  localFrame: number;
  compositionFrame: number;
  overlayOpacity: number;
  glass: ChartHudKnobs;
  overlayControls: ReelOverlayControls | null;
  uiNode: React.ReactNode;
  ctaNode: React.ReactNode;
}) {
  const { width: compW, height: compH } = useVideoConfig();
  const resolvedPlateUrl = useMemo(() => {
    const src = segment.plateUrl?.trim() || "";
    if (!src) return "";
    // CLI image-sequence plate (CoverVideo handles staticFile per frame).
    if (src.startsWith("sequence:")) return src;
    if (
      src.startsWith("http://") ||
      src.startsWith("https://") ||
      src.startsWith("blob:") ||
      src.startsWith("data:") ||
      src.startsWith("file:") ||
      src.startsWith("/static-")
    ) {
      return src;
    }
    // Absolute site paths (Next Player) — leave alone.
    if (src.startsWith("/") && !src.startsWith("/static-")) {
      return src;
    }
    // Remotion publicDir assets must go through staticFile() so the
    // webpack static-hash prefix is applied (bare /plate.mp4 404s).
    return staticFile(src.replace(/^\//, ""));
  }, [segment.plateUrl]);
  const { blobUrl: plateBlobUrl, loading: plateBlobLoading } = useBlobMediaUrl(
    resolvedPlateUrl
  );
  const plateSrc = plateBlobUrl || resolvedPlateUrl;
  /** Sample buffer for glass / person matte (from Video onVideoFrame). */
  const plateCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const compositeRef = useRef<HTMLCanvasElement | null>(null);
  const chipGlassSourceRef = useRef<CanvasImageSource | null>(null);
  const chartGlassSourceRef = useRef<CanvasImageSource | null>(null);
  const overlayBehindApiRef = useRef<PoseOverlayPaintApi | null>(null);
  const overlayFrontApiRef = useRef<PoseOverlayPaintApi | null>(null);
  const personApiRef = useRef<{ paint: () => boolean } | null>(null);
  const chartPaintRegisterRef = useRef<Set<() => void>>(new Set());
  const [plateRevision, setPlateRevision] = useState(0);
  const plateReadyHandle = useRef<number | null>(null);
  const plateReadyRef = useRef(false);

  const matte = segment.matte;
  const matteOn = Boolean(
    matte?.enabled && matte.activityId && matte.frameCount > 0
  );

  // Hold export until the plate blob is fetched + first canvas sample lands.
  useLayoutEffect(() => {
    if (!resolvedPlateUrl) return;
    if (plateReadyRef.current) return;
    const handle = delayRender(`plate-ready-${resolvedPlateUrl.slice(-24)}`);
    plateReadyHandle.current = handle;
    const timer = window.setTimeout(() => {
      if (plateReadyHandle.current != null) {
        continueRender(plateReadyHandle.current);
        plateReadyHandle.current = null;
      }
    }, 45_000);
    return () => {
      window.clearTimeout(timer);
      if (plateReadyHandle.current != null) {
        continueRender(plateReadyHandle.current);
        plateReadyHandle.current = null;
      }
    };
  }, [resolvedPlateUrl]);

  useLayoutEffect(() => {
    if (!resolvedPlateUrl || !plateBlobLoading) return;
    const handle = delayRender(`plate-blob-${resolvedPlateUrl.slice(-24)}`);
    return () => continueRender(handle);
  }, [resolvedPlateUrl, plateBlobLoading]);

  const visualConfig = useMemo(() => {
    if (!overlayControls) return segment.visualConfig ?? null;
    const forceFinished =
      overlayControls.snapshotFinishedTrace === true ||
      overlayControls.layers.some(
        (l) => l.id === "joint-angle-trace" && l.traceMode === "finished"
      );
    return overlayDraftToVisualConfig(overlayControls, segment.visualConfig, {
      finishedTrace: forceFinished,
    });
  }, [overlayControls, segment.visualConfig]);

  const behindIds = layerIdsForPass(overlayControls, "behind");
  const frontIds = layerIdsForPass(overlayControls, "front");
  const chartsDepth = overlayControls?.chartsDepth ?? "behind";
  const uiDeviceDepth = overlayControls?.uiDeviceDepth ?? "front";
  const finishedCharts =
    overlayControls?.snapshotFinishedCharts === true
      ? Math.max(0, segment.durationInFrames - 1)
      : null;

  const grade = resolvePlateGrade({
    mode: overlayControls?.plateGradeMode,
    localFrame,
    durationInFrames: segment.durationInFrames,
    staticBrightness: overlayControls?.plateBrightness ?? 1,
    staticContrast: overlayControls?.plateContrast ?? 1,
    rightElbowAngles: segment.angles?.rightElbowAngles,
  });
  const plateFilter =
    overlayControls?.plateFilter ??
    plateFilterCss(grade.brightness, grade.contrast);

  const refreshChartGlass = useCallback(() => {
    const plate = plateCanvasRef.current;
    const overlay =
      overlayFrontApiRef.current?.getCanvas() ??
      overlayBehindApiRef.current?.getCanvas() ??
      null;
    const composite = buildGlassComposite(
      compositeRef,
      plate,
      overlay,
      compW,
      compH
    );
    if (composite) {
      chartGlassSourceRef.current = composite;
      for (const paint of chartPaintRegisterRef.current) {
        paint();
      }
    }
  }, [compW, compH]);

  const applyPlateSample = useCallback(
    (sample: HTMLCanvasElement) => {
      plateCanvasRef.current = sample;
      chipGlassSourceRef.current = sample;
      overlayBehindApiRef.current?.paint(sample);
      overlayFrontApiRef.current?.paint(sample);
      personApiRef.current?.paint();
      setPlateRevision((n) => n + 1);
      if (!plateReadyRef.current && plateReadyHandle.current != null) {
        plateReadyRef.current = true;
        continueRender(plateReadyHandle.current);
        plateReadyHandle.current = null;
      }
      if (!overlayBehindApiRef.current && !overlayFrontApiRef.current) {
        refreshChartGlass();
      }
    },
    [refreshChartGlass]
  );

  // Ungraded sample for matte / HUD glass — plateBrightness/Contrast is CSS on
  // CoverVideo only so the person cutout stays natural while the background grades.
  const onPlateVideoFrame = useCallback<OnVideoFrame>(
    (frame) => {
      const sample = copyFrameToCanvas(plateCanvasRef, frame);
      if (sample) applyPlateSample(sample);
    },
    [applyPlateSample]
  );

  // Local overlay draft can enable layers even when the coarse segment.overlays
  // toggle is off (or when only joint-angle-trace is checked).
  const overlaysWanted = overlayControls
    ? overlayControls.layers.some((l) => l.enabled)
    : segment.overlays === "on";
  const hasPoses =
    overlaysWanted &&
    Array.isArray(segment.poses) &&
    segment.poses.length > 0;

  const charts = activeCharts(segment);
  const layoutDefaults = {
    x: glass.chartX,
    y: glass.chartY,
    height: glass.chartHeight,
    fadeStartFrame: glass.defaultFadeStartFrame,
    fadeDurationFrames: glass.defaultFadeDurationFrames,
    entry: "fade" as const,
  };

  const renderCharts = (pass: "behind" | "front") => {
    if (chartsDepth !== pass) return null;
    return charts.map((chart, i) => {
      const layout = resolveChartLayout(chart, i, layoutDefaults);
      const anim = computeChartEntryAnim({
        frame: localFrame,
        fadeStartFrame: layout.fadeStartFrame,
        fadeDurationFrames: layout.fadeDurationFrames,
        entry: layout.entry,
      });
      if (anim.opacity < 0.01 && finishedCharts == null) return null;
      const chartFrame = finishedCharts != null ? finishedCharts : localFrame;
      return (
        <AbsoluteFill
          key={`${pass}-${chart.joint}-${i}`}
          style={{
            opacity: finishedCharts != null ? 1 : anim.opacity,
            transform: `translate(${anim.translateX}px, ${anim.translateY}px) scale(${anim.scaleMul})`,
          }}
        >
          <AngleSeriesChart
            angles={segment.angles!}
            joint={chart.joint}
            localFrame={chartFrame}
            durationInFrames={segment.durationInFrames}
            x={layout.x}
            y={layout.y}
            width={chart.width ?? glass.chartWidth}
            height={chart.height ?? glass.chartHeight}
            glassOpacity={glass.glassOpacity}
            glassBlur={glass.glassBlur}
            chartGlassTone={glass.chartGlassTone}
            lineColor={chart.lineColor}
            label={chart.label}
            showValue={chart.showValue}
            mono={chart.mono}
            glassSourceRef={chartGlassSourceRef}
            paintRegisterRef={chartPaintRegisterRef}
          />
        </AbsoluteFill>
      );
    });
  };

  const repHudNode =
    overlayControls?.repHud?.enabled && segment.angles ? (
      <RepPhaseHud
        angles={segment.angles}
        frameIntervalSec={segment.frameIntervalSec}
        localFrame={localFrame}
        durationInFrames={segment.durationInFrames}
        controls={overlayControls.repHud}
        opacity={overlayOpacity}
      />
    ) : null;

  const overlayProps = {
    poses: segment.poses!,
    localFrame,
    durationInFrames: segment.durationInFrames,
    visualConfig,
    poseTimestamps: segment.poseTimestamps,
    frameIntervalSec: segment.frameIntervalSec,
    playbackPixelSize: segment.playbackPixelSize,
    opacity: overlayOpacity,
    chipGlassSourceRef,
    onPainted: refreshChartGlass,
  };

  void compositionFrame;

  // Same @remotion/media <Video> path as GlassDeviceFrame (PiP) — that layer
  // already encodes correctly in renderMediaOnWeb. Blob URL avoids CORS taint
  // for onVideoFrame → matte / HUD glass sampling.
  const plateStack = !segment.plateUrl ? (
    <AbsoluteFill style={{ backgroundColor: "#050506" }} />
  ) : plateBlobLoading || !plateSrc ? (
    <AbsoluteFill style={{ backgroundColor: "#050506" }} />
  ) : (
    <CoverVideo
      src={plateSrc}
      muted={false}
      style={plateFilter ? { filter: plateFilter } : undefined}
      onVideoFrame={onPlateVideoFrame}
    />
  );

  if (!matteOn) {
    return (
      <AbsoluteFill>
        {plateStack}
        {hasPoses ? (
          <PoseOverlayCanvas
            {...overlayProps}
            paintApiRef={overlayFrontApiRef}
            layerPass="all"
          />
        ) : null}
        {renderCharts("behind")}
        {renderCharts("front")}
        {repHudNode}
      </AbsoluteFill>
    );
  }

  // Z-order: plate → behind FX/HUD/device → person cutout → front FX/device → CTA.
  // Cutout must track the live plate every frame (no frozen ghost).
  return (
    <AbsoluteFill>
      {plateStack}
      {hasPoses ? (
        <PoseOverlayCanvas
          {...overlayProps}
          paintApiRef={overlayBehindApiRef}
          layerPass="behind"
          layerIds={behindIds}
        />
      ) : null}
      {renderCharts("behind")}
      {uiDeviceDepth === "behind" ? uiNode : null}
      {matte ? (
        <PersonMatteLayer
          activityId={matte.activityId}
          matteFps={matte.fps}
          frameCount={matte.frameCount}
          localFrame={localFrame}
          httpBase={matte.httpBase}
          plateCanvasRef={plateCanvasRef}
          plateRevision={plateRevision}
          paintApiRef={personApiRef}
          filter={overlayControls?.bodyFilter}
        />
      ) : null}
      {hasPoses ? (
        <PoseOverlayCanvas
          {...overlayProps}
          paintApiRef={overlayFrontApiRef}
          layerPass="front"
          layerIds={frontIds}
        />
      ) : null}
      {renderCharts("front")}
      {repHudNode}
      {uiDeviceDepth !== "behind" ? uiNode : null}
      {ctaNode}
    </AbsoluteFill>
  );
}

function SegmentWithFrame({
  segment,
  compositionFrame,
  overlayOpacity,
  glass,
  overlayControls,
  uiNode,
  ctaNode,
}: {
  segment: ResolvedSegment;
  compositionFrame: number;
  overlayOpacity: number;
  glass: ChartHudKnobs;
  overlayControls: ReelOverlayControls | null;
  uiNode: React.ReactNode;
  ctaNode: React.ReactNode;
}) {
  const frame = useCurrentFrame();
  return (
    <SegmentLayer
      segment={segment}
      localFrame={frame}
      compositionFrame={compositionFrame}
      overlayOpacity={overlayOpacity}
      glass={glass}
      overlayControls={overlayControls}
      uiNode={uiNode}
      ctaNode={ctaNode}
    />
  );
}

export const ProductInUse: React.FC<ProductInUseProps> = (props) => {
  const frame = useCurrentFrame();
  const showUi = props.showUiDevice !== false;
  const overlayControls = asReelControls(props.overlayControls);
  const matteAnywhere = props.segments?.some(
    (s) => s.matte?.enabled && (s.matte.frameCount ?? 0) > 0
  );

  const segments =
    props.segments?.length > 0
      ? props.segments
      : ([
          {
            plateUrl: "",
            durationInFrames: 240,
            charts: [],
            overlays: "off",
          },
        ] satisfies ResolvedSegment[]);

  const overlayStart = props.overlayStartFrame ?? 0;
  const overlayDur = Math.max(1, props.overlayAnimDurationFrames ?? 20);
  const snapshotForceOpaque =
    overlayControls?.snapshotFinishedTrace === true ||
    overlayControls?.snapshotFinishedCharts === true;
  const overlayOpacity = snapshotForceOpaque
    ? 1
    : interpolate(
        frame,
        [overlayStart, overlayStart + overlayDur],
        [0, 1],
        {
          extrapolateLeft: "clamp",
          extrapolateRight: "clamp",
          easing: Easing.out(Easing.cubic),
        }
      );

  const anim = showUi
    ? computeEntryAnim({
        frame,
        uiStartFrame: props.uiStartFrame,
        uiAnimDurationFrames: props.uiAnimDurationFrames,
        entry: props.entry,
        parkX: props.x,
        parkY: props.y,
        parkScale: props.scale,
      })
    : null;

  const deviceW = anim ? DEVICE_BASE_W * anim.scale : 0;
  const deviceH = anim ? DEVICE_BASE_H * anim.scale : 0;

  const glass: ChartHudKnobs = {
    chartGlassTone: props.chartGlassTone ?? "dark",
    glassOpacity: props.glassOpacity,
    glassBlur: props.glassBlur,
    chartX: props.chartX ?? DEFAULT_CHART_X,
    chartY: props.chartY ?? DEFAULT_CHART_Y,
    chartWidth: props.chartWidth ?? DEFAULT_CHART_W,
    chartHeight: props.chartHeight ?? DEFAULT_CHART_H,
    defaultFadeStartFrame: props.overlayStartFrame ?? 0,
    defaultFadeDurationFrames: props.overlayAnimDurationFrames ?? 20,
  };

  const uiNode =
    anim && anim.opacity > 0.001 ? (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <GlassDeviceFrame
          uiSrc={props.uiSrc}
          width={deviceW}
          height={deviceH}
          borderRadius={props.borderRadius * anim.scale}
          glassBorderOpacity={props.glassBorderOpacity}
          glassShadow={props.glassShadow}
          style={{
            left: anim.left - deviceW / 2 + anim.translateX,
            top: anim.top - deviceH / 2 + anim.translateY,
            opacity: anim.opacity,
          }}
        />
      </AbsoluteFill>
    ) : null;

  const ctaNode =
    props.ctaText && props.ctaStartFrame != null ? (
      <CtaOverlay
        text={props.ctaText}
        startFrame={props.ctaStartFrame}
        durationFrames={props.ctaDurationFrames}
        compositionFrame={frame}
      />
    ) : null;

  return (
    <AbsoluteFill style={{ backgroundColor: "#050506" }}>
      <Series>
        {segments.map((segment, i) => (
          <Series.Sequence
            key={`seg-${i}`}
            durationInFrames={Math.max(1, segment.durationInFrames)}
          >
            <SegmentWithFrame
              segment={segment}
              compositionFrame={frame}
              overlayOpacity={overlayOpacity}
              glass={glass}
              overlayControls={overlayControls}
              uiNode={matteAnywhere ? uiNode : null}
              ctaNode={matteAnywhere ? ctaNode : null}
            />
          </Series.Sequence>
        ))}
      </Series>

      {!matteAnywhere ? (
        <>
          {uiNode}
          {ctaNode}
        </>
      ) : null}
    </AbsoluteFill>
  );
};
