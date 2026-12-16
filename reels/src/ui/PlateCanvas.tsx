import React, { forwardRef } from "react";
import { AbsoluteFill, useVideoConfig } from "remotion";

/**
 * Visible plate surface. Must be painted synchronously from Video onVideoFrame
 * (see Remotion "Video manipulation" docs) — React state/effects are too late
 * for renderMediaOnWeb frame capture and produce black MP4s.
 */
export const PlateCanvas = forwardRef<HTMLCanvasElement>(
  function PlateCanvas(_props, ref) {
    const { width, height } = useVideoConfig();
    return (
      <AbsoluteFill style={{ pointerEvents: "none" }}>
        <canvas
          ref={ref}
          width={width}
          height={height}
          style={{ width: "100%", height: "100%", display: "block" }}
        />
      </AbsoluteFill>
    );
  }
);
