import React, { useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  Html5Audio,
  Img,
  staticFile,
  useCurrentFrame,
  type OnVideoFrame,
} from "remotion";
import { Video } from "@remotion/media";
import { useBlobMediaUrl } from "../helpers/useBlobMediaUrl";

type Props = {
  src: string;
  /** Mute plate audio (default false — keep plate sound; UI device stays muted separately). */
  muted?: boolean;
  /** Latest decoded frame — used for joint-angle HUD glass / person-matte sampling. */
  onVideoFrame?: OnVideoFrame;
  /** Optional CSS filter (plate grade). */
  style?: React.CSSProperties;
};

const SEQUENCE_PREFIX = "sequence:";

function sequenceFrameSrc(dir: string, frameIndex0: number): string {
  const n = Math.max(0, Math.floor(frameIndex0)) + 1; // ffmpeg %06d is 1-based
  const file = `${String(n).padStart(6, "0")}.jpg`;
  const base = dir.replace(/\/$/, "");
  if (base.startsWith("http://") || base.startsWith("https://")) {
    return `${base}/${file}`;
  }
  return staticFile(`${base}/${file}`);
}

/**
 * Full-bleed 9:16 cover crop via `@remotion/media` Video.
 * Same decode path as GlassDeviceFrame (device PiP) — works in Player and
 * renderMediaOnWeb. Prefers a blob: URL when the parent hasn't already
 * resolved one (shared cache in useBlobMediaUrl).
 *
 * Offline CLI fast path: `sequence:plate-frames` loads publicDir JPEGs via
 * Remotion `<Img>` (avoids Mediabunny seeks on large plates).
 */
export const CoverVideo: React.FC<Props> = ({
  src,
  muted = false,
  onVideoFrame,
  style,
}) => {
  const frame = useCurrentFrame();
  const [failed, setFailed] = useState(false);
  const sequenceDir = src.startsWith(SEQUENCE_PREFIX)
    ? src.slice(SEQUENCE_PREFIX.length).trim()
    : null;
  const { blobUrl, loading } = useBlobMediaUrl(sequenceDir ? null : src);
  const mediaSrc = sequenceDir ? null : blobUrl ?? src;

  const onError = useCallback(() => {
    setFailed(true);
    return "fail" as const;
  }, []);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  // Image-sequence plate (CLI offline): sample each JPEG into onVideoFrame.
  useLayoutEffect(() => {
    if (!sequenceDir || !onVideoFrame) return;
    let cancelled = false;
    const handle = delayRender(`plate-seq-${sequenceDir}-f${frame}`);
    const url = sequenceFrameSrc(sequenceDir, frame);
    const img = new Image();
    img.onload = () => {
      if (cancelled) {
        continueRender(handle);
        return;
      }
      try {
        // Img is a CanvasImageSource; ProductInUse copyFrameToCanvas accepts it.
        (onVideoFrame as (f: CanvasImageSource) => void)(img);
      } finally {
        continueRender(handle);
      }
    };
    img.onerror = () => {
      if (!cancelled) setFailed(true);
      continueRender(handle);
    };
    img.src = url;
    return () => {
      cancelled = true;
      continueRender(handle);
    };
  }, [sequenceDir, frame, onVideoFrame]);

  if (!src || failed) {
    return (
      <AbsoluteFill
        style={{
          background:
            "linear-gradient(160deg, #0c0c0e 0%, #1a1a1f 50%, #0e1014 100%)",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <div
          style={{
            color: "rgba(255,255,255,0.4)",
            fontFamily: "system-ui, sans-serif",
            fontSize: 28,
            textAlign: "center",
            padding: 40,
          }}
        >
          {failed
            ? "Plate video failed to load"
            : "Drop plate.mp4 in reels/public\nor hydrate an activity"}
        </div>
      </AbsoluteFill>
    );
  }

  if (sequenceDir) {
    const url = sequenceFrameSrc(sequenceDir, frame);
    return (
      <AbsoluteFill>
        <Img
          src={url}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
            ...style,
          }}
        />
        {/* Keep plate audio when plate.mp4 is also in publicDir. */}
        {!muted ? (
          <Html5Audio src={staticFile("plate.mp4")} pauseWhenBuffering />
        ) : null}
      </AbsoluteFill>
    );
  }

  if (loading || !mediaSrc) {
    return <AbsoluteFill style={{ backgroundColor: "#050506" }} />;
  }

  return (
    <AbsoluteFill>
      <Video
        src={mediaSrc}
        muted={muted}
        objectFit="cover"
        credentials="omit"
        delayRenderTimeoutInMilliseconds={120_000}
        style={{
          width: "100%",
          height: "100%",
          ...style,
        }}
        onVideoFrame={onVideoFrame}
        onError={onError}
      />
    </AbsoluteFill>
  );
};
