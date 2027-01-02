"use client";

import {
  startTransition,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";
import ExportPanelSelect from "../../../components/ExportPanelSelect";
import PartnerGate from "../../../components/partner/PartnerGate";
import { useAccount } from "../../../contexts/MockAuthContext";
import {
  activityFrostKnobs,
  captureVideoFrame,
  ghostFramesFromHistory,
  kyleeActivityFrostKnobs,
  overlaysFromVisualConfig,
  pushGhostHistory,
} from "../../../lib/frostLab/activityFrost";
import {
  isValidBackgroundPairing,
  MOVA_BEHIND_SOURCE_OPTIONS,
  MOVA_PEEK_SOURCE_OPTIONS,
} from "../../../lib/frostLab/kyleeFrostLook";
import {
  composeFrostFrame,
  type FrostAssets,
} from "../../../lib/frostLab/composeFrost";
import {
  defaultFrostText,
  defaultOverlayLayer,
  mergeKnobs,
} from "../../../lib/frostLab/defaults";
import {
  AnatomyReel,
  anatomyFrameIndexAtTime,
  fetchAnatomyBatchStatus,
  fetchAnatomyFrameSkip,
  startAnatomyBatch,
  type AnatomyBatchProgress,
} from "../../../lib/frostLab/activityAnatomyCache";
import {
  fetchMatteBatchStatus,
  MatteReel,
  startMatteBatch,
  type MatteBatchProgress,
} from "../../../lib/frostLab/activityMatteCache";
import type {
  AnatomyStyle,
  FrostGrade,
  FrostKnobs,
  FrostOverlayLayer,
  FrostSource,
  FrostTypeface,
  PeekBleedEdge,
} from "../../../lib/frostLab/types";
import {
  ANATOMY_STYLES,
  FROST_TYPEFACES,
  FROST_H,
  FROST_W,
  PEEK_BLEED_EDGES,
  normalizePeekBleed,
} from "../../../lib/frostLab/types";
import {
  loadActivityHydration,
  type OpenMoveActivityHydration,
} from "../../../lib/loadActivityHydration";
import { createClient } from "../../../lib/supabase/client";
import { useAccountActivityFeed } from "../../../lib/useAccountActivityFeed";
import {
  SKELETON_BONE_OPTIONS,
  SKELETON_JOINT_OPTIONS,
  skeletonIndicesFromKeys,
  skeletonJointKeysFromIndices,
  optionKeysForSide,
} from "../../motion-explore/effect-config/jointOptions";

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-xs text-[color:var(--muted-foreground)]">
      <span className="flex justify-between gap-2">
        <span>{props.label}</span>
        <span className="tabular-nums text-[color:var(--foreground)]">
          {Number.isInteger(props.step) || props.step === 1
            ? props.value
            : props.value.toFixed(2)}
        </span>
      </span>
      <input
        type="range"
        className="mt-1 w-full accent-[color:var(--primary)]"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function toggleKey(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

function OverlayLayerEditor(props: {
  title: string;
  hint: string;
  layer: FrostOverlayLayer;
  onChange: (layer: FrostOverlayLayer) => void;
}) {
  const { onChange } = props;
  const l = defaultOverlayLayer(props.layer);
  const boneKeys = l.selectedBones ?? SKELETON_BONE_OPTIONS.map((o) => o.key);
  const jointKeys = skeletonJointKeysFromIndices(
    l.selectedJoints ?? SKELETON_JOINT_OPTIONS.map((o) => Number(o.key))
  );
  return (
    <div className="space-y-2 rounded border border-[color:var(--border-secondary)] p-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-medium">{props.title}</div>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            {props.hint}
          </p>
        </div>
        <label className="flex items-center gap-1 text-[11px]">
          <input
            type="checkbox"
            checked={l.enabled}
            onChange={(e) => onChange({ ...l, enabled: e.target.checked })}
          />
          On
        </label>
      </div>
      {l.enabled && (
        <>
          <div className="flex flex-wrap gap-3 text-[11px]">
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.skeleton}
                onChange={(e) =>
                  onChange({ ...l, skeleton: e.target.checked })
                }
              />
              Skeleton
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.mobility}
                onChange={(e) =>
                  onChange({ ...l, mobility: e.target.checked })
                }
              />
              Mobility
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.showBones !== false}
                onChange={(e) =>
                  onChange({ ...l, showBones: e.target.checked })
                }
              />
              Bones
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.showJoints !== false}
                onChange={(e) =>
                  onChange({ ...l, showJoints: e.target.checked })
                }
              />
              Joints
            </label>
          </div>
          <Slider
            label="Opacity"
            value={l.opacity}
            min={0}
            max={1}
            step={0.05}
            onChange={(opacity) => onChange({ ...l, opacity })}
          />
          <Slider
            label="Bone weight"
            value={l.boneWeight}
            min={1}
            max={12}
            step={1}
            onChange={(boneWeight) => onChange({ ...l, boneWeight })}
          />
          <Slider
            label="Joint size"
            value={l.jointSize}
            min={1}
            max={16}
            step={1}
            onChange={(jointSize) => onChange({ ...l, jointSize })}
          />
          <label className="block space-y-1 text-[11px]">
            <span>Line</span>
            <ExportPanelSelect
              aria-label="Bone line style"
              value={l.boneLineStyle ?? "solid"}
              onSelect={(v) =>
                onChange({
                  ...l,
                  boneLineStyle: v as FrostOverlayLayer["boneLineStyle"],
                })
              }
              options={[
                { value: "solid", label: "Solid" },
                { value: "dashed", label: "Dashed" },
                { value: "dotted", label: "Dotted" },
              ]}
            />
          </label>
          <div className="flex flex-wrap gap-3 text-[11px]">
            <label className="flex items-center gap-1">
              Bones
              <input
                type="color"
                value={l.boneColor}
                onChange={(e) =>
                  onChange({ ...l, boneColor: e.target.value })
                }
              />
            </label>
            <label className="flex items-center gap-1">
              Joints
              <input
                type="color"
                value={l.jointColor}
                onChange={(e) =>
                  onChange({ ...l, jointColor: e.target.value })
                }
              />
            </label>
            <label className="flex items-center gap-1">
              Axes
              <input
                type="color"
                value={l.axisColor}
                onChange={(e) =>
                  onChange({ ...l, axisColor: e.target.value })
                }
              />
            </label>
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px]">
              <span className="font-medium">Bones</span>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedBones: SKELETON_BONE_OPTIONS.map((o) => o.key),
                  })
                }
              >
                All
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() => onChange({ ...l, selectedBones: [] })}
              >
                None
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedBones: optionKeysForSide(
                      SKELETON_BONE_OPTIONS,
                      "left"
                    ),
                  })
                }
              >
                L
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedBones: optionKeysForSide(
                      SKELETON_BONE_OPTIONS,
                      "right"
                    ),
                  })
                }
              >
                R
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {SKELETON_BONE_OPTIONS.map((o) => {
                const on = boneKeys.includes(o.key);
                return (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={on}
                    className={`rounded border px-1.5 py-0.5 text-[10px] ${
                      on
                        ? "border-[color:var(--foreground)] bg-[color:var(--foreground)] text-[color:var(--background)]"
                        : "border-[color:var(--border-secondary)] text-[color:var(--muted-foreground)]"
                    }`}
                    onClick={() =>
                      onChange({
                        ...l,
                        selectedBones: toggleKey(boneKeys, o.key),
                      })
                    }
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px]">
              <span className="font-medium">Joints</span>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedJoints: SKELETON_JOINT_OPTIONS.map((o) =>
                      Number(o.key)
                    ),
                  })
                }
              >
                All
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() => onChange({ ...l, selectedJoints: [] })}
              >
                None
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedJoints: skeletonIndicesFromKeys(
                      optionKeysForSide(SKELETON_JOINT_OPTIONS, "left")
                    ),
                  })
                }
              >
                L
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedJoints: skeletonIndicesFromKeys(
                      optionKeysForSide(SKELETON_JOINT_OPTIONS, "right")
                    ),
                  })
                }
              >
                R
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {SKELETON_JOINT_OPTIONS.map((o) => {
                const on = jointKeys.includes(o.key);
                return (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={on}
                    className={`rounded border px-1.5 py-0.5 text-[10px] ${
                      on
                        ? "border-[color:var(--foreground)] bg-[color:var(--foreground)] text-[color:var(--background)]"
                        : "border-[color:var(--border-secondary)] text-[color:var(--muted-foreground)]"
                    }`}
                    onClick={() => {
                      const nextKeys = toggleKey(jointKeys, o.key);
                      onChange({
                        ...l,
                        selectedJoints: skeletonIndicesFromKeys(nextKeys),
                      });
                    }}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function FrostLabMovaInner() {
  const { isAuthenticated } = useAccount();
  const { items, loading: feedLoading, error: feedError } =
    useAccountActivityFeed();
  const [activityId, setActivityId] = useState("");
  const [hydration, setHydration] = useState<OpenMoveActivityHydration | null>(
    null
  );
  const [status, setStatus] = useState("");
  const [knobs, setKnobs] = useState<FrostKnobs>(() => activityFrostKnobs());
  const deferredKnobs = useDeferredValue(knobs);
  const [playing, setPlaying] = useState(false);
  const [tSec, setTSec] = useState(0);
  const [duration, setDuration] = useState(0);
  /** Full-fps local matte bake — enables Nico-style bleed. */
  const [usePersonMattes, setUsePersonMattes] = useState(true);
  const [matteProgress, setMatteProgress] = useState<MatteBatchProgress | null>(
    null
  );
  /** Decoded frames warm in RAM (sync scrub/play). */
  const [matteWarm, setMatteWarm] = useState({ warm: 0, available: 0 });
  const [anatomyProgress, setAnatomyProgress] =
    useState<AnatomyBatchProgress | null>(null);
  const [anatomyWarm, setAnatomyWarm] = useState({ warm: 0, available: 0 });
  const [anatomyFrameNote, setAnatomyFrameNote] = useState("");
  const [pairingNote, setPairingNote] = useState("");
  const [composeMs, setComposeMs] = useState<number | null>(null);
  const composeMsEmaRef = useRef(0);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLCanvasElement | null>(null);
  const ghostHistoryRef = useRef<HTMLCanvasElement[]>([]);
  const lastGhostTRef = useRef(-1);
  const rafRef = useRef<number | null>(null);
  const matteReelRef = useRef<MatteReel | null>(null);
  const matteWarmGenRef = useRef(0);
  const anatomyReelRef = useRef<AnatomyReel | null>(null);
  const anatomyWarmGenRef = useRef(0);

  const GHOST_HISTORY_MAX = 16;
  const matteFps =
    matteProgress?.fps && matteProgress.fps > 0 ? matteProgress.fps : 30;
  const matteReady =
    usePersonMattes &&
    (matteProgress?.status === "done" ||
      (matteProgress?.status === "running" && (matteProgress.done ?? 0) > 0));
  const anatomySourceOn =
    knobs.peek.source === "skeleton_anatomy" ||
    knobs.behind.source === "skeleton_anatomy";
  const anatomyStyle = (knobs.anatomyStyle || "xray") as AnatomyStyle;
  const anatomyFps =
    anatomyProgress?.fps && anatomyProgress.fps > 0 ? anatomyProgress.fps : 30;
  const anatomyReady =
    anatomySourceOn &&
    (anatomyProgress?.status === "done" ||
      (anatomyProgress?.status === "running" && (anatomyProgress.done ?? 0) > 0));

  const updateKnobs = (patch: Partial<FrostKnobs>) => {
    startTransition(() => {
      setKnobs((k) => mergeKnobs(k, patch));
    });
  };

  // Load activity hydration + seed overlays from saved visualConfig
  useEffect(() => {
    if (!activityId || !isAuthenticated) {
      setHydration(null);
      return;
    }
    let cancelled = false;
    setStatus("Loading activity…");
    ghostHistoryRef.current = [];
    lastGhostTRef.current = -1;
    matteReelRef.current?.dispose();
    matteReelRef.current = null;
    matteWarmGenRef.current += 1;
    setMatteProgress(null);
    setMatteWarm({ warm: 0, available: 0 });
    anatomyReelRef.current?.dispose();
    anatomyReelRef.current = null;
    anatomyWarmGenRef.current += 1;
    setAnatomyProgress(null);
    setAnatomyWarm({ warm: 0, available: 0 });
    setAnatomyFrameNote("");
    const supabase = createClient();
    void loadActivityHydration(supabase, activityId).then(({ data, error }) => {
      if (cancelled) return;
      if (error || !data) {
        setHydration(null);
        setStatus(error || "Activity load failed");
        return;
      }
      setHydration(data);
      setKnobs((prev) =>
        mergeKnobs(activityFrostKnobs(), {
          overlays: overlaysFromVisualConfig(data.visualConfig),
          chrome: prev.chrome,
        })
      );
      setTSec(0);
      if (!data.videoUrl) {
        setStatus("Activity has no video (metrics-only)");
        return;
      }
      setStatus(data.headerTitle || data.sessionLabel || "Ready");
    });
    return () => {
      cancelled = true;
    };
  }, [activityId, isAuthenticated]);

  // On activity select: start/resume full-fps matte bake; poll until done
  useEffect(() => {
    if (!usePersonMattes || !activityId || !hydration?.videoUrl) {
      return;
    }
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const tick = async () => {
      const st = await fetchMatteBatchStatus(activityId);
      if (cancelled) return;
      setMatteProgress(st);
      if (st.status === "done") {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        return;
      }
      if (st.status === "running") return;
      // missing / idle / error → start or resume
      const started = await startMatteBatch({
        activityId,
        videoUrl: hydration.videoUrl!,
      });
      if (cancelled) return;
      setMatteProgress(started);
    };

    void tick();
    pollTimer = setInterval(() => {
      void fetchMatteBatchStatus(activityId).then((st) => {
        if (cancelled) return;
        setMatteProgress(st);
        if (st.status === "done" && pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      });
    }, 2000);

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [usePersonMattes, activityId, hydration?.videoUrl]);

  // Bake anatomical plates when peek/behind uses skeleton (anatomical)
  useEffect(() => {
    if (!anatomySourceOn) {
      return;
    }
    if (!activityId) {
      setAnatomyProgress({
        status: "missing",
        done: 0,
        total: 0,
        fps: 0,
        error: "Pick an activity to bake anatomical plates",
      });
      return;
    }
    if (!hydration?.videoUrl) {
      setAnatomyProgress({
        status: "error",
        done: 0,
        total: 0,
        fps: 0,
        error: "Activity has no video — anatomical skeleton needs MediaPipe pose from frames",
      });
      return;
    }
    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;

    const tick = async () => {
      const st = await fetchAnatomyBatchStatus(activityId);
      if (cancelled) return;
      setAnatomyProgress(st);
      if (st.status === "done") {
        if (pollTimer) clearInterval(pollTimer);
        pollTimer = null;
        return;
      }
      if (st.status === "running") return;
      const started = await startAnatomyBatch({
        activityId,
        videoUrl: hydration.videoUrl!,
      });
      if (cancelled) return;
      setAnatomyProgress(started);
    };

    void tick();
    pollTimer = setInterval(() => {
      void fetchAnatomyBatchStatus(activityId).then((st) => {
        if (cancelled) return;
        setAnatomyProgress(st);
        if (st.status === "done" && pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
      });
    }, 2000);

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [anatomySourceOn, activityId, hydration?.videoUrl]);

  const paint = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < 2) return;
    const frame = captureVideoFrame(video, frameRef.current ?? undefined);
    frameRef.current = frame;
    const t = video.currentTime || 0;
    // Reset trail buffer on big seeks; sample history while time advances
    if (lastGhostTRef.current >= 0 && Math.abs(t - lastGhostTRef.current) > 0.35) {
      ghostHistoryRef.current = [];
    }
    if (t !== lastGhostTRef.current) {
      pushGhostHistory(ghostHistoryRef.current, frame, GHOST_HISTORY_MAX);
      lastGhostTRef.current = t;
    }
    const ghostFrames = ghostFramesFromHistory(
      ghostHistoryRef.current,
      deferredKnobs.ghost.lags
    );
    const mattes =
      usePersonMattes && matteReelRef.current
        ? matteReelRef.current.mattesForPlayhead(
            t,
            matteFps,
            deferredKnobs.ghost.lags
          )
        : new Map();
    const anatomyCount =
      anatomyProgress?.total || anatomyReelRef.current?.frames.length || 0;
    const paintAnatomy =
      deferredKnobs.peek.source === "skeleton_anatomy" ||
      deferredKnobs.behind.source === "skeleton_anatomy";
    const skeletonAnatomy =
      paintAnatomy && anatomyReelRef.current
        ? anatomyReelRef.current.plateAtTime(t, anatomyFps, anatomyCount)
        : null;
    const assets: FrostAssets = {
      clean: frame,
      skeleton: null,
      skeletonAnatomy,
      mattes,
      ghostFrames,
      visualConfig: hydration?.visualConfig ?? null,
      poses: hydration?.poses ?? [],
      tSec: t,
      poseTimestamps: hydration?.poseTimestamps ?? null,
      frameIntervalSec: hydration?.frameIntervalSec ?? null,
      durationSec: video.duration || null,
      playbackPixelSize: hydration?.playbackPixelSize ?? null,
    };
    const t0 = performance.now();
    composeFrostFrame(canvas, assets, deferredKnobs);
    const ms = performance.now() - t0;
    composeMsEmaRef.current =
      composeMsEmaRef.current === 0
        ? ms
        : composeMsEmaRef.current * 0.85 + ms * 0.15;
    setComposeMs(composeMsEmaRef.current);
  };

  const peekSourceOptions = MOVA_PEEK_SOURCE_OPTIONS.map((opt) => ({
    ...opt,
    disabled: !isValidBackgroundPairing(opt.value, knobs.behind.source),
  }));

  const behindSourceOptions = MOVA_BEHIND_SOURCE_OPTIONS.map((opt) => ({
    ...opt,
    disabled: !isValidBackgroundPairing(knobs.peek.source, opt.value),
  }));

  const applyPeekSource = (source: FrostSource) => {
    if (!isValidBackgroundPairing(source, knobs.behind.source)) {
      setPairingNote(
        "Stylized peek cannot match stylized frost (ASCII on ASCII, bands on bands). Scene on scene is OK."
      );
      return;
    }
    setPairingNote("");
    const graded =
      source === "body_graded" ||
      source === "ascii_graded" ||
      source === "color_bands_graded";
    updateKnobs({
      peek: {
        ...knobs.peek,
        source,
        ...(graded ? { grade: "none", gradeStrength: 0 } : {}),
      },
      ...(source === "skeleton_anatomy" ? { anatomyStyle: "xray" } : {}),
    });
  };

  const applyBehindSource = (source: FrostSource) => {
    if (!isValidBackgroundPairing(knobs.peek.source, source)) {
      setPairingNote(
        "Stylized frost cannot match stylized peek. Pick scene, ASCII, or bands on only one side."
      );
      return;
    }
    setPairingNote("");
    updateKnobs({
      behind: { ...knobs.behind, source },
      ...(source === "skeleton_anatomy" ? { anatomyStyle: "xray" } : {}),
    });
  };

  // Scrub / play loop
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onMeta = () => setDuration(video.duration || 0);
    const onTime = () => {
      setTSec(video.currentTime || 0);
      if (!playing) paint();
    };
    video.addEventListener("loadedmetadata", onMeta);
    video.addEventListener("seeked", onTime);
    video.addEventListener("timeupdate", onTime);
    return () => {
      video.removeEventListener("loadedmetadata", onMeta);
      video.removeEventListener("seeked", onTime);
      video.removeEventListener("timeupdate", onTime);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hydration?.videoUrl, playing, deferredKnobs]);

  useEffect(() => {
    if (!playing) {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      paint();
      return;
    }
    const tick = () => {
      paint();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, deferredKnobs, hydration]);

  useEffect(() => {
    paint();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deferredKnobs]);

  // Prefetch baked mattes into RAM; paint reads sync by frame index
  useEffect(() => {
    if (!usePersonMattes) {
      matteReelRef.current?.dispose();
      matteReelRef.current = null;
      setMatteWarm({ warm: 0, available: 0 });
      paint();
      return;
    }
    if (!activityId || !matteReady) return;
    const available = matteProgress?.done ?? 0;
    const total = matteProgress?.total ?? available;
    if (available <= 0) return;

    let reel = matteReelRef.current;
    if (!reel || reel.activityId !== activityId) {
      reel?.dispose();
      reel = new MatteReel(activityId, total);
      matteReelRef.current = reel;
    } else {
      reel.ensureCapacity(total);
    }

    const gen = ++matteWarmGenRef.current;
    const preferAround = Math.floor(Math.max(0, tSec) * matteFps + 1e-6);
    let lastUi = 0;
    void reel
      .warmAvailable({
        available,
        total,
        preferAround,
        concurrency: 8,
        onProgress: (warm, avail) => {
          if (gen !== matteWarmGenRef.current) return;
          // Throttle React updates; paint can still use frames immediately
          if (warm - lastUi >= 12 || warm >= avail) {
            lastUi = warm;
            setMatteWarm({ warm, available: avail });
            paint();
          }
        },
      })
      .then(() => {
        if (gen !== matteWarmGenRef.current) return;
        setMatteWarm({
          warm: reel!.warmCount,
          available,
        });
        paint();
      });

    return () => {
      /* gen bump cancels in-flight decode ownership; keep reel for scrub */
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    usePersonMattes,
    activityId,
    matteReady,
    matteProgress?.done,
    matteProgress?.total,
    matteProgress?.status,
  ]);

  // Prefetch baked anatomy plates for the current style
  useEffect(() => {
    if (!anatomySourceOn) {
      anatomyReelRef.current?.dispose();
      anatomyReelRef.current = null;
      setAnatomyWarm({ warm: 0, available: 0 });
      paint();
      return;
    }
    if (!activityId || !anatomyReady) return;
    const available = anatomyProgress?.done ?? 0;
    const total = anatomyProgress?.total ?? available;
    if (available <= 0) return;

    let reel = anatomyReelRef.current;
    if (
      !reel ||
      reel.activityId !== activityId ||
      reel.style !== anatomyStyle
    ) {
      reel?.dispose();
      reel = new AnatomyReel(activityId, anatomyStyle, total);
      anatomyReelRef.current = reel;
    } else {
      reel.ensureCapacity(total);
    }

    const gen = ++anatomyWarmGenRef.current;
    const preferAround = Math.floor(Math.max(0, tSec) * anatomyFps + 1e-6);
    let lastUi = 0;
    void reel
      .warmAvailable({
        available,
        total,
        preferAround,
        concurrency: 6,
        bakeDone: anatomyProgress?.status === "done",
        onProgress: (warm, avail) => {
          if (gen !== anatomyWarmGenRef.current) return;
          if (warm - lastUi >= 8 || warm >= avail) {
            lastUi = warm;
            setAnatomyWarm({ warm, available: avail });
            paint();
          }
        },
      })
      .then(() => {
        if (gen !== anatomyWarmGenRef.current) return;
        setAnatomyWarm({
          warm: reel!.warmCount,
          available,
        });
        paint();
      });

    return () => {
      /* gen bump cancels in-flight decode ownership; keep reel for scrub */
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    anatomySourceOn,
    activityId,
    anatomyReady,
    anatomyStyle,
    anatomyProgress?.done,
    anatomyProgress?.total,
    anatomyProgress?.status,
  ]);

  useEffect(() => {
    if (!anatomySourceOn || !anatomyReady || playing) return;
    const reel = anatomyReelRef.current;
    if (!reel || reel.activityId !== activityId || reel.style !== anatomyStyle)
      return;
    const available = anatomyProgress?.done ?? 0;
    if (available <= 0) return;
    const gen = anatomyWarmGenRef.current;
    const preferAround = Math.floor(Math.max(0, tSec) * anatomyFps + 1e-6);
    const timer = setTimeout(() => {
      void reel
        .warmAvailable({
          available,
          total: anatomyProgress?.total ?? available,
          preferAround,
          concurrency: 4,
          bakeDone: anatomyProgress?.status === "done",
          onProgress: (warm, avail) => {
            if (gen !== anatomyWarmGenRef.current) return;
            setAnatomyWarm({ warm, available: avail });
          },
        })
        .then(() => {
          if (gen !== anatomyWarmGenRef.current) return;
          paint();
        });
    }, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tSec, playing, anatomyStyle]);

  useEffect(() => {
    if (!anatomySourceOn || !activityId) {
      setAnatomyFrameNote("");
      return;
    }
    if (!hydration?.videoUrl) {
      setAnatomyFrameNote(
        "Activity has no video — anatomical skeleton is not drawn"
      );
      return;
    }
    const reel = anatomyReelRef.current;
    const total = anatomyProgress?.total ?? reel?.frames.length ?? 0;
    const idx = anatomyFrameIndexAtTime(tSec, anatomyFps, total);
    const plate = reel?.plateAtTime(tSec, anatomyFps, total) ?? null;
    if (plate) {
      setAnatomyFrameNote("");
      return;
    }
    if (anatomyProgress?.status === "running" || anatomyProgress?.status === "idle") {
      setAnatomyFrameNote("Anatomical plate not baked for this frame yet");
      return;
    }
    if (anatomyProgress?.status !== "done") {
      setAnatomyFrameNote("");
      return;
    }
    let cancelled = false;
    void fetchAnatomyFrameSkip(activityId, idx).then((skip) => {
      if (cancelled) return;
      if (skip.skipped) {
        setAnatomyFrameNote(
          skip.reason === "no pose"
            ? "No pose on this frame — anatomical skeleton omitted"
            : `No anatomical plate on this frame (${skip.reason || "skipped"})`
        );
      } else {
        setAnatomyFrameNote("Anatomical plate missing for this frame");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    anatomySourceOn,
    activityId,
    hydration?.videoUrl,
    tSec,
    anatomyFps,
    anatomyProgress?.status,
    anatomyProgress?.total,
    anatomyWarm.warm,
  ]);

  useEffect(() => {
    return () => {
      matteReelRef.current?.dispose();
      matteReelRef.current = null;
      anatomyReelRef.current?.dispose();
      anatomyReelRef.current = null;
    };
  }, []);

  // After scrub settles, prioritize warming frames near the playhead
  useEffect(() => {
    if (!usePersonMattes || !matteReady || playing) return;
    const reel = matteReelRef.current;
    if (!reel || reel.activityId !== activityId) return;
    const available = matteProgress?.done ?? 0;
    if (available <= 0 || reel.warmCount >= available) return;
    const gen = matteWarmGenRef.current;
    const preferAround = Math.floor(Math.max(0, tSec) * matteFps + 1e-6);
    const timer = setTimeout(() => {
      void reel
        .warmAvailable({
          available,
          total: matteProgress?.total ?? available,
          preferAround,
          concurrency: 6,
          onProgress: (warm, avail) => {
            if (gen !== matteWarmGenRef.current) return;
            setMatteWarm({ warm, available: avail });
          },
        })
        .then(() => {
          if (gen !== matteWarmGenRef.current) return;
          paint();
        });
    }, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tSec, playing]);

  const togglePlay = async () => {
    const video = videoRef.current;
    if (!video) return;
    if (playing) {
      video.pause();
      setPlaying(false);
      return;
    }
    try {
      await video.play();
      setPlaying(true);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Play failed");
    }
  };

  const downloadPng = () => {
    paint();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `frost-mova-${activityId || "frame"}-${tSec.toFixed(2)}s.png`;
    a.click();
  };

  const downloadKnobs = () => {
    const blob = new Blob([JSON.stringify(knobs, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `frost-mova-${activityId || "knobs"}.json`;
    a.click();
  };

  const loadKnobsFile = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as
        | FrostKnobs
        | { defaults?: FrostKnobs };
      const incoming =
        raw && typeof raw === "object" && "defaults" in raw && raw.defaults
          ? raw.defaults
          : (raw as FrostKnobs);
      if (!incoming?.peek || !incoming?.behind) {
        throw new Error("Not a frost knob set (need peek + behind)");
      }
      if (
        !isValidBackgroundPairing(
          incoming.peek.source,
          incoming.behind.source
        )
      ) {
        throw new Error(
          "Invalid peek/behind pairing (stylized sources cannot match)"
        );
      }
      setPairingNote("");
      setKnobs(mergeKnobs(activityFrostKnobs(), incoming));
      setStatus(`Loaded ${file.name}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Knob load failed");
    }
  };

  const overlays = knobs.overlays ?? {
    behindGlass: defaultOverlayLayer(),
    peek: defaultOverlayLayer(),
    overGlass: defaultOverlayLayer(),
  };

  return (
    <div className="min-h-screen bg-[color:var(--background)] text-[color:var(--foreground)]">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4 lg:flex-row lg:items-start">
        {/* Sticky preview — same stage size as /partner/frost-lab (Nico) */}
        <div className="lg:sticky lg:top-4 lg:z-10 lg:w-[380px] lg:self-start">
          <div className="flex flex-col items-center gap-3 rounded-xl border border-[color:var(--border-secondary)] bg-[color:var(--card-bg)] p-3 shadow-sm">
            <div className="flex w-full items-center justify-between gap-2">
              <h1 className="text-lg font-semibold tracking-tight">
                Frost lab · Mova
              </h1>
              <span className="text-[10px] text-[color:var(--muted-foreground)]">
                {status || "Pick an activity"}
                {composeMs != null
                  ? ` · compose ~${composeMs.toFixed(1)}ms`
                  : ""}
              </span>
            </div>
            <div
              className="overflow-hidden rounded-lg border border-[color:var(--border-secondary)] bg-black"
              style={{ width: 320, height: 568 }}
            >
              <canvas
                ref={canvasRef}
                width={FROST_W}
                height={FROST_H}
                className="h-full w-full object-contain"
                style={{ width: 320, height: 568 }}
              />
            </div>
            <video
              ref={videoRef}
              key={hydration?.videoUrl || "empty"}
              src={hydration?.videoUrl || undefined}
              className="hidden"
              playsInline
              preload="auto"
              crossOrigin="anonymous"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onEnded={() => setPlaying(false)}
            />
            <div className="flex w-full flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-4 py-1.5 text-sm disabled:opacity-40"
                disabled={!hydration?.videoUrl}
                onClick={() => void togglePlay()}
              >
                {playing ? "Pause" : "Play"}
              </button>
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-4 py-1.5 text-sm disabled:opacity-40"
                disabled={!hydration?.videoUrl}
                onClick={downloadPng}
              >
                Still PNG
              </button>
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-4 py-1.5 text-sm"
                onClick={downloadKnobs}
              >
                Knobs JSON
              </button>
              <label className="cursor-pointer rounded-md border border-[color:var(--border-secondary)] px-4 py-1.5 text-sm">
                Load knobs
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    void loadKnobsFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              <a
                className="rounded-md border border-[color:var(--border-secondary)] px-4 py-1.5 text-sm"
                href="/partner/frost-lab"
              >
                Nico stills
              </a>
            </div>
            <label className="w-full text-xs text-[color:var(--muted-foreground)]">
              Scrub
              <input
                type="range"
                className="mt-1 w-full"
                min={0}
                max={Math.max(0.01, duration)}
                step={0.01}
                value={Math.min(tSec, duration || tSec)}
                disabled={!hydration?.videoUrl}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setTSec(v);
                  const video = videoRef.current;
                  if (video) video.currentTime = v;
                }}
              />
              <span className="mt-0.5 block tabular-nums">
                {tSec.toFixed(2)}s
                {duration ? ` / ${duration.toFixed(2)}s` : ""}
              </span>
            </label>
          </div>
        </div>

        <div className="min-w-0 flex-1 space-y-3">
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Activity</h2>
            <p className="text-[11px] text-[color:var(--muted-foreground)]">
              Partner sandbox — activity video + poses, temporal ghost trails
              (no rembg). Overlays use the same visualConfig painter as Remotion
              / Open Move. No music on this surface.
            </p>
            {!isAuthenticated ? (
              <p className="text-xs text-amber-600">Sign in to load activities.</p>
            ) : (
              <label className="block space-y-1 text-xs">
                <span>Session</span>
                <ExportPanelSelect
                  aria-label="Activity"
                  value={activityId}
                  disabled={feedLoading}
                  searchable
                  searchPlaceholder="Search activities…"
                  placeholder={feedLoading ? "Loading…" : "Select activity…"}
                  onSelect={setActivityId}
                  options={[
                    {
                      value: "",
                      label: feedLoading ? "Loading…" : "Select activity…",
                    },
                    ...items.map((a) => ({
                      value: a.id,
                      label: a.subtitle
                        ? `${a.title} — ${a.subtitle}`
                        : a.title,
                    })),
                  ]}
                  contentClassName="max-h-72"
                />
              </label>
            )}
            {feedError && (
              <p className="text-xs text-red-500">{feedError}</p>
            )}
            {hydration && (
              <p className="text-[11px] text-[color:var(--muted-foreground)]">
                {hydration.poses?.length ?? 0} poses
                {hydration.frameIntervalSec
                  ? ` · ${hydration.frameIntervalSec}s interval`
                  : ""}
                {hydration.visualConfig
                  ? " · has visualConfig"
                  : " · no saved visualConfig"}
              </p>
            )}
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={usePersonMattes}
                onChange={(e) => setUsePersonMattes(e.target.checked)}
              />
              Person mattes (full-fps bake)
            </label>
            <p className="text-[10px] text-[color:var(--muted-foreground)]">
              On select, rembg bakes every frame to disk, then decodes into a
              RAM reel so scrub/play is sync. With mattes, the body draws over
              the peek border; tick bleed edges (multi-select) to spill out.
              {matteProgress
                ? ` · bake ${matteProgress.status}${
                    matteProgress.total
                      ? ` ${matteProgress.done}/${matteProgress.total}`
                      : ""
                  }${
                    matteProgress.fps
                      ? ` @ ${matteProgress.fps.toFixed(1)}fps`
                      : ""
                  }`
                : ""}
              {matteWarm.available > 0
                ? ` · reel ${matteWarm.warm}/${matteWarm.available}`
                : ""}
              {matteProgress?.error ? ` — ${matteProgress.error}` : ""}
            </p>
            {anatomySourceOn && (
              <p className="text-[10px] text-[color:var(--muted-foreground)]">
                Anatomical skeleton uses MediaPipe image + world landmarks from
                the activity video, then fits BodyParts3D. Saved 2D keypoints
                are not used for the plate.
                {anatomyProgress
                  ? ` · bake ${anatomyProgress.status}${
                      anatomyProgress.total
                        ? ` ${anatomyProgress.done}/${anatomyProgress.total}`
                        : ""
                    }${
                      anatomyProgress.posed != null
                        ? ` · ${anatomyProgress.posed} posed`
                        : ""
                    }${
                      anatomyProgress.skipped
                        ? ` · ${anatomyProgress.skipped} skipped`
                        : ""
                    }`
                  : ""}
                {anatomyWarm.available > 0
                  ? ` · reel ${anatomyWarm.warm}/${anatomyWarm.available}`
                  : ""}
                {anatomyProgress?.error ? ` — ${anatomyProgress.error}` : ""}
                {anatomyFrameNote ? ` — ${anatomyFrameNote}` : ""}
              </p>
            )}
            {!hydration?.videoUrl && hydration && (
              <p className="text-[10px] text-amber-600">
                Activity has no video — anatomical skeleton needs frames, so no
                plate is drawn.
              </p>
            )}
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Surface</h2>
            <Slider
              label="Blur"
              value={knobs.surface.blur}
              min={0}
              max={60}
              onChange={(blur) =>
                updateKnobs({ surface: { ...knobs.surface, blur } })
              }
            />
            <Slider
              label="Grain"
              value={knobs.surface.grain}
              min={0}
              max={40}
              onChange={(grain) =>
                updateKnobs({ surface: { ...knobs.surface, grain } })
              }
            />
            <Slider
              label="Desat"
              value={knobs.surface.desat}
              min={0}
              max={1}
              step={0.05}
              onChange={(desat) =>
                updateKnobs({ surface: { ...knobs.surface, desat } })
              }
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={knobs.surface.mono}
                onChange={(e) =>
                  updateKnobs({
                    surface: { ...knobs.surface, mono: e.target.checked },
                  })
                }
              />
              Mono frost
            </label>
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Peek</h2>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={knobs.peek.enabled !== false}
                onChange={(e) =>
                  updateKnobs({
                    peek: { ...knobs.peek, enabled: e.target.checked },
                  })
                }
              />
              Peek on
            </label>
            <Slider
              label="X"
              value={knobs.peek.xFrac}
              min={0}
              max={0.8}
              step={0.01}
              onChange={(xFrac) =>
                updateKnobs({ peek: { ...knobs.peek, xFrac } })
              }
            />
            <Slider
              label="Y"
              value={knobs.peek.yFrac}
              min={0}
              max={0.6}
              step={0.01}
              onChange={(yFrac) =>
                updateKnobs({ peek: { ...knobs.peek, yFrac } })
              }
            />
            <Slider
              label="Width"
              value={knobs.peek.wFrac}
              min={0.01}
              max={0.7}
              step={0.01}
              onChange={(wFrac) =>
                updateKnobs({ peek: { ...knobs.peek, wFrac } })
              }
            />
            <Slider
              label="Height"
              value={knobs.peek.hFrac}
              min={0.01}
              max={0.8}
              step={0.01}
              onChange={(hFrac) =>
                updateKnobs({ peek: { ...knobs.peek, hFrac } })
              }
            />
            {pairingNote ? (
              <p className="text-[10px] text-amber-600">{pairingNote}</p>
            ) : null}
            <label className="block space-y-1 text-xs">
              <span>Peek source</span>
              <ExportPanelSelect
                aria-label="Peek source"
                value={knobs.peek.source}
                onSelect={(v) => applyPeekSource(v as FrostSource)}
                options={peekSourceOptions}
              />
            </label>
            {anatomySourceOn && (
              <label className="block space-y-1 text-xs">
                <span>Anatomical style</span>
                <ExportPanelSelect
                  aria-label="Anatomical skeleton style"
                  value={knobs.anatomyStyle || "xray"}
                  onSelect={(v) =>
                    updateKnobs({ anatomyStyle: v as AnatomyStyle })
                  }
                  options={ANATOMY_STYLES}
                />
              </label>
            )}
            <label className="block space-y-1 text-xs">
              <span>Grade</span>
              <ExportPanelSelect
                aria-label="Grade"
                value={knobs.peek.grade}
                onSelect={(v) =>
                  updateKnobs({
                    peek: { ...knobs.peek, grade: v as FrostGrade },
                  })
                }
                options={[
                  { value: "none", label: "none" },
                  { value: "warm", label: "warm" },
                  { value: "cool", label: "cool" },
                  { value: "cyan_orange", label: "cyan / orange" },
                  { value: "invert", label: "invert (B/W luminance)" },
                ]}
              />
            </label>
            <Slider
              label="Grade strength"
              value={knobs.peek.gradeStrength}
              min={0}
              max={1}
              step={0.05}
              onChange={(gradeStrength) =>
                updateKnobs({ peek: { ...knobs.peek, gradeStrength } })
              }
            />
            <div className="text-xs">
              <div className="mb-1">Bleed (open edges)</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {PEEK_BLEED_EDGES.map((edge) => {
                  const selected = normalizePeekBleed(knobs.peek.bleed);
                  const on = selected.includes(edge);
                  return (
                    <label
                      key={edge}
                      className="flex items-center gap-1.5 text-[11px]"
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          const next: PeekBleedEdge[] = on
                            ? selected.filter((e) => e !== edge)
                            : [...selected, edge];
                          updateKnobs({
                            peek: { ...knobs.peek, bleed: next },
                          });
                        }}
                      />
                      {edge}
                    </label>
                  );
                })}
              </div>
            </div>
            <Slider
              label="Bleed px"
              value={knobs.peek.bleedPx ?? 0}
              min={0}
              max={400}
              step={10}
              onChange={(bleedPx) =>
                updateKnobs({ peek: { ...knobs.peek, bleedPx } })
              }
            />
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Behind</h2>
            <label className="block space-y-1 text-xs">
              <span>Source</span>
              <ExportPanelSelect
                aria-label="Behind source"
                value={knobs.behind.source}
                onSelect={(v) => applyBehindSource(v as FrostSource)}
                options={behindSourceOptions}
              />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!!knobs.behind.color}
                onChange={(e) =>
                  updateKnobs({
                    behind: { ...knobs.behind, color: e.target.checked },
                  })
                }
              />
              Color frost
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!!knobs.behind.invert}
                onChange={(e) =>
                  updateKnobs({
                    behind: { ...knobs.behind, invert: e.target.checked },
                  })
                }
              />
              Invert behind (B/W luminance)
            </label>
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Ghost</h2>
            <p className="text-[10px] text-[color:var(--muted-foreground)]">
              Lag trails. Tint = cyan↔orange color-split (0 = natural).
            </p>
            <Slider
              label="Spread (px)"
              value={knobs.ghost.spreadPx}
              min={0}
              max={80}
              onChange={(spreadPx) =>
                updateKnobs({ ghost: { ...knobs.ghost, spreadPx } })
              }
            />
            <Slider
              label="Classic tint (cyan/orange)"
              value={knobs.ghost.tintStrength}
              min={0}
              max={1}
              step={0.05}
              onChange={(tintStrength) =>
                updateKnobs({ ghost: { ...knobs.ghost, tintStrength } })
              }
            />
            <label className="block text-xs">
              Lags
              <input
                className="mt-1 w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1"
                defaultValue={knobs.ghost.lags.join(",")}
                key={knobs.ghost.lags.join(",")}
                onBlur={(e) => {
                  const lags = e.target.value
                    .split(",")
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isFinite(n));
                  if (lags.length)
                    updateKnobs({ ghost: { ...knobs.ghost, lags } });
                }}
              />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={knobs.ghost.streak}
                onChange={(e) =>
                  updateKnobs({
                    ghost: { ...knobs.ghost, streak: e.target.checked },
                  })
                }
              />
              Foot motion streak
            </label>
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Mova overlays</h2>
            <p className="text-[10px] text-[color:var(--muted-foreground)]">
              {hydration?.visualConfig
                ? "Drawing activity visualConfig (line style, weights, mobility, chips) — same as Remotion. Toggles only place the stack."
                : "No saved visualConfig — fallback stick figure."}
            </p>
            <OverlayLayerEditor
              title="Behind glass"
              hint="Frosted with the plate"
              layer={overlays.behindGlass}
              onChange={(behindGlass) =>
                updateKnobs({ overlays: { ...overlays, behindGlass } })
              }
            />
            <OverlayLayerEditor
              title="In peek"
              hint="Sharp in window + bleed"
              layer={overlays.peek}
              onChange={(peek) =>
                updateKnobs({ overlays: { ...overlays, peek } })
              }
            />
            <OverlayLayerEditor
              title="Over glass"
              hint="On top of frost + peek"
              layer={overlays.overGlass}
              onChange={(overGlass) =>
                updateKnobs({ overlays: { ...overlays, overGlass } })
              }
            />
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Chrome text</h2>
            {knobs.chrome.texts.map((t, i) => (
              <div
                key={i}
                className="space-y-2 rounded border border-[color:var(--border-secondary)] p-2"
              >
                <textarea
                  className="min-h-[3.5rem] w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1 text-sm"
                  value={t.text}
                  onChange={(e) => {
                    const texts = knobs.chrome.texts.slice();
                    texts[i] = { ...t, text: e.target.value };
                    updateKnobs({ chrome: { ...knobs.chrome, texts } });
                  }}
                />
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(t.color || "")
                      ? t.color
                      : "#ffffff"}
                    onChange={(e) => {
                      const texts = knobs.chrome.texts.slice();
                      texts[i] = { ...t, color: e.target.value };
                      updateKnobs({ chrome: { ...knobs.chrome, texts } });
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <ExportPanelSelect
                      aria-label={`Typeface ${i + 1}`}
                      value={t.typeface ?? "roboto"}
                      onSelect={(v) => {
                        const texts = knobs.chrome.texts.slice();
                        texts[i] = {
                          ...t,
                          typeface: v as FrostTypeface,
                        };
                        updateKnobs({ chrome: { ...knobs.chrome, texts } });
                      }}
                      options={FROST_TYPEFACES.map((f) => ({
                        value: f.id,
                        label: f.label,
                      }))}
                    />
                  </div>
                </div>
                <Slider
                  label="Size"
                  value={t.sizePx ?? 22}
                  min={12}
                  max={96}
                  onChange={(sizePx) => {
                    const texts = knobs.chrome.texts.slice();
                    texts[i] = { ...t, sizePx };
                    updateKnobs({ chrome: { ...knobs.chrome, texts } });
                  }}
                />
                <Slider
                  label="X"
                  value={t.xFrac}
                  min={0}
                  max={0.95}
                  step={0.01}
                  onChange={(xFrac) => {
                    const texts = knobs.chrome.texts.slice();
                    texts[i] = { ...t, xFrac };
                    updateKnobs({ chrome: { ...knobs.chrome, texts } });
                  }}
                />
                <Slider
                  label="Y"
                  value={t.yFrac}
                  min={0}
                  max={0.95}
                  step={0.01}
                  onChange={(yFrac) => {
                    const texts = knobs.chrome.texts.slice();
                    texts[i] = { ...t, yFrac };
                    updateKnobs({ chrome: { ...knobs.chrome, texts } });
                  }}
                />
                <button
                  type="button"
                  className="text-[11px] underline"
                  onClick={() => {
                    const texts = knobs.chrome.texts.filter((_, j) => j !== i);
                    updateKnobs({ chrome: { ...knobs.chrome, texts } });
                  }}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              className="text-xs underline"
              onClick={() =>
                updateKnobs({
                  chrome: {
                    ...knobs.chrome,
                    texts: [
                      ...knobs.chrome.texts,
                      defaultFrostText("", {
                        yFrac: Math.min(
                          0.9,
                          0.06 + knobs.chrome.texts.length * 0.08
                        ),
                      }),
                    ],
                  },
                })
              }
            >
              + Add text
            </button>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={knobs.chrome.reticle}
                onChange={(e) =>
                  updateKnobs({
                    chrome: { ...knobs.chrome, reticle: e.target.checked },
                  })
                }
              />
              Reticle
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={knobs.invertFrame}
                onChange={(e) =>
                  updateKnobs({ invertFrame: e.target.checked })
                }
              />
              Invert whole frame (B/W luminance)
            </label>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                className="text-xs underline"
                onClick={() => {
                  setPairingNote("");
                  setKnobs(kyleeActivityFrostKnobs());
                }}
              >
                Kylee look preset
              </button>
              <button
                type="button"
                className="text-xs underline"
                onClick={() => {
                  setPairingNote("");
                  setKnobs(activityFrostKnobs());
                }}
              >
                Reset knobs
              </button>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

export default function FrostLabMovaPage() {
  return (
    <PartnerGate>
      <FrostLabMovaInner />
    </PartnerGate>
  );
}
