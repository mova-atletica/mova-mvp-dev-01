import React, { useLayoutEffect, useRef } from "react";
import {
  AbsoluteFill,
  cancelRender,
  continueRender,
  delayRender,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import { useBlobMediaUrl } from "../helpers/useBlobMediaUrl";
import { drawCoverInto } from "../helpers/plateFrameCanvas";

type Props = {
  src: string;
  /** Optional CSS canvas filter string (brightness/contrast). */
  filter?: string;
  /**
   * Fired after each frame is painted to the display canvas.
   * `sample` is a durable canvas copy for glass / person-matte sampling.
   */
  onPlateSample?: (sample: HTMLCanvasElement) => void;
};

/**
 * Plate pixels via HTMLVideoElement seek + canvas draw.
 *
 * `@remotion/media` VideoForRendering often returns audio + a null video frame
 * during renderMediaOnWeb (black MP4 with working audio). HTML5 decode + canvas
 * matches what the browser can actually paint, and Remotion's software DOM
 * composer captures <canvas> via drawImage.
 */
export const HtmlVideoPlate: React.FC<Props> = ({
  src,
  filter,
  onPlateSample,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  const videoRef = useRef<HTMLVideoElement>(null);
  const displayRef = useRef<HTMLCanvasElement>(null);
  const sampleRef = useRef<HTMLCanvasElement | null>(null);
  const onSampleRef = useRef(onPlateSample);
  onSampleRef.current = onPlateSample;
  const unlockedRef = useRef(false);

  // Parent usually passes an already-fetched blob: URL; hook is a no-op then.
  const { blobUrl, loading, error: blobError } = useBlobMediaUrl(src);
  const remoteFallback = Boolean(blobUrl && !blobUrl.startsWith("blob:"));

  useLayoutEffect(() => {
    if (!src || !loading) return;
    const handle = delayRender(`html-plate-blob-${src.slice(-24)}`);
    return () => continueRender(handle);
  }, [loading, src]);

  useLayoutEffect(() => {
    const video = videoRef.current;
    const display = displayRef.current;
    if (!src || !video || !display || !blobUrl || loading) return;

    let cancelled = false;
    let finished = false;
    const handle = delayRender(`html-plate-${frame}`);
    const targetTime = Math.max(0, frame / Math.max(1, fps));

    const finish = () => {
      if (cancelled || finished) return;
      finished = true;
      continueRender(handle);
    };

    const fail = (message: string) => {
      if (cancelled || finished) return;
      finished = true;
      cancelRender(
        new Error(
          `${message}${blobError ? ` (blob: ${blobError})` : ""} — plate=${src.slice(0, 80)}`
        )
      );
    };

    const paint = (): boolean => {
      if (cancelled || !display || !video) return false;
      if (video.videoWidth < 2 || video.videoHeight < 2) return false;

      display.width = width;
      display.height = height;
      const ctx = display.getContext("2d", { alpha: false });
      if (!ctx) return false;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#050506";
      ctx.fillRect(0, 0, width, height);
      try {
        if (filter) ctx.filter = filter;
        drawCoverInto(ctx, video, width, height);
        if (filter) ctx.filter = "none";
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        fail(`Plate canvas draw failed (${msg}). Check CORS on the video URL`);
        return false;
      }

      let sample = sampleRef.current;
      if (!sample) {
        sample = document.createElement("canvas");
        sampleRef.current = sample;
      }
      const sw = video.videoWidth;
      const sh = video.videoHeight;
      if (sample.width !== sw) sample.width = sw;
      if (sample.height !== sh) sample.height = sh;
      const sctx = sample.getContext("2d");
      if (sctx) {
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.clearRect(0, 0, sw, sh);
        try {
          if (filter) sctx.filter = filter;
          sctx.drawImage(video, 0, 0, sw, sh);
          if (filter) sctx.filter = "none";
          onSampleRef.current?.(sample);
        } catch {
          /* glass sample is best-effort */
        }
      }
      return true;
    };

    const afterSeek = () => {
      if (cancelled) return;
      const v = video as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      const done = () => {
        if (paint()) finish();
        else if (!cancelled && !finished) {
          // Metadata present but frame not ready yet — brief retry.
          window.setTimeout(() => {
            if (cancelled || finished) return;
            if (paint()) finish();
            else fail("HTML5 plate had no decoded pixels after seek");
          }, 50);
        }
      };
      if (typeof v.requestVideoFrameCallback === "function") {
        v.requestVideoFrameCallback(() => done());
      } else {
        done();
      }
    };

    const seekAndPaint = async () => {
      if (cancelled) return;

      // Some browsers won't decode the first frame until play() has run once.
      if (!unlockedRef.current) {
        try {
          video.muted = true;
          await video.play();
          video.pause();
          unlockedRef.current = true;
        } catch {
          /* autoplay lock — still try seek */
        }
      }

      if (video.readyState < 2) return;

      const epsilon = 1 / (Math.max(1, fps) * 2);
      if (Math.abs(video.currentTime - targetTime) <= epsilon) {
        afterSeek();
        return;
      }

      const onSeeked = () => {
        video.removeEventListener("seeked", onSeeked);
        afterSeek();
      };
      video.addEventListener("seeked", onSeeked);
      try {
        video.currentTime = targetTime;
      } catch {
        if (paint()) finish();
        else fail("HTML5 plate seek failed");
      }
    };

    const onLoaded = () => {
      if (cancelled) return;
      void seekAndPaint();
    };

    if (video.readyState >= 2) {
      void seekAndPaint();
    } else {
      video.addEventListener("loadeddata", onLoaded);
      video.load();
    }

    const timeout = window.setTimeout(() => {
      if (paint()) finish();
      else fail("HTML5 plate timed out waiting for decoded frame");
    }, 20_000);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      video.removeEventListener("loadeddata", onLoaded);
      finish();
    };
  }, [frame, fps, width, height, blobUrl, loading, filter, src, blobError]);

  if (!src || !blobUrl) {
    return <AbsoluteFill style={{ backgroundColor: "#050506" }} />;
  }

  return (
    <AbsoluteFill style={{ backgroundColor: "#050506" }}>
      <video
        ref={videoRef}
        src={blobUrl}
        crossOrigin={remoteFallback ? "anonymous" : undefined}
        muted
        playsInline
        preload="auto"
        // Keep in layout but invisible — some engines skip decode for display:none.
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: 16,
          height: 16,
          opacity: 0,
          pointerEvents: "none",
        }}
      />
      <canvas
        ref={displayRef}
        width={width}
        height={height}
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          display: "block",
          objectFit: "fill",
        }}
      />
    </AbsoluteFill>
  );
};
