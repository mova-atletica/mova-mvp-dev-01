import React, { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  AbsoluteFill,
  Sequence,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { poseIndexAtTime } from "../../../src/lib/poseIndexAtTime";
import type { PoseFrame } from "../types";
import { drawBandOverlays } from "./drawBandOverlays";
import {
  evaluatePlankHud,
  statusTone,
  type PlankHudSnapshot,
} from "./plankHudMetrics";
import {
  DEFAULT_GF_COLOR,
  DEFAULT_TREY_COLOR,
  defaultSlideConfig,
  normalizeSlideConfig,
  type DualStackSlideConfig,
  type OverlayDepth,
} from "./types";

/**
 * Continuous-source plate for Player preview.
 * Avoids @remotion/media trimBefore (throws when currentTime is still null).
 * Seeks HTML video to absolute source time each composition frame.
 */
const FrameSyncedVideo: React.FC<{
  src: string;
  startSec: number;
  style: React.CSSProperties;
}> = ({ src, startSec, style }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const ref = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = React.useState(false);

  useEffect(() => {
    setReady(false);
    const el = ref.current;
    if (!el) return;
    const mark = () => setReady(true);
    if (el.readyState >= 1) mark();
    el.addEventListener("loadedmetadata", mark);
    return () => el.removeEventListener("loadedmetadata", mark);
  }, [src]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !ready) return;
    const target = startSec + frame / Math.max(1, fps);
    if (!Number.isFinite(target) || target < 0) return;
    if (Math.abs(el.currentTime - target) > 0.04) {
      try {
        el.currentTime = target;
      } catch {
        // Ignore seek-before-ready races on long MOV streams.
      }
    }
  }, [frame, fps, ready, startSec]);

  return (
    <video
      ref={ref}
      src={src}
      muted
      playsInline
      preload="auto"
      // Lab preview only — never autoplay; Remotion drives the clock.
      style={style}
    />
  );
};

export type DualStackPlankProps = {
  slides: DualStackSlideConfig[];
};

/** Matches app body / frost-lab mono stack (next/font --font-roboto-mono). */
const DUAL_STACK_FONT =
  'var(--font-roboto-mono, "Roboto Mono"), "Roboto Mono", ui-monospace, monospace';

function glassSurface(
  glass: DualStackSlideConfig["glass"],
  radiusOverride?: number
): React.CSSProperties {
  const blur = glass?.blur ?? 32;
  const saturate = glass?.saturate ?? 1.45;
  const bgAlpha = glass?.bgAlpha ?? 0.28;
  const borderAlpha = glass?.borderAlpha ?? 0.22;
  const radius = radiusOverride ?? glass?.radius ?? 12;
  return {
    backgroundColor: `rgba(18, 20, 21, ${bgAlpha})`,
    border: `1px solid rgba(255,255,255,${borderAlpha})`,
    boxShadow:
      "0 12px 40px rgba(0,0,0,0.2), inset 0 1px 0 rgba(255,255,255,0.32)",
    backdropFilter: `blur(${blur}px) saturate(${saturate})`,
    WebkitBackdropFilter: `blur(${blur}px) saturate(${saturate})`,
    borderRadius: radius,
  };
}

