"use client";

import { Player, type PlayerRef } from "@remotion/player";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
} from "react";
import PartnerGate from "../../../components/partner/PartnerGate";
import { useAccount } from "../../../contexts/MockAuthContext";
import {
  CONNECTABLE_JOINTS,
  buildScorePrimitives,
  defaultGeometryScoreRecipe,
  drawJointHits,
  keyLabel,
  newStrokeId,
  playGeometryScrub,
  resolveJointPx,
  type GeometryScaleName,
  type GeometryScoreRecipe,
  type GeometryStroke,
  type JointName,
  type ToneScrubHandle,
} from "../../../lib/geometryScore";
import {
  loadActivityHydration,
  type OpenMoveActivityHydration,
} from "../../../lib/loadActivityHydration";
import { createClient } from "../../../lib/supabase/client";
import { loadPoseDetectionModel } from "../../../lib/tensorflowUtils";
import { useAccountActivityFeed } from "../../../lib/useAccountActivityFeed";
import {
  GeometryScore,
  GEOMETRY_SCORE_HEIGHT,
  GEOMETRY_SCORE_WIDTH,
  geometryScoreDurationFrames,
} from "../../../../reels/src/geometryScore/GeometryScore";

type SourceTab = "activity" | "upload";
type AuthorMode = "none" | "connect" | "axis-h" | "axis-v";

type LocalMedia = {
  url: string;
  kind: "image" | "video";
  poses: { keypoints: any[] }[];
  plateW: number;
  plateH: number;
  durationSec: number;
};

const SCORE_RATIO = GEOMETRY_SCORE_WIDTH / GEOMETRY_SCORE_HEIGHT;

function stagePixels(stageW: number, stageH: number) {
  // Prefer full stage height; width flexes (same idea as dual-stack).
  let h = Math.max(2, Math.floor(stageH));
  let w = Math.max(2, Math.floor(h * SCORE_RATIO));
  if (w > stageW && stageW > 2) {
    w = Math.floor(stageW);
    h = Math.max(2, Math.floor(w / SCORE_RATIO));
  }
  return {
    w,
    h,
    compW: GEOMETRY_SCORE_WIDTH,
    compH: GEOMETRY_SCORE_HEIGHT,
  };
}

