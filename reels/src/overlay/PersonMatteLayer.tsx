import React, { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import {
  AbsoluteFill,
  cancelRender,
  continueRender,
  delayRender,
  staticFile,
  useRemotionEnvironment,
  useVideoConfig,
} from "remotion";
import {
  matteFrameIndexAtTime,
  matteFrameUrl,
} from "../../../src/lib/frostLab/activityMatteCache";

type Props = {
  activityId: string;
  matteFps: number;
  frameCount: number;
  localFrame: number;
  /** Offline CLI: HTTP origin serving baked matte PNGs. */
  httpBase?: string | null;
  /** Live graded plate sample (updated from Video onVideoFrame). */
  plateCanvasRef: React.MutableRefObject<HTMLCanvasElement | null>;
  /** Bumps when plate sample content changes. */
  plateRevision: number;
  paintApiRef?: React.MutableRefObject<{ paint: () => boolean } | null>;
  onPainted?: () => void;
  /** CSS filter applied to the cutout only (body grade). */
  filter?: string;
};

function coverDraw(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  dw: number,
  dh: number,
  sw: number,
  sh: number
) {
  const scale = Math.max(dw / sw, dh / sh);
  const tw = sw * scale;
  const th = sh * scale;
  const dx = (dw - tw) / 2;
  const dy = (dh - th) / 2;
  ctx.drawImage(src, dx, dy, tw, th);
}

function absoluteMatteUrl(
  activityId: string,
  idx: number,
  httpBase?: string | null
): string {
  const path = matteFrameUrl(activityId, idx, httpBase);
  if (
    path.startsWith("file:") ||
    path.startsWith("http://") ||
    path.startsWith("https://")
  ) {
    return path;
  }
  // Same-origin Remotion publicDir (CLI symlink) — need static-hash prefix.
  if (
    httpBase === "remotion-public" ||
    path.startsWith("/mattes/") ||
    path.startsWith("mattes/")
  ) {
    return staticFile(path.replace(/^\//, ""));
  }
  if (typeof window === "undefined") return path;
  return new URL(path, window.location.origin).href;
}

/**
 * Person layer above "behind" HUD/FX.
 *
 * Paints an opaque plate cover into a canvas, then uses CSS mask-image with the
 * baked matte PNG. Remotion's software DOM composer supports this mask shape and
 * composites alpha correctly — unlike a destination-in transparent canvas that
 * was getting cleared/raced to empty in export (HUDs appearing over the body).
 */
export const PersonMatteLayer: React.FC<Props> = ({
  activityId,
  matteFps,
  frameCount,
  localFrame,
  httpBase = null,
  plateCanvasRef,
  plateRevision,
  paintApiRef,
  onPainted,
  filter,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { width, height, fps } = useVideoConfig();
  const { isClientSideRendering } = useRemotionEnvironment();

  const tSec = localFrame / Math.max(1, fps);
  const matteIdx = matteFrameIndexAtTime(tSec, matteFps, frameCount);
  const maskUrl = useMemo(
    () => absoluteMatteUrl(activityId, matteIdx, httpBase),
    [activityId, matteIdx, httpBase]
  );

  const paintPlate = useCallback((): boolean => {
    const canvas = canvasRef.current;
    const plate = plateCanvasRef.current;
    if (!canvas || !plate || plate.width < 2) return false;

    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return false;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#050506";
    ctx.fillRect(0, 0, width, height);
    coverDraw(ctx, plate, width, height, plate.width, plate.height);
    onPainted?.();
    return true;
  }, [plateCanvasRef, width, height, onPainted]);

  useLayoutEffect(() => {
    if (!paintApiRef) return;
    paintApiRef.current = { paint: paintPlate };
    return () => {
      paintApiRef.current = null;
    };
  }, [paintPlate, paintApiRef]);

  // Load mask + paint plate for this frame before Remotion captures.
  useLayoutEffect(() => {
    let cancelled = false;
    const handle = delayRender(`matte-mask-${activityId}-f${localFrame}-m${matteIdx}`);

    void (async () => {
      try {
        // Warm the mask image so Remotion's mask pass doesn't race.
        await new Promise<void>((resolve, reject) => {
          // Do not set crossOrigin — CSS mask-image does not need a clean canvas,
          // and Next matte API has no CORS headers for Remotion's :3001 origin.
          const img = new Image();
          const timer = window.setTimeout(() => {
            reject(
              new Error(
                `Person matte frame ${matteIdx} load timed out (${maskUrl})`
              )
            );
          }, 15_000);
          img.onload = () => {
            window.clearTimeout(timer);
            resolve();
          };
          img.onerror = () => {
            window.clearTimeout(timer);
            reject(
              new Error(
                `Person matte frame ${matteIdx} failed to load — bake matte first (${maskUrl})`
              )
            );
          };
          img.src = maskUrl;
        });
        if (cancelled) return;

        let ok = paintPlate();
        for (let i = 0; !ok && i < 90; i++) {
          // Headless Remotion may not pump rAF while delayRender is open —
          // always pair with a short timeout so we cannot hang forever.
          await new Promise<void>((r) => {
            const t = window.setTimeout(() => r(), 32);
            requestAnimationFrame(() => {
              window.clearTimeout(t);
              r();
            });
          });
          if (cancelled) return;
          ok = paintPlate();
        }
        if (cancelled) return;
        if (!ok) {
          throw new Error(
            `Person matte plate sample missing on frame ${localFrame}`
          );
        }
        continueRender(handle);
      } catch (e) {
        if (cancelled) {
          continueRender(handle);
          return;
        }
        if (isClientSideRendering) {
          cancelRender(e instanceof Error ? e : new Error(String(e)));
        } else {
          continueRender(handle);
        }
      }
    })();

    return () => {
      cancelled = true;
      continueRender(handle);
    };
  }, [
    activityId,
    localFrame,
    matteIdx,
    maskUrl,
    paintPlate,
    isClientSideRendering,
  ]);

  useLayoutEffect(() => {
    if (plateRevision < 1) return;
    paintPlate();
  }, [plateRevision, paintPlate]);

  // Remotion web-renderer mask contract (URL masks only):
  // mask-size 100% 100%, position 0% 0%, no-repeat, border-box, alpha.
  const maskStyle = {
    position: "absolute",
    inset: 0,
    width: "100%",
    height: "100%",
    display: "block",
    maskImage: `url("${maskUrl}")`,
    WebkitMaskImage: `url("${maskUrl}")`,
    maskSize: "100% 100%",
    WebkitMaskSize: "100% 100%",
    maskPosition: "0% 0%",
    WebkitMaskPosition: "0% 0%",
    maskRepeat: "no-repeat",
    WebkitMaskRepeat: "no-repeat",
    maskMode: "alpha",
    WebkitMaskOrigin: "border-box",
    maskOrigin: "border-box",
    WebkitMaskClip: "border-box",
    maskClip: "border-box",
    ...(filter ? { filter } : {}),
  } as React.CSSProperties;

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <canvas ref={canvasRef} width={width} height={height} style={maskStyle} />
    </AbsoluteFill>
  );
};