function resolveSrc(src: string): string {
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
  if (src.startsWith("/") && !src.startsWith("/static-")) {
    return src;
  }
  return staticFile(src.replace(/^\//, ""));
}

function useResolvedPoses(config: DualStackSlideConfig, who: "gf" | "trey") {
  const bind = who === "gf" ? config.gf : config.trey;
  return useMemo(() => bind.poses ?? null, [bind.poses]);
}

/** Absolute source seconds for this composition frame (continuous trim). */
function sourceTimeSec(
  config: DualStackSlideConfig,
  who: "gf" | "trey",
  localFrame: number,
  fps: number
): number {
  const bind = who === "gf" ? config.gf : config.trey;
  const cuts = config.cuts;
  const start =
    bind.sourceStartSec ??
    (who === "gf" ? cuts.gfStart : cuts.treyStart) ??
    0;
  return start + localFrame / Math.max(1, fps);
}

function poseAtSourceTime(
  poses: PoseFrame[] | null | undefined,
  config: DualStackSlideConfig,
  who: "gf" | "trey",
  localFrame: number,
  fps: number
): PoseFrame | null {
  if (!poses?.length) return null;
  const bind = who === "gf" ? config.gf : config.trey;
  const t = sourceTimeSec(config, who, localFrame, fps);
  const idx = poseIndexAtTime(t, poses.length, {
    timestamps: bind.poseTimestamps,
    frameIntervalSec: bind.frameIntervalSec ?? 0.1,
  });
  if (idx == null) return null;
  return poses[idx] ?? null;
}

function paintOpts(
  config: DualStackSlideConfig,
  who: "gf" | "trey",
  color: string,
  poses: PoseFrame[] | null,
  frame: number,
  fps: number,
  width: number,
  bandH: number,
  layerPass: OverlayDepth
) {
  const bind = who === "gf" ? config.gf : config.trey;
  const cfg = normalizeSlideConfig(config);
  return {
    ctx: null as unknown as CanvasRenderingContext2D,
    bandW: width,
    bandH,
    poses,
    localFrame: frame,
    durationInFrames: config.durationInFrames,
    absoluteSourceSec: sourceTimeSec(config, who, frame, fps),
    poseTimestamps: bind.poseTimestamps,
    frameIntervalSec: bind.frameIntervalSec ?? 0.1,
    playbackPixelSize: bind.playbackPixelSize,
    color,
    skeleton: cfg.skeleton,
    geometry: cfg.geometry,
    coverScale: bind.coverScale ?? 1,
    coverOffsetX: bind.coverOffsetX ?? 0,
    coverOffsetY: bind.coverOffsetY ?? 0,
    jointAngleTrace: cfg.jointAngleTrace,
    layerPass,
  };
}

const OverlayCanvas: React.FC<{
  config: DualStackSlideConfig;
  who: "gf" | "trey";
  color: string;
  bandH: number;
  pass: OverlayDepth;
}> = ({ config, who, color, bandH, pass }) => {
  const frame = useCurrentFrame();
  const { width, fps } = useVideoConfig();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const poses = useResolvedPoses(config, who);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = bandH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, bandH);
    if (!poses?.length) return;
    const opts = paintOpts(
      config,
      who,
      color,
      poses,
      frame,
      fps,
      width,
      bandH,
      pass
    );
    drawBandOverlays({ ...opts, ctx });
  }, [bandH, color, config, fps, frame, pass, poses, who, width]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={bandH}
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        pointerEvents: "none",
      }}
    />
  );
};

/** Baked rembg cutout between behind/front overlay passes. */
const BodyMatteLayer: React.FC<{
  who: "gf" | "trey";
  startSec: number;
  enabled: boolean;
}> = ({ who, startSec, enabled }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  if (!enabled) return null;
  // OpenCV bake fps ≈ 30; map absolute source time → matte PNG index.
  const sourceFps = 30;
  const t = startSec + frame / Math.max(1, fps);
  const matteFrame = Math.max(0, Math.round(t * sourceFps));
  const src = `/api/partner/dual-stack/asset?kind=matte&who=${who}&frame=${matteFrame}`;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      style={{
        position: "absolute",
        inset: 0,
        width: "100%",
        height: "100%",
        objectFit: "cover",
        objectPosition: "center center",
        pointerEvents: "none",
        // Failed loads (no bake) stay invisible via broken-image not painting RGBA.
        opacity: 1,
      }}
      onError={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "none";
      }}
      onLoad={(e) => {
        (e.currentTarget as HTMLImageElement).style.display = "block";
      }}
    />
  );
};

