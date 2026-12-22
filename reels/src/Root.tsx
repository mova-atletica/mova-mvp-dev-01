import React from "react";
import { Composition, staticFile } from "remotion";
import { ProductInUse } from "./ProductInUse";
import { recipeToDefaultProps, RECIPES, DEMO_ANGLES } from "./defaults";
import type { ProductInUseProps, ResolvedSegment } from "./types";
import { COMP_HEIGHT, COMP_WIDTH, DEFAULT_FPS } from "./types";
import {
  SlinkPullupReel,
  type SlinkPullupReelProps,
} from "./slink/SlinkPullupReel";
import {
  SLINK_DURATION_FRAMES,
  SLINK_FPS,
} from "./slink/timeline";
import {
  DualStackPlank,
  DEFAULT_DUAL_STACK_SLIDES,
  dualStackTotalFrames,
  type DualStackPlankProps,
} from "./plankDuo/DualStackPlank";
import {
  GeometryScore,
  GEOMETRY_SCORE_HEIGHT,
  GEOMETRY_SCORE_WIDTH,
  geometryScoreDurationFrames,
  type GeometryScoreProps,
} from "./geometryScore/GeometryScore";
import { defaultGeometryScoreRecipe } from "../../src/lib/geometryScore/defaults";

/** Resolve local public files only when a non-empty relative path is set. */
function resolvePublicSrc(src: string | undefined): string {
  if (!src?.trim()) return "";
  if (
    src.startsWith("http") ||
    src.startsWith("blob:") ||
    src.startsWith("data:") ||
    src.startsWith("file:") ||
    src.startsWith("sequence:") ||
    src.startsWith("/static-")
  ) {
    return src;
  }
  // Next Partner Player uses absolute site paths like /reels/ui.mp4
  if (src.startsWith("/") && !src.startsWith("/static-")) {
    return src;
  }
  return staticFile(src.replace(/^\//, ""));
}

function withStaticUi(props: ProductInUseProps): ProductInUseProps {
  const segments: ResolvedSegment[] = props.segments.map((s) => ({
    ...s,
    plateUrl: resolvePublicSrc(s.plateUrl),
  }));

  return {
    ...props,
    uiSrc: resolvePublicSrc(props.uiSrc),
    segments,
  };
}

function durationFromProps(props: ProductInUseProps): number {
  const sum = props.segments.reduce(
    (acc, s) => acc + Math.max(1, s.durationInFrames || 0),
    0
  );
  return Math.max(1, sum || 240);
}

export const RemotionRoot: React.FC = () => {
  // Empty plateUrl / uiSrc until real files are dropped in reels/public/
  // (avoids Remotion MediaPlaybackError on missing plate.mp4 / ui.mp4).
  const reel01 = withStaticUi(
    recipeToDefaultProps(
      { ...RECIPES["reel-01"], uiSrc: "" },
      [
        {
          plateUrl: "",
          durationInFrames: 270,
          charts: [{ kind: "jointAngle", joint: "leftKneeAngles" }],
          chart: { kind: "jointAngle", joint: "leftKneeAngles" },
          overlays: "off",
          angles: DEMO_ANGLES,
        },
      ]
    )
  );

  const reel02 = withStaticUi(
    recipeToDefaultProps(
      { ...RECIPES["reel-02"], uiSrc: "" },
      [
        {
          plateUrl: "",
          durationInFrames: 150,
          charts: [{ kind: "jointAngle", joint: "leftKneeAngles" }],
          chart: { kind: "jointAngle", joint: "leftKneeAngles" },
          overlays: "off",
          angles: DEMO_ANGLES,
        },
        {
          plateUrl: "",
          durationInFrames: 150,
          charts: [{ kind: "jointAngle", joint: "trunkAngles" }],
          chart: { kind: "jointAngle", joint: "trunkAngles" },
          overlays: "off",
          angles: DEMO_ANGLES,
        },
      ]
    )
  );

  const slinkDefaults: SlinkPullupReelProps = {
    plateFramesDir: "plate-frames",
    plateCount: 843,
    chinPlateFrame: 205,
    naturalRepFrames: 61,
    audioSrc: "slink-loop.wav",
    poses: [],
    angles: DEMO_ANGLES,
    charts: [
      {
        kind: "jointAngle",
        joint: "leftElbowAngles",
        lineColor: "#00ff00",
        x: 0.55,
        y: 0.15,
      },
      {
        kind: "jointAngle",
        joint: "rightElbowAngles",
        lineColor: "#00ff00",
        x: 0.14,
        y: 0.28,
      },
    ],
    matte: {
      activityId: "b7565819-25b1-47d0-bbaa-00c6d091d4cd",
      fps: 30,
      frameCount: 843,
      enabled: false,
      httpBase: "remotion-public",
    },
  };

  return (
    <>
      <Composition
        id="ProductInUse"
        component={ProductInUse}
        durationInFrames={durationFromProps(reel01)}
        fps={reel01.fps || DEFAULT_FPS}
        width={COMP_WIDTH}
        height={COMP_HEIGHT}
        defaultProps={reel01}
        calculateMetadata={async ({ props }) => {
          const p = props as ProductInUseProps;
          return {
            durationInFrames: durationFromProps(p),
            fps: p.fps || DEFAULT_FPS,
          };
        }}
      />
      {/* 16:9 variant for landscape plates (archive thumbnails). */}
      <Composition
        id="ProductInUseLandscape"
        component={ProductInUse}
        durationInFrames={durationFromProps(reel01)}
        fps={reel01.fps || DEFAULT_FPS}
        width={COMP_HEIGHT}
        height={COMP_WIDTH}
        defaultProps={reel01}
        calculateMetadata={async ({ props }) => {
          const p = props as ProductInUseProps;
          return {
            durationInFrames: durationFromProps(p),
            fps: p.fps || DEFAULT_FPS,
          };
        }}
      />
      <Composition
        id="ProductInUse-reel-02"
        component={ProductInUse}
        durationInFrames={durationFromProps(reel02)}
        fps={reel02.fps || DEFAULT_FPS}
        width={COMP_WIDTH}
        height={COMP_HEIGHT}
        defaultProps={reel02}
        calculateMetadata={async ({ props }) => {
          const p = props as ProductInUseProps;
          return {
            durationInFrames: durationFromProps(p),
            fps: p.fps || DEFAULT_FPS,
          };
        }}
      />
      <Composition
        id="SlinkPullupReel"
        component={SlinkPullupReel}
        durationInFrames={SLINK_DURATION_FRAMES}
        fps={SLINK_FPS}
        width={COMP_WIDTH}
        height={COMP_HEIGHT}
        defaultProps={slinkDefaults}
      />
      <Composition
        id="DualStackPlank"
        component={DualStackPlank}
        durationInFrames={dualStackTotalFrames(DEFAULT_DUAL_STACK_SLIDES)}
        fps={DEFAULT_FPS}
        // Two 16:9 bands → 8:9 (Figma DualStack)
        width={1920}
        height={2160}
        defaultProps={
          {
            slides: DEFAULT_DUAL_STACK_SLIDES,
          } satisfies DualStackPlankProps
        }
        calculateMetadata={async ({ props }) => {
          const p = props as DualStackPlankProps;
          return {
            durationInFrames: dualStackTotalFrames(p.slides ?? []),
            fps: DEFAULT_FPS,
            width: 1920,
            height: 2160,
          };
        }}
      />
      <Composition
        id="GeometryScore"
        component={GeometryScore}
        durationInFrames={geometryScoreDurationFrames(4, DEFAULT_FPS)}
        fps={DEFAULT_FPS}
        width={GEOMETRY_SCORE_WIDTH}
        height={GEOMETRY_SCORE_HEIGHT}
        defaultProps={
          {
            plateUrl: "",
            primitives: [],
            sound: defaultGeometryScoreRecipe().sound,
            hud: defaultGeometryScoreRecipe().hud,
          } satisfies GeometryScoreProps
        }
        calculateMetadata={async ({ props }) => {
          const p = props as GeometryScoreProps;
          return {
            durationInFrames: geometryScoreDurationFrames(
              p.sound?.scrubDurationSec ?? 4,
              DEFAULT_FPS
            ),
            fps: DEFAULT_FPS,
            width: GEOMETRY_SCORE_WIDTH,
            height: GEOMETRY_SCORE_HEIGHT,
          };
        }}
      />
    </>
  );
};