function GeometryScoreInner() {
  const { isAuthenticated } = useAccount();
  const { items, loading: feedLoading } = useAccountActivityFeed();
  const [tab, setTab] = useState<SourceTab>("activity");
  const [activityId, setActivityId] = useState("");
  const [hydration, setHydration] = useState<OpenMoveActivityHydration | null>(
    null
  );
  const [upload, setUpload] = useState<LocalMedia | null>(null);
  const [status, setStatus] = useState("Pick an activity or upload media");
  const [recipe, setRecipe] = useState<GeometryScoreRecipe>(() =>
    defaultGeometryScoreRecipe()
  );
  const [authorMode, setAuthorMode] = useState<AuthorMode>("none");
  const [pendingJoints, setPendingJoints] = useState<JointName[]>([]);
  const [playing, setPlaying] = useState(false);
  const [stillUrl, setStillUrl] = useState("");
  const [desktop, setDesktop] = useState(true);
  const [previewSize, setPreviewSize] = useState(() =>
    typeof window === "undefined"
      ? stagePixels(720, 1280)
      : stagePixels(Math.max(320, window.innerWidth - 300), window.innerHeight)
  );

  const scrubRef = useRef<ToneScrubHandle | null>(null);
  const playerRef = useRef<PlayerRef>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const hitCanvasRef = useRef<HTMLCanvasElement>(null);
  const stillBlobRef = useRef<string | null>(null);

  const poses = useMemo(() => {
    if (tab === "activity") return hydration?.poses ?? [];
    return upload?.poses ?? [];
  }, [tab, hydration, upload]);

  const plateMeta = useMemo(() => {
    if (tab === "upload" && upload) {
      return { w: upload.plateW, h: upload.plateH, mediaUrl: upload.url };
    }
    const w = hydration?.playbackPixelSize?.width ?? 1080;
    const h = hydration?.playbackPixelSize?.height ?? 1920;
    return { w, h, mediaUrl: hydration?.videoUrl ?? "" };
  }, [tab, upload, hydration]);

  const frameIndex = Math.min(
    Math.max(0, recipe.frameIndex),
    Math.max(0, poses.length - 1)
  );

  const keypoints = poses[frameIndex]?.keypoints as
    | { x: number; y: number; score?: number; name?: string }[]
    | undefined;

  const primitives = useMemo(
    () => buildScorePrimitives(recipe, keypoints, plateMeta.w, plateMeta.h),
    [recipe, keypoints, plateMeta.w, plateMeta.h]
  );

  const durationInFrames = geometryScoreDurationFrames(
    recipe.sound.scrubDurationSec,
    30
  );

  // Dual-stack-style stage sizing from viewport
  useEffect(() => {
    const update = () => {
      const isDesktop = window.matchMedia("(min-width: 1024px)").matches;
      setDesktop(isDesktop);
      const asideW = isDesktop ? 300 : 0;
      const stageW = Math.max(160, window.innerWidth - asideW);
      const stageH = isDesktop
        ? Math.max(160, window.innerHeight)
        : Math.max(160, Math.floor(window.innerHeight * 0.6));
      const next = stagePixels(stageW, stageH);
      setPreviewSize((prev) =>
        prev.w === next.w && prev.h === next.h ? prev : next
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, []);

  // Load activity
  useEffect(() => {
    if (tab !== "activity" || !activityId || !isAuthenticated) {
      if (tab === "activity" && !activityId) setHydration(null);
      return;
    }
    let cancelled = false;
    setStatus("Loading activity…");
    const supabase = createClient();
    void loadActivityHydration(supabase, activityId).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) {
        setHydration(null);
        setStatus(error || "Load failed");
        return;
      }
      setHydration(data);
      setRecipe((r) => ({
        ...r,
        source: { kind: "activity", activityId },
        frameIndex: Math.min(
          r.frameIndex,
          Math.max(0, (data.poses?.length ?? 1) - 1)
        ),
        name: data.headerTitle || data.sessionLabel || r.name,
      }));
      setStatus(
        data.videoUrl
          ? data.headerTitle || "Ready"
          : "No video — poses only (upload a still for plate if needed)"
      );
    });
    return () => {
      cancelled = true;
    };
  }, [tab, activityId, isAuthenticated]);

  const revokeStill = () => {
    if (stillBlobRef.current) {
      URL.revokeObjectURL(stillBlobRef.current);
      stillBlobRef.current = null;
    }
  };

  /** Grab a still from image/video at the current score frame → Remotion plate. */
  const captureStill = useCallback(async () => {
    const w = plateMeta.w;
    const h = plateMeta.h;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const ctx = c.getContext("2d");
    if (!ctx) return;

    ctx.fillStyle = "#111";
    ctx.fillRect(0, 0, w, h);

    if (tab === "upload" && upload) {
      if (upload.kind === "image") {
        const img = imageRef.current;
        if (!img?.complete) return;
        ctx.drawImage(img, 0, 0, w, h);
      } else if (videoRef.current) {
        const v = videoRef.current;
        const dur = v.duration || upload.durationSec || 1;
        const n = Math.max(1, upload.poses.length);
        const t = (frameIndex / Math.max(1, n - 1)) * dur;
        if (Number.isFinite(t) && v.readyState >= 1) {
          try {
            v.currentTime = Math.min(dur - 0.01, Math.max(0, t));
            await new Promise<void>((res) => {
              const onSeek = () => {
                v.removeEventListener("seeked", onSeek);
                res();
              };
              v.addEventListener("seeked", onSeek);
              setTimeout(res, 250);
            });
          } catch {
            /* ignore */
          }
          ctx.drawImage(v, 0, 0, w, h);
        }
      }
    } else if (hydration?.videoUrl && videoRef.current) {
      const v = videoRef.current;
      const interval = hydration.frameIntervalSec ?? 1 / 30;
      const t =
        hydration.poseTimestamps?.[frameIndex] ?? frameIndex * interval;
      if (Number.isFinite(t) && v.readyState >= 1) {
        try {
          v.currentTime = Math.min(
            (v.duration || t + 0.1) - 0.01,
            Math.max(0, t)
          );
          await new Promise<void>((res) => {
            const onSeek = () => {
              v.removeEventListener("seeked", onSeek);
              res();
            };
            v.addEventListener("seeked", onSeek);
            setTimeout(res, 250);
          });
        } catch {
          /* ignore */
        }
        ctx.drawImage(v, 0, 0, w, h);
      }
    } else {
      return;
    }

    await new Promise<void>((resolve) => {
      c.toBlob(
        (blob) => {
          if (!blob) {
            resolve();
            return;
          }
          revokeStill();
          const url = URL.createObjectURL(blob);
          stillBlobRef.current = url;
          setStillUrl(url);
          resolve();
        },
        "image/jpeg",
        0.92
      );
    });
  }, [tab, upload, hydration, plateMeta.w, plateMeta.h, frameIndex]);

  useEffect(() => {
    void captureStill();
  }, [captureStill]);

  useEffect(() => () => revokeStill(), []);

  // Joint hit overlay when authoring
  useEffect(() => {
    const canvas = hitCanvasRef.current;
    if (!canvas || authorMode === "none") return;
    canvas.width = previewSize.w;
    canvas.height = previewSize.h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const sx = previewSize.w / Math.max(1, plateMeta.w);
    const sy = previewSize.h / Math.max(1, plateMeta.h);
    const jointDots: { name: string; x: number; y: number }[] = [];
    for (const name of CONNECTABLE_JOINTS) {
      const p = resolveJointPx(keypoints, name);
      if (p) jointDots.push({ name, x: p.x * sx, y: p.y * sy });
    }
    drawJointHits(ctx, jointDots, pendingJoints, previewSize.w, previewSize.h);
  }, [
    authorMode,
    previewSize,
    plateMeta.w,
    plateMeta.h,
    keypoints,
    pendingJoints,
  ]);

  const onHitClick = (e: MouseEvent<HTMLCanvasElement>) => {
    if (authorMode === "none" || !keypoints) return;
    const canvas = hitCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * plateMeta.w;
    const y = ((e.clientY - rect.top) / rect.height) * plateMeta.h;

    let best: { name: JointName; d: number } | null = null;
    const thresh = 36 * (plateMeta.w / Math.max(1, previewSize.w));
    for (const name of CONNECTABLE_JOINTS) {
      const p = resolveJointPx(keypoints, name);
      if (!p) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < thresh && (!best || d < best.d)) best = { name, d };
    }
    if (!best) return;

    if (authorMode === "axis-h" || authorMode === "axis-v") {
      const stroke: GeometryStroke = {
        id: newStrokeId("axis"),
        type: "axis",
        joint: best.name,
        orient: authorMode === "axis-h" ? "h" : "v",
      };
      setRecipe((r) => ({
        ...r,
        geometry: { ...r.geometry, strokes: [...r.geometry.strokes, stroke] },
      }));
      setAuthorMode("none");
      setPendingJoints([]);
      return;
    }

    const next = [...pendingJoints, best.name].slice(0, 3) as JointName[];
    setPendingJoints(next);
    if (next.length === 3) {
      const stroke: GeometryStroke = {
        id: newStrokeId("tri"),
        type: "triangle",
        joints: [next[0], next[1], next[2]],
      };
      setRecipe((r) => ({
        ...r,
        geometry: { ...r.geometry, strokes: [...r.geometry.strokes, stroke] },
      }));
      setPendingJoints([]);
      setAuthorMode("none");
    }
  };

  const commitSegment = () => {
    if (pendingJoints.length !== 2) return;
    const stroke: GeometryStroke = {
      id: newStrokeId("seg"),
      type: "segment",
      joints: [pendingJoints[0], pendingJoints[1]],
    };
    setRecipe((r) => ({
      ...r,
      geometry: { ...r.geometry, strokes: [...r.geometry.strokes, stroke] },
    }));
    setPendingJoints([]);
    setAuthorMode("none");
  };

  const stopPlay = () => {
    scrubRef.current?.stop();
    scrubRef.current = null;
    setPlaying(false);
    playerRef.current?.pause();
  };

  const onPlay = async () => {
    if (playing) {
      stopPlay();
      return;
    }
    if (!primitives.length) {
      setStatus("No geometry to play — enable auto or add strokes");
      return;
    }
    setPlaying(true);
    setStatus("Playing…");
    try {
      scrubRef.current = await playGeometryScrub({
        primitives,
        sound: recipe.sound,
        onFrame: (f) => {
          const frame = Math.min(
            durationInFrames - 1,
            Math.floor(f.t * (durationInFrames - 1))
          );
          playerRef.current?.seekTo(frame);
        },
        onDone: () => {
          setPlaying(false);
          setStatus("Done");
          scrubRef.current = null;
          playerRef.current?.seekTo(durationInFrames - 1);
        },
      });
    } catch (err) {
      setPlaying(false);
      setStatus(err instanceof Error ? err.message : "Audio failed");
    }
  };

  const onUploadFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    stopPlay();
    setStatus("Analyzing pose…");
    const url = URL.createObjectURL(file);
    const isVideo = file.type.startsWith("video/");
    try {
      const { detector } = await loadPoseDetectionModel("webgl");
      if (isVideo) {
        const video = document.createElement("video");
        video.src = url;
        video.muted = true;
        await video.play().catch(() => undefined);
        video.pause();
        await new Promise<void>((res) => {
          if (video.readyState >= 1) res();
          else video.onloadedmetadata = () => res();
        });
        const plateW = video.videoWidth || 1080;
        const plateH = video.videoHeight || 1920;
        const durationSec = video.duration || 1;
        const sampleCount = Math.min(
          24,
          Math.max(1, Math.floor(durationSec * 4))
        );
        const posesLocal: { keypoints: any[] }[] = [];
        for (let i = 0; i < sampleCount; i++) {
          const t =
            (i / Math.max(1, sampleCount - 1)) *
            Math.max(0.01, durationSec - 0.05);
          video.currentTime = t;
          await new Promise<void>((res) => {
            const onSeek = () => {
              video.removeEventListener("seeked", onSeek);
              res();
            };
            video.addEventListener("seeked", onSeek);
            setTimeout(res, 200);
          });
          const detected = await detector.estimatePoses(video);
          const kp = detected[0]?.keypoints ?? [];
          posesLocal.push({
            keypoints: kp.map((k) => ({
              x: k.x,
              y: k.y,
              score: k.score,
              name: k.name,
            })),
          });
        }
        setUpload({
          url,
          kind: "video",
          poses: posesLocal,
          plateW,
          plateH,
          durationSec,
        });
        setRecipe((r) => ({
          ...r,
          source: { kind: "upload", mediaId: file.name },
          frameIndex: Math.floor(posesLocal.length / 2),
          name: file.name,
        }));
        setTab("upload");
        setStatus(`Upload ready · ${posesLocal.length} frames`);
      } else {
        const img = new Image();
        img.src = url;
        await new Promise<void>((res, rej) => {
          img.onload = () => res();
          img.onerror = () => rej(new Error("Image load failed"));
        });
        const detected = await detector.estimatePoses(img);
        const kp = detected[0]?.keypoints ?? [];
        setUpload({
          url,
          kind: "image",
          poses: [
            {
              keypoints: kp.map((k) => ({
                x: k.x,
                y: k.y,
                score: k.score,
                name: k.name,
              })),
            },
          ],
          plateW: img.naturalWidth || 1080,
          plateH: img.naturalHeight || 1920,
          durationSec: 0,
        });
        setRecipe((r) => ({
          ...r,
          source: { kind: "upload", mediaId: file.name },
          frameIndex: 0,
          name: file.name,
        }));
        setTab("upload");
        setStatus(
          kp.length ? "Upload ready · pose detected" : "Upload ready · no pose"
        );
      }
    } catch (err) {
      setStatus(err instanceof Error ? err.message : "Pose analysis failed");
    }
  };

  const inputProps = useMemo(
    () => ({
      plateUrl: stillUrl,
      primitives,
      sound: recipe.sound,
      hud: recipe.hud,
    }),
    [stillUrl, primitives, recipe.sound, recipe.hud]
  );

  const activityOptions = items.filter((i) => i.hasReplayPayload !== false);

  return (
    <div
      className="fixed inset-0 z-50 box-border flex overflow-hidden bg-[color:var(--background)] text-[color:var(--foreground)]"
      style={{
        height: "100dvh",
        width: "100vw",
        flexDirection: desktop ? "row" : "column",
      }}
    >
      {/* Hidden media used only to capture stills for Remotion */}
      {(tab === "activity" ? hydration?.videoUrl : null) && (
        <video
          ref={videoRef}
          src={hydration?.videoUrl ?? undefined}
          className="hidden"
          muted
          playsInline
          crossOrigin="anonymous"
          onLoadedData={() => void captureStill()}
        />
      )}
      {tab === "upload" && upload?.kind === "video" && (
        <video
          ref={videoRef}
          src={upload.url}
          className="hidden"
          muted
          playsInline
          onLoadedData={() => void captureStill()}
        />
      )}
      {tab === "upload" && upload?.kind === "image" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={imageRef}
          src={upload.url}
          alt=""
          className="hidden"
          onLoad={() => void captureStill()}
        />
      )}

      {/* Stage = Remotion composition (plate + geometry + glass HUD) */}
      <div
        className="relative shrink-0 overflow-hidden bg-black"
        style={{
          width: desktop ? previewSize.w : "100%",
          height: desktop ? previewSize.h : previewSize.h,
          flex: desktop
            ? `0 0 ${previewSize.w}px`
            : `0 0 ${previewSize.h}px`,
        }}
      >
        {stillUrl ? (
          <Player
            ref={playerRef}
            key={`${stillUrl}-${recipe.frameIndex}-${primitives.length}`}
            component={GeometryScore}
            inputProps={inputProps}
            durationInFrames={durationInFrames}
            compositionWidth={previewSize.compW}
            compositionHeight={previewSize.compH}
            fps={30}
            style={{ width: previewSize.w, height: previewSize.h }}
            controls={!playing}
            acknowledgeRemotionLicense
          />
        ) : (
          <div
            className="flex h-full w-full items-center justify-center text-sm text-white/40"
            style={{ width: previewSize.w, height: previewSize.h }}
          >
            Load an activity or upload media
          </div>
        )}

        {authorMode !== "none" && (
          <canvas
            ref={hitCanvasRef}
            className="absolute inset-0 z-10 cursor-crosshair"
            style={{ width: previewSize.w, height: previewSize.h }}
            onClick={onHitClick}
          />
        )}
      </div>

      <aside
        className="relative z-20 flex min-h-0 min-w-0 flex-col space-y-3 overflow-y-auto overscroll-contain border-[color:var(--border-secondary)] bg-[color:var(--background)] p-3"
        style={{
          flex: desktop ? "1 1 0%" : "0 0 40dvh",
          width: desktop ? "auto" : "100%",
          minWidth: desktop ? 280 : 0,
          height: desktop ? "100dvh" : "40dvh",
          borderLeft: desktop
            ? "1px solid var(--border-secondary)"
            : undefined,
          borderTop: desktop
            ? undefined
            : "1px solid var(--border-secondary)",
        }}
      >
        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">Geometry Score</h2>
            <span className="truncate text-[10px] text-[color:var(--muted-foreground)]">
              {status}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-md bg-[color:var(--primary)] px-4 py-1.5 text-sm text-[color:var(--primary-foreground)]"
              onClick={() => void onPlay()}
            >
              {playing ? "Stop" : "Play score"}
            </button>
            <button
              type="button"
              className="rounded-md border border-[color:var(--border-secondary)] px-3 py-1.5 text-sm"
              onClick={() => {
                stopPlay();
                playerRef.current?.seekTo(0);
              }}
            >
              Reset
            </button>
          </div>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <div className="flex flex-wrap gap-2">
            {(["activity", "upload"] as SourceTab[]).map((t) => (
              <button
                key={t}
                type="button"
                className={`rounded-md px-3 py-1.5 text-xs capitalize ${
                  tab === t
                    ? "bg-[color:var(--primary)] text-[color:var(--primary-foreground)]"
                    : "border border-[color:var(--border-secondary)]"
                }`}
                onClick={() => setTab(t)}
              >
                {t}
              </button>
            ))}
          </div>
          {tab === "activity" ? (
            <label className="block text-xs">
              Activity
              <select
                className="mt-1 w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-2"
                value={activityId}
                onChange={(e) => setActivityId(e.target.value)}
                disabled={feedLoading}
              >
                <option value="">
                  {feedLoading ? "Loading…" : "Select…"}
                </option>
                {activityOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title || item.id}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label className="block text-xs">
              Photo or video
              <input
                type="file"
                accept="image/*,video/*"
                className="mt-1 block w-full text-xs"
                onChange={(e) => void onUploadFile(e)}
              />
            </label>
          )}
          <label className="block text-xs">
            Frame · {frameIndex}
            <input
              type="range"
              min={0}
              max={Math.max(0, poses.length - 1)}
              value={frameIndex}
              className="mt-1 w-full"
              onChange={(e) => {
                setRecipe((r) => ({
                  ...r,
                  frameIndex: Number(e.target.value),
                }));
              }}
            />
          </label>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Geometry</h2>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={recipe.geometry.auto.mobilityAxes}
              onChange={(e) =>
                setRecipe((r) => ({
                  ...r,
                  geometry: {
                    ...r.geometry,
                    auto: {
                      ...r.geometry.auto,
                      mobilityAxes: e.target.checked,
                    },
                  },
                }))
              }
            />
            Auto axes
          </label>
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={recipe.geometry.auto.mobilityArcs}
              onChange={(e) =>
                setRecipe((r) => ({
                  ...r,
                  geometry: {
                    ...r.geometry,
                    auto: {
                      ...r.geometry.auto,
                      mobilityArcs: e.target.checked,
                    },
                  },
                }))
              }
            />
            Auto shoulder arcs
          </label>
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              className={`rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs ${
                authorMode === "connect"
                  ? "bg-[color:var(--primary)] text-[color:var(--primary-foreground)]"
                  : ""
              }`}
              onClick={() => {
                setAuthorMode("connect");
                setPendingJoints([]);
              }}
            >
              Connect joints
            </button>
            <button
              type="button"
              className={`rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs ${
                authorMode === "axis-h"
                  ? "bg-[color:var(--primary)] text-[color:var(--primary-foreground)]"
                  : ""
              }`}
              onClick={() => setAuthorMode("axis-h")}
            >
              + H axis
            </button>
            <button
              type="button"
              className={`rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs ${
                authorMode === "axis-v"
                  ? "bg-[color:var(--primary)] text-[color:var(--primary-foreground)]"
                  : ""
              }`}
              onClick={() => setAuthorMode("axis-v")}
            >
              + V axis
            </button>
            <button
              type="button"
              className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs"
              onClick={() => {
                setAuthorMode("none");
                setPendingJoints([]);
              }}
            >
              Cancel
            </button>
          </div>
          {authorMode === "connect" && (
            <div className="text-[11px] text-[color:var(--muted-foreground)]">
              Click joints on the stage: 2 → segment, 3 → triangle. Pending:{" "}
              {pendingJoints.join(" → ") || "—"}
              {pendingJoints.length === 2 && (
                <button
                  type="button"
                  className="ml-2 underline"
                  onClick={commitSegment}
                >
                  Commit segment
                </button>
              )}
            </div>
          )}
          {recipe.geometry.strokes.length > 0 && (
            <ul className="max-h-32 space-y-1 overflow-auto text-[11px] text-[color:var(--muted-foreground)]">
              {recipe.geometry.strokes.map((s) => (
                <li key={s.id} className="flex justify-between gap-2">
                  <span>
                    {s.type}
                    {s.type === "segment"
                      ? `: ${s.joints.join("–")}`
                      : s.type === "triangle"
                        ? `: ${s.joints.join("–")}`
                        : `: ${s.joint} ${s.orient}`}
                  </span>
                  <button
                    type="button"
                    className="opacity-60 hover:opacity-100"
                    onClick={() =>
                      setRecipe((r) => ({
                        ...r,
                        geometry: {
                          ...r.geometry,
                          strokes: r.geometry.strokes.filter(
                            (x) => x.id !== s.id
                          ),
                        },
                      }))
                    }
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">
            Sound · {keyLabel(recipe.sound)}
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs">
              Key
              <select
                className="mt-1 w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1.5"
                value={recipe.sound.keyRoot}
                onChange={(e) =>
                  setRecipe((r) => ({
                    ...r,
                    sound: { ...r.sound, keyRoot: Number(e.target.value) },
                  }))
                }
              >
                {Array.from({ length: 12 }, (_, i) => (
                  <option key={i} value={i}>
                    {
                      [
                        "C",
                        "C#",
                        "D",
                        "D#",
                        "E",
                        "F",
                        "F#",
                        "G",
                        "G#",
                        "A",
                        "A#",
                        "B",
                      ][i]
                    }
                  </option>
                ))}
              </select>
            </label>
            <label className="text-xs">
              Scale
              <select
                className="mt-1 w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1.5"
                value={recipe.sound.scale}
                onChange={(e) =>
                  setRecipe((r) => ({
                    ...r,
                    sound: {
                      ...r.sound,
                      scale: e.target.value as GeometryScaleName,
                    },
                  }))
                }
              >
                <option value="minor">minor</option>
                <option value="major">major</option>
                <option value="dorian">dorian</option>
                <option value="pentatonic">pentatonic</option>
              </select>
            </label>
          </div>
          <label className="block text-xs">
            Scrub duration · {recipe.sound.scrubDurationSec}s
            <input
              type="range"
              min={2}
              max={12}
              step={0.5}
              value={recipe.sound.scrubDurationSec}
              className="mt-1 w-full"
              onChange={(e) =>
                setRecipe((r) => ({
                  ...r,
                  sound: {
                    ...r.sound,
                    scrubDurationSec: Number(e.target.value),
                  },
                }))
              }
            />
          </label>
          <label className="block text-xs">
            Octave · {recipe.sound.octave}
            <input
              type="range"
              min={2}
              max={5}
              value={recipe.sound.octave}
              className="mt-1 w-full"
              onChange={(e) =>
                setRecipe((r) => ({
                  ...r,
                  sound: { ...r.sound, octave: Number(e.target.value) },
                }))
              }
            />
          </label>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">HUD</h2>
          {(
            [
              ["showNotes", "Notes"],
              ["showKey", "Key"],
              ["showScrubReadout", "Scrub readout"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={recipe.hud[key]}
                onChange={(e) =>
                  setRecipe((r) => ({
                    ...r,
                    hud: { ...r.hud, [key]: e.target.checked },
                  }))
                }
              />
              {label}
            </label>
          ))}
        </section>

        <p className="pb-6 text-[11px] leading-relaxed text-[color:var(--muted-foreground)]">
          Stage is the Remotion composition (plate + geometry + glass HUD).
          Tone play seeks the same player. Connect mode overlays joint hits.
        </p>
      </aside>
    </div>
  );
}

export default function GeometryScorePage() {
  return (
    <PartnerGate>
      <GeometryScoreInner />
    </PartnerGate>
  );
}
