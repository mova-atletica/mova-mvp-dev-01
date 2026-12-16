import React, {
  useCallback,
  useLayoutEffect,
  useRef,
} from "react";
import { AbsoluteFill, useVideoConfig } from "remotion";
import {
  paintActivityOverlays,
  type OverlayLayerPass,
} from "../../../src/lib/effects/paintActivityOverlays";
import type { PoseFrame, VisualOverlayPreset } from "../types";

export type PoseOverlayPaintApi = {
  /** Paint overlays; optional plate for chip glass when visualConfig uses glass. */
  paint: (chipGlassSource?: CanvasImageSource | null) => void;
  getCanvas: () => HTMLCanvasElement | null;
};

type Props = {
  poses: PoseFrame[];
  localFrame: number;
  durationInFrames: number;
  visualConfig?: VisualOverlayPreset | null;
  poseTimestamps?: number[] | null;
  frameIntervalSec?: number | null;
  playbackPixelSize?: { width: number; height: number } | null;
  opacity?: number;
  /** Plate canvas for chip glass when visualConfig requests frosted labels. */
  chipGlassSourceRef?: React.MutableRefObject<CanvasImageSource | null>;
  paintApiRef?: React.MutableRefObject<PoseOverlayPaintApi | null>;
  /** Fired after each paint so parent can rebuild plate+overlay composite. */
  onPainted?: () => void;
  layerPass?: OverlayLayerPass;
  layerIds?: string[] | null;
};

/**
 * Draws activity visualConfig overlays in the same coordinate system as
 * object-fit:cover plate video. Shared painter: paintActivityOverlays
 * (also used by frost-lab-mova for exact parity).
 */
export const PoseOverlayCanvas: React.FC<Props> = ({
  poses,
  localFrame,
  durationInFrames,
  visualConfig,
  poseTimestamps,
  frameIntervalSec,
  playbackPixelSize,
  opacity = 1,
  chipGlassSourceRef,
  paintApiRef,
  onPainted,
  layerPass = "all",
  layerIds = null,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { width, height, fps } = useVideoConfig();

  const paint = useCallback(
    (chipGlassSource?: CanvasImageSource | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, width, height);
      if (opacity < 0.01) {
        onPainted?.();
        return;
      }

      const durationSec = durationInFrames / Math.max(1, fps);
      paintActivityOverlays({
        ctx,
        width,
        height,
        poses,
        tSec: localFrame / fps,
        visualConfig: visualConfig as
          | import("../../../src/lib/visualOverlayPreset").VisualOverlayPreset
          | null
          | undefined,
        poseTimestamps,
        frameIntervalSec,
        durationSec,
        playbackPixelSize,
        opacity,
        chipGlassSource: chipGlassSource ?? chipGlassSourceRef?.current ?? null,
        layerPass,
        layerIds,
      });
      onPainted?.();
    },
    [
      poses,
      localFrame,
      durationInFrames,
      visualConfig,
      poseTimestamps,
      frameIntervalSec,
      playbackPixelSize,
      opacity,
      chipGlassSourceRef,
      onPainted,
      width,
      height,
      fps,
      layerPass,
      layerIds,
    ]
  );

  useLayoutEffect(() => {
    if (!paintApiRef) return;
    paintApiRef.current = {
      paint,
      getCanvas: () => canvasRef.current,
    };
    return () => {
      paintApiRef.current = null;
    };
  }, [paint, paintApiRef]);

  useLayoutEffect(() => {
    paint(chipGlassSourceRef?.current ?? null);
  }, [paint, chipGlassSourceRef]);

  if (opacity < 0.01) return null;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <canvas
        ref={canvasRef}
        style={{ width: "100%", height: "100%", display: "block" }}
      />
    </AbsoluteFill>
  );
};