const BandVideo: React.FC<{
  src: string;
  color: string;
  config: DualStackSlideConfig;
  who: "gf" | "trey";
}> = ({ src, color, config, who }) => {
  const { height } = useVideoConfig();
  const bandH = Math.floor(height / 2);
  const resolved = resolveSrc(src);
  const bind = who === "gf" ? config.gf : config.trey;
  const cuts = config.cuts;
  const startSec =
    bind.sourceStartSec ??
    (who === "gf" ? cuts.gfStart : cuts.treyStart) ??
    0;

  const scale = bind.coverScale && bind.coverScale > 0 ? bind.coverScale : 1;
  const ox = (bind.coverOffsetX ?? 0) * 100;
  const oy = (bind.coverOffsetY ?? 0) * 100;
  const matteOn = who === "gf" ? Boolean(config.matte?.gf) : Boolean(config.matte?.trey);

  return (
    <AbsoluteFill style={{ backgroundColor: "#0a0a0c", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          inset: 0,
          overflow: "hidden",
        }}
      >
        <FrameSyncedVideo
          src={resolved}
          startSec={startSec}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            objectFit: "cover",
            objectPosition: "center center",
            transform: `translate(${ox}%, ${oy}%) scale(${scale})`,
            transformOrigin: "center center",
          }}
        />
      </div>
      {/* behind matte → body matte → front matte */}
      <OverlayCanvas
        config={config}
        who={who}
        color={color}
        bandH={bandH}
        pass="behind"
      />
      <BodyMatteLayer who={who} startSec={startSec} enabled={matteOn} />
      <OverlayCanvas
        config={config}
        who={who}
        color={color}
        bandH={bandH}
        pass="front"
      />
    </AbsoluteFill>
  );
};

const TitleOverlay: React.FC<{ config: DualStackSlideConfig }> = ({
  config,
}) => {
  const { width, height } = useVideoConfig();
  const chrome = config.titleChrome;
  if (chrome && chrome.enabled === false) return null;
  const x = (chrome?.x ?? 16 / 1920) * width;
  const y = (chrome?.y ?? 16 / 2160) * height;
  const w = (chrome?.width ?? 0.55) * width;
  const fontScale = chrome?.fontScale ?? 1;
  return (
    <div
      style={{
        position: "absolute",
        top: y,
        left: x,
        width: w,
        maxWidth: width - x - 8,
        padding: "12px 16px",
        pointerEvents: "none",
        zIndex: 5,
        boxSizing: "border-box",
        ...glassSurface(config.glass, (config.glass?.radius ?? 12) * 0.85),
      }}
    >
      <div
        style={{
          color: "var(--mini-app-glass-text-muted, rgba(255,255,255,0.65))",
          fontSize: Math.max(10, width * 0.012 * fontScale),
          fontFamily: DUAL_STACK_FONT,
          textTransform: "uppercase",
          letterSpacing: 2,
          marginBottom: 3,
        }}
      >
        {config.seriesTitle}
      </div>
      <div
        style={{
          color: "var(--mini-app-glass-text, rgba(255,255,255,0.95))",
          fontSize: Math.max(18, width * 0.026 * fontScale),
          fontFamily: DUAL_STACK_FONT,
          fontWeight: 700,
        }}
      >
        {config.title}
      </div>
    </div>
  );
};

function meterFill(
  value: number | null,
  personColor: string
): { width: string; background: string; opacity: number } {
  if (value == null) {
    return { width: "0%", background: personColor, opacity: 0.25 };
  }
  const v = Math.max(0, Math.min(1, value));
  return {
    width: `${Math.round(v * 100)}%`,
    background: personColor,
    opacity: v >= 0.7 ? 0.95 : v >= 0.4 ? 0.75 : 0.55,
  };
}

function statusColor(tone: "good" | "warn" | "muted", personColor: string): string {
  if (tone === "good") return personColor;
  if (tone === "warn") return "#fbbf24";
  return "rgba(255,255,255,0.45)";
}

const PersonHudCard: React.FC<{
  name: string;
  color: string;
  snap: PlankHudSnapshot;
  showMeters: boolean;
  showCue: boolean;
  fontScale: number;
  baseFont: number;
  glass: DualStackSlideConfig["glass"];
}> = ({
  name,
  color,
  snap,
  showMeters,
  showCue,
  fontScale,
  baseFont,
  glass,
}) => {
  const tone = statusTone(snap.status);
  const meters: Array<{ key: string; label: string; value: number | null }> = [
    { key: "hips", label: "Hips", value: snap.hips },
    { key: "legs", label: "Legs", value: snap.legs },
    { key: "shoulders", label: "Shoulders", value: snap.shoulders },
  ];
  const pad = Math.max(8, 10 * fontScale);
  const rowGap = Math.max(6, 6 * fontScale);
  const meterGap = Math.max(4, 4 * fontScale);
  const meterH = Math.max(6, Math.round(6 * fontScale));
  const labelCol = Math.max(56, Math.round(72 * fontScale));
  const dot = Math.max(7, Math.round(8 * fontScale));
  const cueFont = Math.max(9, baseFont * 0.85);

  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        padding: pad,
        fontFamily: DUAL_STACK_FONT,
        fontSize: baseFont,
        color: "var(--mini-app-glass-text-muted, rgba(255,255,255,0.65))",
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        gap: rowGap,
        boxSizing: "border-box",
        ...glassSurface(glass, Math.max(6, (glass?.radius ?? 12) * 0.65)),
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: Math.max(6, 8 * fontScale),
        }}
      >
        <span
          style={{
            display: "flex",
            alignItems: "center",
            gap: Math.max(5, 6 * fontScale),
            minWidth: 0,
          }}
        >
          <span
            style={{
              width: dot,
              height: dot,
              borderRadius: 99,
              background: color,
              flexShrink: 0,
            }}
          />
          <span
            style={{
              color: "var(--mini-app-glass-text, rgba(255,255,255,0.95))",
              fontWeight: 600,
            }}
          >
            {name}
          </span>
        </span>
        <span
          style={{
            color: statusColor(tone, color),
            fontWeight: 700,
            letterSpacing: 0.2,
            textAlign: "right",
            flexShrink: 0,
          }}
        >
          {snap.label}
        </span>
      </div>
      {showCue ? (
        <div
          style={{
            fontSize: cueFont,
            color: snap.cue ? "rgba(255,255,255,0.55)" : "transparent",
            lineHeight: 1.3,
            whiteSpace: "normal",
            overflowWrap: "anywhere",
            // Always reserve one line so cards don't jump when cues appear/clear.
            minHeight: `${cueFont * 1.3}px`,
          }}
        >
          {snap.cue || "\u00a0"}
        </div>
      ) : null}
      {showMeters ? (
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: meterGap,
          }}
        >
          {meters.map((m) => {
            const fill = meterFill(m.value, color);
            return (
              <div
                key={m.key}
                style={{
                  display: "grid",
                  gridTemplateColumns: `${labelCol}px 1fr`,
                  gap: Math.max(6, 8 * fontScale),
                  alignItems: "center",
                }}
              >
                <span style={{ fontSize: Math.max(9, baseFont * 0.9) }}>
                  {m.label}
                </span>
                <div
                  style={{
                    height: meterH,
                    borderRadius: Math.max(2, meterH / 2),
                    background: "rgba(255,255,255,0.08)",
                    overflow: "hidden",
                  }}
                >
                  <div
                    style={{
                      height: "100%",
                      width: fill.width,
                      background: fill.background,
                      opacity: fill.opacity,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};

const MidHudOverlay: React.FC<{ config: DualStackSlideConfig }> = ({
  config,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const gfPoses = useResolvedPoses(config, "gf");
  const treyPoses = useResolvedPoses(config, "trey");
  if (!config.midHud.enabled) return null;

  const gfPose = poseAtSourceTime(gfPoses, config, "gf", frame, fps);
  const treyPose = poseAtSourceTime(treyPoses, config, "trey", frame, fps);
  const hud = config.midHud;
  const left = (hud.x ?? 16 / 1920) * width;
  const top = (hud.y ?? (1080 - 90) / 2160) * height;
  const hudW = (hud.width ?? 1 - 32 / 1920) * width;
  const hudH = (hud.height ?? 180 / 2160) * height;
  const fontScale = hud.fontScale ?? 1;
  const baseFont = Math.max(11, 12 * fontScale * (width / 1920));
  const showMeters = hud.showMeters !== false;
  const showCue = hud.showCue !== false;
  const gap = Math.max(8, Math.round(10 * fontScale));

  const gfSnap = evaluatePlankHud(gfPose, hud.facingGf ?? "right");
  const treySnap = evaluatePlankHud(treyPose, hud.facingTrey ?? "right");

  return (
    <div
      style={{
        position: "absolute",
        top,
        left,
        width: hudW,
        minHeight: hudH,
        height: "auto",
        zIndex: 4,
        pointerEvents: "none",
        display: "flex",
        flexDirection: "row",
        alignItems: "stretch",
        justifyContent: "center",
        gap,
        boxSizing: "border-box",
        background: "transparent",
      }}
    >
      <PersonHudCard
        name="Camila"
        color={config.colors.gf || DEFAULT_GF_COLOR}
        snap={gfSnap}
        showMeters={showMeters}
        showCue={showCue}
        fontScale={fontScale}
        baseFont={baseFont}
        glass={config.glass}
      />
      <PersonHudCard
        name="Trey"
        color={config.colors.trey || DEFAULT_TREY_COLOR}
        snap={treySnap}
        showMeters={showMeters}
        showCue={showCue}
        fontScale={fontScale}
        baseFont={baseFont}
        glass={config.glass}
      />
    </div>
  );
};

const SlideLayout: React.FC<{ config: DualStackSlideConfig }> = ({
  config,
}) => {
  const { width, height } = useVideoConfig();
  // Equal bands — mid HUD overlays the seam, does not steal height.
  const bandH = Math.floor(height / 2);

  return (
    <AbsoluteFill style={{ backgroundColor: "#0a0a0c" }}>
      <div
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          width,
          height: bandH,
          overflow: "hidden",
        }}
      >
        <BandVideo
          src={config.gf.plateSrc}
          color={config.colors.gf}
          config={config}
          who="gf"
        />
      </div>
      <div
        style={{
          position: "absolute",
          top: bandH,
          left: 0,
          width,
          height: height - bandH,
          overflow: "hidden",
        }}
      >
        <BandVideo
          src={config.trey.plateSrc}
          color={config.colors.trey}
          config={config}
          who="trey"
        />
      </div>
      <TitleOverlay config={config} />
      <MidHudOverlay config={config} />
    </AbsoluteFill>
  );
};

export const DualStackPlank: React.FC<DualStackPlankProps> = ({ slides }) => {
  const frame = useCurrentFrame();
  let cursor = 0;
  return (
    <AbsoluteFill style={{ backgroundColor: "#0a0a0c" }}>
      {slides.map((slide) => {
        const from = cursor;
        cursor += slide.durationInFrames;
        return (
          <Sequence
            key={slide.slug}
            from={from}
            durationInFrames={slide.durationInFrames}
            name={slide.slug}
          >
            <SlideLayout config={normalizeSlideConfig(slide)} />
          </Sequence>
        );
      })}
      {slides.length === 0 ? (
        <AbsoluteFill
          style={{
            color: "#fff",
            justifyContent: "center",
            alignItems: "center",
            fontSize: 28,
            fontFamily: DUAL_STACK_FONT,
          }}
        >
          No slides · frame {frame}
        </AbsoluteFill>
      ) : null}
    </AbsoluteFill>
  );
};

export const DEFAULT_DUAL_STACK_SLIDES: DualStackSlideConfig[] = [
  defaultSlideConfig("plancha", "Plancha", 4),
  defaultSlideConfig("elevacion-piernas", "Elevación de piernas", 4.5),
  defaultSlideConfig("golpes-hombros", "Golpes en hombros", 4.5),
  defaultSlideConfig("lateral-izq", "Plancha lateral · izquierda", 4.5),
  defaultSlideConfig(
    "lateral-izq-cadera",
    "Lateral + elevación de cadera",
    4.5
  ),
  defaultSlideConfig("arriba-abajo", "Arriba y abajo", 5),
  defaultSlideConfig("giros-cadera", "Giros de cadera", 5),
];

export function dualStackTotalFrames(slides: DualStackSlideConfig[]): number {
  return Math.max(
    1,
    slides.reduce((acc, s) => acc + Math.max(1, s.durationInFrames), 0)
  );
}

export { DEFAULT_GF_COLOR, DEFAULT_TREY_COLOR, defaultSlideConfig };
