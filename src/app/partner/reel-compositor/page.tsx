"use client";

import { Player, type PlayerRef } from "@remotion/player";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import ExportPanelSelect from "../../../components/ExportPanelSelect";
import PartnerGate from "../../../components/partner/PartnerGate";
import { useAccount } from "../../../contexts/MockAuthContext";
import {
  fetchMatteBatchStatus,
  startMatteBatch,
  type MatteBatchProgress,
} from "../../../lib/frostLab/activityMatteCache";
import { loadActivityHydration } from "../../../lib/loadActivityHydration";
import {
  resolveSegmentFromHydration,
  type SegmentDraft,
} from "../../../lib/reelHydrate";
import { createClient } from "../../../lib/supabase/client";
import { useAccountActivityFeed } from "../../../lib/useAccountActivityFeed";
import { ProductInUse } from "../../../../reels/src/ProductInUse";
import {
  DEFAULT_REP_HUD,
  type RepHudControls,
} from "../../../../reels/src/hud/RepPhaseHud";
import { RECIPES, recipeToDefaultProps, type RecipeId } from "../../../../reels/src/defaults";
import {
  defaultOverlayControls,
  hydrateOverlayControls,
  OVERLAY_LAYER_LABELS,
  type OverlayDepth,
  type OverlayLayerDraft,
  type OverlayLayerId,
  type PlateGradeMode,
  type ReelOverlayControls,
  type TraceMode,
} from "../../../../reels/src/overlayControls";
import type {
  AngleJointKey,
  ChartGlassTone,
  EntryPreset,
  JointAngleChart,
  ProductInUseProps,
  RecipeKnobs,
  ResolvedSegment,
  SegmentChartConfig,
} from "../../../../reels/src/types";
import {
  COMP_HEIGHT,
  COMP_WIDTH,
  normalizeJointCharts,
  SAFE_X_MAX,
  SAFE_X_MIN,
  SAFE_Y_MAX,
  SAFE_Y_MIN,
} from "../../../../reels/src/types";
import {
  CHART_H_MAX,
  CHART_H_MIN,
  CHART_STACK_GAP,
  CHART_W_MAX,
  CHART_W_MIN,
  CHART_X_MAX,
  CHART_X_MIN,
  CHART_Y_MAX,
  CHART_Y_MIN,
  DEFAULT_CHART_H,
  DEFAULT_CHART_LINE_COLOR_DARK,
  DEFAULT_CHART_W,
  DEFAULT_CHART_X,
  DEFAULT_CHART_Y,
} from "../../../../reels/src/types";

const JOINT_OPTIONS: { value: AngleJointKey; label: string }[] = [
  { value: "leftKneeAngles", label: "Left knee" },
  { value: "rightKneeAngles", label: "Right knee" },
  { value: "leftHipAngles", label: "Left hip" },
  { value: "rightHipAngles", label: "Right hip" },
  { value: "trunkAngles", label: "Trunk" },
  { value: "leftElbowAngles", label: "Left elbow" },
  { value: "rightElbowAngles", label: "Right elbow" },
  { value: "leftShoulderAbdAngles", label: "Left shoulder" },
  { value: "rightShoulderAbdAngles", label: "Right shoulder" },
];

const ENTRY_OPTIONS: { value: EntryPreset; label: string }[] = [
  { value: "bottom", label: "From bottom" },
  { value: "side", label: "From right" },
  { value: "sideLeft", label: "From left" },
  { value: "scale", label: "Scale in" },
  { value: "fade", label: "Fade in" },
];

const RENDER_CMD =
  "npx remotion render reels/src/index.ts ProductInUse reels/out/reel.mp4 --config=reels/remotion.config.ts --props=props.json";

const MAX_CHARTS_PER_SEGMENT = 4;

function chartsFromDefault(
  d: SegmentChartConfig | JointAngleChart[] | null | undefined
): JointAngleChart[] {
  const list = Array.isArray(d)
    ? normalizeJointCharts(d, null)
    : normalizeJointCharts(null, d ?? null);
  return list.map((c, i) => ({
    ...c,
    x: c.x ?? DEFAULT_CHART_X,
    y: c.y ?? DEFAULT_CHART_Y + i * (DEFAULT_CHART_H + CHART_STACK_GAP),
    fadeStartFrame: c.fadeStartFrame ?? 24,
    fadeDurationFrames: c.fadeDurationFrames ?? 35,
    entry: c.entry ?? "fade",
  }));
}

function emptyDraft(
  chartDefault: SegmentChartConfig | JointAngleChart[] | null = null
): SegmentDraft {
  return {
    source: "activity",
    activityId: "",
    plateSrc: "",
    charts: chartsFromDefault(chartDefault),
    overlays: "on",
  };
}

function knobsFromRecipe(recipe: RecipeKnobs): RecipeKnobs {
  return {
    ...recipe,
    showUiDevice: recipe.showUiDevice !== false,
    chartGlassTone: recipe.chartGlassTone ?? "dark",
    chartX: recipe.chartX ?? DEFAULT_CHART_X,
    chartY: recipe.chartY ?? DEFAULT_CHART_Y,
    chartWidth: recipe.chartWidth ?? DEFAULT_CHART_W,
    chartHeight: recipe.chartHeight ?? DEFAULT_CHART_H,
  };
}

export default function ReelCompositorPage() {
  return (
    <PartnerGate>
      <ReelCompositorInner />
    </PartnerGate>
  );
}

function ReelCompositorInner() {
  const { profile } = useAccount();
  const { items, loading: feedLoading, error: feedError } = useAccountActivityFeed();
  const [recipeId, setRecipeId] = useState<RecipeId>("reel-01");
  const recipe = RECIPES[recipeId];
  const [knobs, setKnobs] = useState<RecipeKnobs>(() => knobsFromRecipe(RECIPES["reel-01"]));

  const [drafts, setDrafts] = useState<SegmentDraft[]>(() => [
    emptyDraft(
      (RECIPES["reel-01"].segmentChartDefaults?.[0] as SegmentChartConfig) ?? {
        kind: "jointAngle",
        joint: "leftKneeAngles",
      }
    ),
  ]);
  /** Empty = use hydrated activity plate in the device PiP. */
  const [uiSrc, setUiSrc] = useState("");
  const [uiLabel, setUiLabel] = useState<string | null>(null);
  const blobUrlsRef = useRef<string[]>([]);
  const [status, setStatus] = useState<string | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const [inputProps, setInputProps] = useState<ProductInUseProps | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportingPng, setExportingPng] = useState(false);
  const [overlayControls, setOverlayControls] = useState<ReelOverlayControls>(
    () => defaultOverlayControls()
  );
  const [matteEnabled, setMatteEnabled] = useState(false);
  const [matteProgress, setMatteProgress] = useState<MatteBatchProgress | null>(
    null
  );
  const [matteBusy, setMatteBusy] = useState(false);
  const [pngFinishedTrace, setPngFinishedTrace] = useState(true);
  const [pngFinishedCharts, setPngFinishedCharts] = useState(true);
  /** Briefly true while capturing cover PNG so finished-trace/HUD apply in Player. */
  const [pngSnapshot, setPngSnapshot] = useState(false);
  /** Mount offscreen 1080×1920 Player for true-res PNG (not the tiny preview). */
  const [fullResCapture, setFullResCapture] = useState(false);
  const playerRef = useRef<PlayerRef>(null);
  const fullResPlayerRef = useRef<PlayerRef>(null);
  const mattePollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      for (const url of blobUrlsRef.current) URL.revokeObjectURL(url);
      if (mattePollRef.current) clearInterval(mattePollRef.current);
    };
  }, []);

  const patchOverlay = (patch: Partial<ReelOverlayControls>) => {
    setOverlayControls((c) => ({ ...c, ...patch }));
  };

  const patchRepHud = (patch: Partial<RepHudControls>) => {
    setOverlayControls((c) => ({
      ...c,
      repHud: { ...(c.repHud ?? DEFAULT_REP_HUD), ...patch },
    }));
  };

  const patchOverlayLayer = (
    id: OverlayLayerId,
    patch: Partial<OverlayLayerDraft>
  ) => {
    setOverlayControls((c) => ({
      ...c,
      layers: c.layers.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    }));
  };

  const patchTraceConfig = (patch: Record<string, unknown>) => {
    setOverlayControls((c) => ({
      ...c,
      layers: c.layers.map((l) =>
        l.id === "joint-angle-trace"
          ? {
              ...l,
              config: { ...l.config, ...patch },
              verticalOffset:
                typeof patch.jointAngleChartVerticalOffset === "number"
                  ? (patch.jointAngleChartVerticalOffset as number)
                  : l.verticalOffset,
            }
          : l
      ),
    }));
  };

  const stopMattePoll = () => {
    if (mattePollRef.current) {
      clearInterval(mattePollRef.current);
      mattePollRef.current = null;
    }
  };

  const generateMatte = async () => {
    const draft = drafts[0];
    const activityId = draft?.activityId?.trim();
    const plateUrl =
      inputProps?.segments?.[0]?.plateUrl ||
      (draft?.source === "media" ? draft.plateSrc : "");
    if (!activityId) {
      setStatus("Pick an activity before generating matte");
      return;
    }
    if (!plateUrl) {
      setStatus("Hydrate first so the plate URL is available for matte bake");
      return;
    }
    setMatteBusy(true);
    setStatus("Starting person matte bake…");
    stopMattePoll();
    try {
      const started = await startMatteBatch({ activityId, videoUrl: plateUrl });
      setMatteProgress(started);
      setMatteEnabled(true);
      if (started.status === "done") {
        setStatus(
          `Matte ready · ${started.done}/${started.total} @ ${started.fps?.toFixed?.(1) ?? started.fps}fps`
        );
        setMatteBusy(false);
        return;
      }
      mattePollRef.current = setInterval(() => {
        void fetchMatteBatchStatus(activityId).then((st) => {
          setMatteProgress(st);
          if (st.status === "done") {
            stopMattePoll();
            setMatteBusy(false);
            setStatus(
              `Matte ready · ${st.done}/${st.total} @ ${st.fps?.toFixed?.(1) ?? st.fps}fps`
            );
          } else if (st.status === "error") {
            stopMattePoll();
            setMatteBusy(false);
            setStatus(`Matte bake failed: ${st.error ?? "unknown"}`);
          } else if (st.status === "running") {
            setStatus(`Baking matte… ${st.done}/${st.total}`);
          }
        });
      }, 2000);
    } catch (e) {
      setMatteBusy(false);
      setStatus(e instanceof Error ? e.message : "Matte bake failed");
    }
  };

  const trackBlob = (url: string) => {
    blobUrlsRef.current.push(url);
  };

  const replayable = useMemo(
    () => items.filter((i) => i.hasReplayPayload && !i.isSeed),
    [items]
  );

  const patchKnobs = (patch: Partial<RecipeKnobs>) => {
    setKnobs((k) => ({ ...k, ...patch }));
    // Keep hydrated segments; liveProps merges knobs for live Player updates.
  };

  const onRecipeChange = (id: RecipeId) => {
    setRecipeId(id);
    const next = RECIPES[id];
    setKnobs(knobsFromRecipe(next));
    const defaults = next.segmentChartDefaults as SegmentChartConfig[] | undefined;
    setDrafts((prev) => {
      if (id === "reel-02") {
        return [
          prev[0] ?? emptyDraft(defaults?.[0] ?? null),
          prev[1] ?? emptyDraft(defaults?.[1] ?? null),
        ];
      }
      return [prev[0] ?? emptyDraft(defaults?.[0] ?? null)];
    });
    setInputProps(null);
  };

  const updateDraft = (index: number, patch: Partial<SegmentDraft>) => {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));
    // Chart layout/fade + overlay toggle merge into liveProps — no re-hydrate.
    // Only wipe preview when the plate/activity source changes.
    const needsRehydrate =
      patch.source != null ||
      patch.activityId != null ||
      patch.plateSrc != null ||
      patch.durationInFrames != null;
    if (needsRehydrate) setInputProps(null);
  };

  const onUiFile = (file: File | null) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    trackBlob(url);
    setUiSrc(url);
    setUiLabel(file.name);
  };

  const onPlateFile = (index: number, file: File | null) => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    trackBlob(url);
    updateDraft(index, {
      source: "media",
      plateSrc: url,
      overlays: "off",
    });
  };

  const hydrateAndPreview = useCallback(async () => {
    setHydrating(true);
    setStatus(null);
    try {
      const supabase = createClient();
      const fps = knobs.fps ?? 30;
      const resolved: ResolvedSegment[] = [];
      const notes: string[] = [];

      for (let i = 0; i < drafts.length; i++) {
        const draft = drafts[i];
        const needsActivity =
          draft.source === "activity" ||
          (draft.source === "media" && Boolean(draft.activityId.trim()));

        let hydration = null;
        if (needsActivity) {
          const id = draft.activityId;
          if (!id.trim()) {
            setStatus(`Segment ${i + 1}: pick an activity`);
            setHydrating(false);
            return;
          }
          const { data, error } = await loadActivityHydration(supabase, id.trim());
          if (error || !data) {
            setStatus(`Segment ${i + 1}: ${error ?? "hydrate failed"}`);
            setHydrating(false);
            return;
          }
          hydration = data;
          if (draft.overlays === "on" && !data.poses?.length) {
            notes.push(`Segment ${i + 1}: no poses — overlays skipped`);
          }
          if (draft.charts.length > 0 && !data.angles?.leftKneeAngles?.length) {
            notes.push(`Segment ${i + 1}: no angles — charts hidden`);
          }
        }

        const { segment, error } = resolveSegmentFromHydration(draft, hydration, fps);
        if (error || !segment) {
          setStatus(`Segment ${i + 1}: ${error ?? "resolve failed"}`);
          setHydrating(false);
          return;
        }
        resolved.push(segment);
      }

      const base = recipeToDefaultProps(knobs, resolved);
      const activityPlate = resolved[0]?.plateUrl?.trim() || "";
      const props: ProductInUseProps = {
        ...base,
        ...knobs,
        // Custom upload/path wins; otherwise mirror the clean activity plate.
        uiSrc: uiSrc.trim() || activityPlate || "/reels/ui.mp4",
        segments: resolved,
      };
      setInputProps(props);
      setOverlayControls((prev) => ({
        ...hydrateOverlayControls(resolved[0]?.visualConfig ?? null, null),
        repHud: prev.repHud,
      }));
      // Refresh matte status if we already baked this activity
      const aid = drafts[0]?.activityId?.trim();
      if (aid) {
        void fetchMatteBatchStatus(aid).then((st) => {
          setMatteProgress(st);
          if (st.status === "done" && st.total > 0) {
            setMatteEnabled(true);
          }
        });
      }
      setStatus(
        notes.length
          ? `Ready · ${notes.join(" · ")}`
          : `Ready · ${resolved.length} segment(s) · smoothed overlays + charts · ${profile?.email ?? "partner"}`
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Hydrate failed");
    } finally {
      setHydrating(false);
    }
  }, [drafts, knobs, uiSrc, profile?.email]);

  const durationInFrames = useMemo(() => {
    if (!inputProps?.segments?.length) return 240;
    return Math.max(
      1,
      inputProps.segments.reduce((a, s) => a + s.durationInFrames, 0)
    );
  }, [inputProps]);

  const liveProps = useMemo(() => {
    if (!inputProps) return null;
    const bakeAvailable =
      Boolean(matteProgress) &&
      (matteProgress!.status === "done" ||
        (matteProgress!.status === "running" &&
          (matteProgress!.done ?? 0) > 0)) &&
      (matteProgress!.done ?? 0) > 0;

    // Person cutout is required for "behind person" HUD / FX / device. Auto-engage
    // the matte stack when the bake is ready and depth asks for it.
    const wantsBehindStack =
      overlayControls.chartsDepth === "behind" ||
      overlayControls.uiDeviceDepth === "behind" ||
      overlayControls.layers.some(
        (l) => l.enabled && l.depth === "behind"
      );
    const useMatte =
      bakeAvailable && (matteEnabled || wantsBehindStack);

    const segments: ResolvedSegment[] = inputProps.segments.map((s, i) => {
      const draft = drafts[i];
      if (!draft) return s;
      const overlays: "on" | "off" =
        draft.overlays === "on" && (s.poses?.length ?? 0) > 0 ? "on" : "off";
      const activityId = draft.activityId?.trim() || s.activityId || null;
      const matte =
        useMatte && activityId
          ? {
              activityId,
              fps: matteProgress!.fps > 0 ? matteProgress!.fps : 30,
              frameCount: Math.max(1, matteProgress!.done),
              enabled: true,
            }
          : null;
      return {
        ...s,
        charts: draft.charts,
        chart: draft.charts[0] ?? null,
        overlays,
        activityId,
        matte,
      };
    });
    const activityPlate = segments[0]?.plateUrl?.trim() || "";
    return {
      ...inputProps,
      ...knobs,
      uiSrc:
        uiSrc.trim() ||
        activityPlate ||
        inputProps.uiSrc ||
        "/reels/ui.mp4",
      segments,
      overlayControls: {
        ...overlayControls,
        snapshotFinishedTrace: pngSnapshot && pngFinishedTrace,
        snapshotFinishedCharts: pngSnapshot && pngFinishedCharts,
      },
    };
  }, [
    inputProps,
    knobs,
    uiSrc,
    drafts,
    overlayControls,
    matteEnabled,
    matteProgress,
    pngSnapshot,
    pngFinishedTrace,
    pngFinishedCharts,
  ]);

  const propsJson = useMemo(
    () => (liveProps ? JSON.stringify(liveProps, null, 2) : ""),
    [liveProps]
  );

  const exportReel = async () => {
    if (!liveProps) return;
    setExporting(true);
    setExportProgress(0);
    setStatus("Exporting reel in browser… keep this tab open");
    try {
      const { renderMediaOnWeb, canRenderMediaOnWeb } = await import(
        "@remotion/web-renderer"
      );
      const capability = await canRenderMediaOnWeb({
        width: COMP_WIDTH,
        height: COMP_HEIGHT,
      });
      if (!capability.canRender) {
        const detail =
          capability.issues
            ?.filter((i) => i.severity === "error")
            .map((i) => i.message)
            .join("; ") || "WebCodecs not available";
        setStatus(`Export not supported in this browser: ${detail}`);
        return;
      }

      const { getBlob } = await renderMediaOnWeb({
        composition: {
          component: ProductInUse,
          durationInFrames,
          fps: liveProps.fps || 30,
          width: COMP_WIDTH,
          height: COMP_HEIGHT,
          id: "ProductInUse",
          defaultProps: liveProps,
        },
        inputProps: liveProps,
        // Force software DOM composer so <canvas> plate pixels are drawImage'd.
        // Chromium drawElementImage (allowHtmlInCanvas) often yields black frames
        // for our HTML5→canvas plate while Mediabunny audio still encodes.
        allowHtmlInCanvas: false,
        licenseKey: "free-license",
        delayRenderTimeoutInMilliseconds: 120_000,
        onProgress: ({ progress }) => {
          setExportProgress(Math.round((progress ?? 0) * 100));
        },
      });
      const blob = await getBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mova-reel-${recipeId}.mp4`;
      a.click();
      URL.revokeObjectURL(url);
      setStatus(`Exported mova-reel-${recipeId}.mp4`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Export failed");
    } finally {
      setExporting(false);
    }
  };

  const exportPngCover = async () => {
    if (!liveProps) return;
    const preview = playerRef.current;
    if (!preview) {
      setStatus("Player not ready — hydrate & preview first");
      return;
    }
    setExportingPng(true);
    setStatus("Capturing cover PNG at 1080×1920…");
    const frame = Math.min(
      Math.max(0, preview.getCurrentFrame()),
      durationInFrames - 1
    );
    try {
      flushSync(() => {
        setPngSnapshot(true);
        setFullResCapture(true);
      });
      // Wait for offscreen Player mount + first paint
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await new Promise((r) => setTimeout(r, 400));
      const full = fullResPlayerRef.current;
      if (!full) throw new Error("Full-res capture player failed to mount");
      full.pause();
      full.seekTo(frame);
      const { capturePlayerPng } = await import(
        "../../../../reels/src/helpers/capturePlayerPng"
      );
      const blob = await capturePlayerPng({
        player: full,
        width: COMP_WIDTH,
        height: COMP_HEIGHT,
        settleFrames: 12,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `mova-cover-${recipeId}-f${frame}.png`;
      a.click();
      URL.revokeObjectURL(url);
      setStatus(
        `Downloaded cover PNG @ frame ${frame} (${Math.round(blob.size / 1024)}KB)`
      );
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "PNG export failed");
    } finally {
      setPngSnapshot(false);
      setFullResCapture(false);
      setExportingPng(false);
    }
  };

  const field =
    "mt-1 w-full rounded-lg border border-[color:var(--border-secondary)] bg-[color:var(--card-bg)] px-3 py-2 text-sm";

  return (
    <main className="homepage-canvas min-h-screen">
      <div className="homepage-canvas-backdrop" aria-hidden>
        <div className="homepage-canvas-gradient" />
        <div className="homepage-canvas-noise" />
        <div className="homepage-canvas-dots" />
      </div>
      <div className="homepage-canvas-content relative z-10 mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-bold text-[color:var(--foreground)]">
          Reel compositor
        </h1>
        <p className="mt-2 text-sm text-[color:var(--muted-foreground)]">
          Partner-only · activity overlays · one-click MP4 export
        </p>

        <div className="mt-8 flex flex-col gap-6 lg:flex-row lg:items-start">
          <div className="min-w-0 flex-1 space-y-4">
            <label className="block text-sm">
              <span className="mb-1 block text-[color:var(--muted-foreground)]">
                Recipe
              </span>
              <ExportPanelSelect
                aria-label="Recipe"
                value={recipeId}
                onSelect={(v) => onRecipeChange(v as RecipeId)}
                options={[
                  { value: "reel-01", label: "reel-01 — Product insert" },
                  { value: "reel-02", label: "reel-02 — Two-set story" },
                ]}
              />
            </label>

            {drafts.map((draft, index) => (
              <SegmentEditor
                key={index}
                index={index}
                draft={draft}
                activities={replayable}
                feedLoading={feedLoading}
                fieldClass={field}
                chartDefaults={{
                  x: knobs.chartX ?? DEFAULT_CHART_X,
                  y: knobs.chartY ?? DEFAULT_CHART_Y,
                  height: knobs.chartHeight ?? DEFAULT_CHART_H,
                  fadeStartFrame: knobs.overlayStartFrame ?? 0,
                  fadeDurationFrames: knobs.overlayAnimDurationFrames ?? 20,
                  entry: "fade",
                }}
                chartStyleControls={
                  index === 0 ? (
                    <div className="space-y-3 border-t border-[color:var(--border-secondary)] pt-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--muted-foreground)]">
                        HUD chart style
                      </p>
                      <label className="block text-sm">
                        <span className="mb-1 block text-[color:var(--muted-foreground)]">
                          Glass tone
                        </span>
                        <ExportPanelSelect
                          aria-label="Glass tone"
                          value={knobs.chartGlassTone ?? "dark"}
                          onSelect={(v) =>
                            patchKnobs({ chartGlassTone: v as ChartGlassTone })
                          }
                          options={[
                            { value: "dark", label: "Dark" },
                            { value: "light", label: "Light" },
                          ]}
                        />
                      </label>
                      <SliderRow
                        label={`Chart width · ${(knobs.chartWidth ?? DEFAULT_CHART_W).toFixed(2)}`}
                        min={CHART_W_MIN}
                        max={CHART_W_MAX}
                        step={0.01}
                        value={knobs.chartWidth ?? DEFAULT_CHART_W}
                        onChange={(chartWidth) => patchKnobs({ chartWidth })}
                      />
                      <SliderRow
                        label={`Chart height · ${(knobs.chartHeight ?? DEFAULT_CHART_H).toFixed(2)}`}
                        min={CHART_H_MIN}
                        max={CHART_H_MAX}
                        step={0.01}
                        value={knobs.chartHeight ?? DEFAULT_CHART_H}
                        onChange={(chartHeight) => patchKnobs({ chartHeight })}
                      />
                      <SliderRow
                        label={`Glass opacity · ${knobs.glassOpacity.toFixed(2)}`}
                        min={0}
                        max={0.55}
                        step={0.01}
                        value={knobs.glassOpacity}
                        onChange={(glassOpacity) =>
                          patchKnobs({ glassOpacity })
                        }
                      />
                      <SliderRow
                        label={`Glass blur · ${knobs.glassBlur}px`}
                        min={0}
                        max={40}
                        step={1}
                        value={knobs.glassBlur}
                        onChange={(glassBlur) => patchKnobs({ glassBlur })}
                      />
                      <p className="text-xs text-[color:var(--muted-foreground)]">
                        Size and glass apply to every HUD chart. Per-chart X/Y
                        and fade stay on each chart above.
                      </p>
                    </div>
                  ) : null
                }
                onChange={(patch) => updateDraft(index, patch)}
                onPlateFile={(file) => onPlateFile(index, file)}
              />
            ))}

            {recipeId === "reel-01" && drafts.length === 1 ? (
              <button
                type="button"
                className="text-sm underline text-[color:var(--primary)]"
                onClick={() =>
                  setDrafts((d) => [
                    ...d,
                    emptyDraft(
                      (recipe.segmentChartDefaults?.[1] as SegmentChartConfig) ?? null
                    ),
                  ])
                }
              >
                Add second segment
              </button>
            ) : null}

            <fieldset className="rounded-xl border border-[color:var(--border-secondary)] p-4">
              <legend className="px-1 text-sm font-medium">UI device</legend>
              <div className="mt-2 space-y-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={knobs.showUiDevice !== false}
                    onChange={(e) =>
                      patchKnobs({ showUiDevice: e.target.checked })
                    }
                  />
                  Show UI device overlay
                </label>
                {knobs.showUiDevice !== false ? (
                  <>
                    <p className="text-xs text-[color:var(--muted-foreground)]">
                      {uiSrc.trim()
                        ? "Using custom device UI clip."
                        : liveProps?.segments?.[0]?.plateUrl
                          ? "Default: hydrated activity plate (no overlays)."
                          : "Default: activity plate after hydrate (or upload a clip)."}
                    </p>
                    <label className="block text-sm">
                      <span className="text-[color:var(--muted-foreground)]">
                        Upload custom UI recording
                      </span>
                      <input
                        type="file"
                        accept="video/mp4,video/webm,video/*"
                        className="mt-1 block w-full text-sm"
                        onChange={(e) => onUiFile(e.target.files?.[0] ?? null)}
                      />
                      {uiLabel ? (
                        <span className="mt-1 block text-xs text-[color:var(--muted-foreground)]">
                          Using {uiLabel} (preview blob)
                        </span>
                      ) : null}
                    </label>
                    <label className="block text-sm">
                      <span className="text-[color:var(--muted-foreground)]">
                        Or custom path / URL
                      </span>
                      <input
                        className={field}
                        value={uiSrc.startsWith("blob:") ? "" : uiSrc}
                        onChange={(e) => {
                          setUiSrc(e.target.value);
                          setUiLabel(null);
                          setInputProps(null);
                        }}
                        placeholder="Leave empty = activity plate"
                      />
                    </label>
                    {uiSrc.trim() ? (
                      <button
                        type="button"
                        className="text-xs underline text-[color:var(--muted-foreground)]"
                        onClick={() => {
                          setUiSrc("");
                          setUiLabel(null);
                        }}
                      >
                        Reset to activity plate
                      </button>
                    ) : null}

                    <label className="block text-sm">
                      <span className="mb-1 block text-[color:var(--muted-foreground)]">
                        Device depth
                      </span>
                      <ExportPanelSelect
                        aria-label="Device depth"
                        value={overlayControls.uiDeviceDepth ?? "front"}
                        onSelect={(v) =>
                          patchOverlay({
                            uiDeviceDepth: v as OverlayDepth,
                          })
                        }
                        options={[
                          { value: "behind", label: "Behind person" },
                          { value: "front", label: "In front of person" },
                        ]}
                      />
                    </label>

                    <label className="block text-sm">
                      <span className="mb-1 block text-[color:var(--muted-foreground)]">
                        Entry animation
                      </span>
                      <ExportPanelSelect
                        aria-label="Entry animation"
                        value={knobs.entry}
                        onSelect={(v) =>
                          patchKnobs({ entry: v as EntryPreset })
                        }
                        options={ENTRY_OPTIONS}
                      />
                    </label>

                    <SliderRow
                      label={`Park X (focal) · ${knobs.x.toFixed(2)}`}
                      min={SAFE_X_MIN}
                      max={SAFE_X_MAX}
                      step={0.01}
                      value={knobs.x}
                      onChange={(x) => patchKnobs({ x })}
                    />
                    <SliderRow
                      label={`Park Y · ${knobs.y.toFixed(2)}`}
                      min={SAFE_Y_MIN}
                      max={SAFE_Y_MAX}
                      step={0.01}
                      value={knobs.y}
                      onChange={(y) => patchKnobs({ y })}
                    />
                    <SliderRow
                      label={`Scale · ${knobs.scale.toFixed(2)}`}
                      min={0.45}
                      max={1.15}
                      step={0.01}
                      value={knobs.scale}
                      onChange={(scale) => patchKnobs({ scale })}
                    />
                    <SliderRow
                      label={`Start frame · ${knobs.uiStartFrame}`}
                      min={0}
                      max={300}
                      step={1}
                      value={knobs.uiStartFrame}
                      onChange={(uiStartFrame) => patchKnobs({ uiStartFrame })}
                    />
                    <SliderRow
                      label={`Anim duration · ${knobs.uiAnimDurationFrames}f`}
                      min={8}
                      max={90}
                      step={1}
                      value={knobs.uiAnimDurationFrames}
                      onChange={(uiAnimDurationFrames) =>
                        patchKnobs({ uiAnimDurationFrames })
                      }
                    />
                  </>
                ) : (
                  <p className="text-xs text-[color:var(--muted-foreground)]">
                    UI device hidden — plate, pose overlays, and HUD charts still
                    render.
                  </p>
                )}
                <div className="space-y-3 border-t border-[color:var(--border-secondary)] pt-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[color:var(--muted-foreground)]">
                    Pose overlay fade
                  </p>
                  <SliderRow
                    label={`Fade-in · ${knobs.overlayStartFrame ?? 0}f`}
                    min={0}
                    max={120}
                    step={1}
                    value={knobs.overlayStartFrame ?? 0}
                    onChange={(overlayStartFrame) =>
                      patchKnobs({ overlayStartFrame })
                    }
                  />
                  <SliderRow
                    label={`Fade duration · ${knobs.overlayAnimDurationFrames ?? 20}f`}
                    min={1}
                    max={90}
                    step={1}
                    value={knobs.overlayAnimDurationFrames ?? 20}
                    onChange={(overlayAnimDurationFrames) =>
                      patchKnobs({ overlayAnimDurationFrames })
                    }
                  />
                  <p className="text-xs text-[color:var(--muted-foreground)]">
                    Skeleton / joint chips only — not HUD charts.
                  </p>
                </div>
              </div>
            </fieldset>

            <fieldset className="rounded-xl border border-[color:var(--border-secondary)] p-4">
              <legend className="px-1 text-sm font-medium">
                Person matte &amp; local overlays
              </legend>
              <div className="mt-2 space-y-4">
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={matteBusy || !drafts[0]?.activityId}
                    onClick={() => void generateMatte()}
                    className="rounded-lg border border-[color:var(--border-secondary)] px-3 py-1.5 text-sm disabled:opacity-50"
                  >
                    {matteBusy ? "Baking matte…" : "Generate matte"}
                  </button>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={matteEnabled}
                      disabled={
                        !(
                          matteProgress &&
                          (matteProgress.status === "done" ||
                            matteProgress.done > 0)
                        )
                      }
                      onChange={(e) => setMatteEnabled(e.target.checked)}
                    />
                    Use person matte (z-order stack)
                  </label>
                </div>
                {matteProgress ? (
                  <p className="text-xs text-[color:var(--muted-foreground)]">
                    Bake {matteProgress.status}
                    {matteProgress.total
                      ? ` · ${matteProgress.done}/${matteProgress.total}`
                      : ""}
                    {matteProgress.fps
                      ? ` @ ${matteProgress.fps.toFixed(1)}fps`
                      : ""}
                    {matteProgress.error ? ` — ${matteProgress.error}` : ""}
                    {overlayControls.chartsDepth === "behind" ||
                    overlayControls.uiDeviceDepth === "behind" ||
                    overlayControls.layers.some(
                      (l) => l.enabled && l.depth === "behind"
                    )
                      ? " · behind-person stack needs a ready bake"
                      : ""}
                  </p>
                ) : (
                  <p className="text-xs text-[color:var(--muted-foreground)]">
                    Full-fps rembg bake (same as frost-lab). Required for HUD /
                    FX behind the person — Generate matte first.
                  </p>
                )}

                <label className="block text-sm">
                  <span className="mb-1 block text-[color:var(--muted-foreground)]">
                    Plate grade mode
                  </span>
                  <ExportPanelSelect
                    aria-label="Plate grade mode"
                    value={overlayControls.plateGradeMode ?? "static"}
                    onSelect={(v) =>
                      patchOverlay({ plateGradeMode: v as PlateGradeMode })
                    }
                    options={[
                      { value: "static", label: "Static (sliders)" },
                      {
                        value: "timedRamp",
                        label: "Timed ramp → 0.45 / 1.49",
                      },
                      {
                        value: "rightElbow",
                        label: "Right elbow (bent → dark)",
                      },
                    ]}
                  />
                </label>
                {(overlayControls.plateGradeMode ?? "static") === "static" ? (
                  <>
                    <SliderRow
                      label={`Plate brightness · ${overlayControls.plateBrightness.toFixed(2)}`}
                      min={0.4}
                      max={1.6}
                      step={0.01}
                      value={overlayControls.plateBrightness}
                      onChange={(plateBrightness) =>
                        patchOverlay({ plateBrightness })
                      }
                    />
                    <SliderRow
                      label={`Plate contrast · ${overlayControls.plateContrast.toFixed(2)}`}
                      min={0.5}
                      max={1.8}
                      step={0.01}
                      value={overlayControls.plateContrast}
                      onChange={(plateContrast) =>
                        patchOverlay({ plateContrast })
                      }
                    />
                  </>
                ) : (
                  <p className="text-xs text-[color:var(--muted-foreground)]">
                    Animated grade overrides the static brightness/contrast
                    sliders (brightness 1→0.45, contrast 1→1.49).
                  </p>
                )}

                <label className="block text-sm">
                  <span className="mb-1 block text-[color:var(--muted-foreground)]">
                    HUD charts depth
                  </span>
                  <ExportPanelSelect
                    aria-label="HUD charts depth"
                    value={overlayControls.chartsDepth}
                    onSelect={(v) =>
                      patchOverlay({ chartsDepth: v as OverlayDepth })
                    }
                    options={[
                      { value: "behind", label: "Behind person" },
                      { value: "front", label: "In front of person" },
                    ]}
                  />
                </label>

                <div className="space-y-3">
                  {overlayControls.layers.map((layer) => (
                    <div
                      key={layer.id}
                      className="rounded-lg border border-[color:var(--border-secondary)] p-3 space-y-2"
                    >
                      <label className="flex items-center gap-2 text-sm font-medium">
                        <input
                          type="checkbox"
                          checked={layer.enabled}
                          onChange={(e) =>
                            patchOverlayLayer(layer.id, {
                              enabled: e.target.checked,
                            })
                          }
                        />
                        {OVERLAY_LAYER_LABELS[layer.id]}
                      </label>
                      <label className="block text-sm">
                        <span className="mb-1 block text-[color:var(--muted-foreground)]">
                          Depth
                        </span>
                        <ExportPanelSelect
                          aria-label={`${OVERLAY_LAYER_LABELS[layer.id]} depth`}
                          value={layer.depth}
                          onSelect={(v) =>
                            patchOverlayLayer(layer.id, {
                              depth: v as OverlayDepth,
                            })
                          }
                          options={[
                            { value: "behind", label: "Behind person" },
                            { value: "front", label: "In front of person" },
                          ]}
                        />
                      </label>
                      {layer.id === "joint-angle-trace" ? (
                        <JointAngleTraceControls
                          layer={layer}
                          onTraceMode={(traceMode) =>
                            patchOverlayLayer(layer.id, { traceMode })
                          }
                          onVertical={(verticalOffset) =>
                            patchOverlayLayer(layer.id, { verticalOffset })
                          }
                          onConfig={patchTraceConfig}
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
                <div className="rounded-lg border border-[color:var(--border-secondary)] p-3 space-y-2">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input
                      type="checkbox"
                      checked={overlayControls.repHud?.enabled === true}
                      onChange={(e) =>
                        patchRepHud({ enabled: e.target.checked })
                      }
                    />
                    Pull-up rep counter + phase label
                  </label>
                  {overlayControls.repHud?.enabled ? (
                    <>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={overlayControls.repHud.showCounter}
                          onChange={(e) =>
                            patchRepHud({ showCounter: e.target.checked })
                          }
                        />
                        Rep counter
                      </label>
                      <label className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={overlayControls.repHud.showPhase}
                          onChange={(e) =>
                            patchRepHud({ showPhase: e.target.checked })
                          }
                        />
                        Phase label (HANG / PULL / TOP / LOWER)
                      </label>
                      <SliderRow
                        label={`HUD X · ${overlayControls.repHud.x.toFixed(2)}`}
                        min={0.1}
                        max={0.9}
                        step={0.01}
                        value={overlayControls.repHud.x}
                        onChange={(x) => patchRepHud({ x })}
                      />
                      <SliderRow
                        label={`HUD Y · ${overlayControls.repHud.y.toFixed(2)}`}
                        min={0.03}
                        max={0.8}
                        step={0.01}
                        value={overlayControls.repHud.y}
                        onChange={(y) => patchRepHud({ y })}
                      />
                      <p className="text-xs text-[color:var(--muted-foreground)]">
                        Counts from L/R elbow angles (same detector as the app).
                        Needs an activity with angles.
                      </p>
                    </>
                  ) : null}
                </div>
                <p className="text-xs text-[color:var(--muted-foreground)]">
                  Local overrides only — does not write activity visualConfig.
                  Joint-angle-trace can be enabled here even if off in the
                  activity.
                </p>
              </div>
            </fieldset>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={hydrating}
                onClick={() => void hydrateAndPreview()}
                className="rounded-lg border border-[color:var(--border-secondary)] px-4 py-2 text-sm disabled:opacity-50"
              >
                {hydrating ? "Hydrating…" : "Hydrate & preview"}
              </button>
              <button
                type="button"
                disabled={!liveProps || exporting}
                onClick={() => void exportReel()}
                className="rounded-lg bg-[color:var(--primary)] px-4 py-2 text-sm font-medium text-[color:var(--primary-foreground,#fff)] disabled:opacity-50"
              >
                {exporting
                  ? `Exporting… ${exportProgress}%`
                  : "Export MP4"}
              </button>
              <button
                type="button"
                disabled={!liveProps || exportingPng}
                onClick={() => void exportPngCover()}
                className="rounded-lg border border-[color:var(--border-secondary)] px-4 py-2 text-sm disabled:opacity-50"
              >
                {exportingPng ? "Rendering PNG…" : "Download PNG"}
              </button>
            </div>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={pngFinishedTrace}
                  onChange={(e) => setPngFinishedTrace(e.target.checked)}
                />
                PNG: finished joint-angle-trace
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={pngFinishedCharts}
                  onChange={(e) => setPngFinishedCharts(e.target.checked)}
                />
                PNG: finished HUD charts
              </label>
            </div>

            {feedError ? <p className="text-sm text-red-500">{feedError}</p> : null}
            {status ? (
              <p className="text-sm text-[color:var(--muted-foreground)]">{status}</p>
            ) : null}

            {propsJson ? (
              <details className="rounded-lg border border-[color:var(--border-secondary)] p-3 text-xs">
                <summary className="cursor-pointer text-sm font-medium">
                  Advanced / CLI fallback
                </summary>
                <p className="mt-2 text-[color:var(--muted-foreground)]">
                  Prefer <strong>Export MP4</strong> (browser WebCodecs). CLI:{" "}
                  <code className="text-xs">{RENDER_CMD}</code>
                </p>
              </details>
            ) : null}
          </div>

          <div className="mx-auto w-full max-w-[320px] shrink-0 lg:sticky lg:top-8">
            <div
              className="overflow-hidden rounded-2xl border border-[color:var(--border-secondary)] bg-black"
              style={{ aspectRatio: "9 / 16" }}
            >
              {liveProps ? (
                <Player
                  ref={playerRef}
                  component={ProductInUse}
                  inputProps={liveProps}
                  durationInFrames={durationInFrames}
                  compositionWidth={COMP_WIDTH}
                  compositionHeight={COMP_HEIGHT}
                  fps={liveProps.fps || 30}
                  style={{ width: "100%", height: "100%" }}
                  controls
                  loop
                  acknowledgeRemotionLicense
                />
              ) : (
                <div className="flex h-full items-center justify-center p-6 text-center text-sm text-white/50">
                  Hydrate segments to preview
                </div>
              )}
            </div>
            <p className="mt-2 text-center text-xs text-[color:var(--muted-foreground)]">
              1080×1920 · knobs update live after hydrate
            </p>
          </div>
        </div>
      </div>

      {fullResCapture && liveProps ? (
        <div
          aria-hidden
          style={{
            position: "fixed",
            left: -14000,
            top: 0,
            width: COMP_WIDTH,
            height: COMP_HEIGHT,
            overflow: "hidden",
            pointerEvents: "none",
            opacity: 1,
            zIndex: -1,
          }}
        >
          <Player
            ref={fullResPlayerRef}
            component={ProductInUse}
            inputProps={liveProps}
            durationInFrames={durationInFrames}
            compositionWidth={COMP_WIDTH}
            compositionHeight={COMP_HEIGHT}
            fps={liveProps.fps || 30}
            style={{ width: COMP_WIDTH, height: COMP_HEIGHT }}
            controls={false}
            initiallyShowControls={false}
            acknowledgeRemotionLicense
          />
        </div>
      ) : null}
    </main>
  );
}

const TRACE_JOINT_OPTIONS = [
  { value: "left_knee", label: "Left knee" },
  { value: "right_knee", label: "Right knee" },
  { value: "left_hip", label: "Left hip" },
  { value: "right_hip", label: "Right hip" },
  { value: "left_elbow", label: "Left elbow" },
  { value: "right_elbow", label: "Right elbow" },
  { value: "left_shoulder", label: "Left shoulder" },
  { value: "right_shoulder", label: "Right shoulder" },
];

function JointAngleTraceControls({
  layer,
  onTraceMode,
  onVertical,
  onConfig,
}: {
  layer: OverlayLayerDraft;
  onTraceMode: (m: TraceMode) => void;
  onVertical: (n: number) => void;
  onConfig: (patch: Record<string, unknown>) => void;
}) {
  const cfg = layer.config;
  const jointA = String(cfg.jointAngleChartJointA ?? "left_knee");
  const jointB = String(cfg.jointAngleChartJointB ?? "right_knee");
  const colorA = String(cfg.jointAngleChartColorA ?? "#5CE1FF");
  const colorB = String(cfg.jointAngleChartColorB ?? "#FFB020");
  const secondSeries = cfg.jointAngleChartSecondSeries !== false;
  const styleA = (cfg.jointAngleChartLineStyleA as string) || "solid";
  const styleB = (cfg.jointAngleChartLineStyleB as string) || "solid";
  const thickness =
    typeof cfg.jointAngleChartLineThickness === "number"
      ? cfg.jointAngleChartLineThickness
      : 3;
  const traceHeight =
    typeof cfg.jointAngleChartHeight === "number"
      ? cfg.jointAngleChartHeight
      : 0.25;
  const vertical =
    typeof layer.verticalOffset === "number" ? layer.verticalOffset : 0.5;

  return (
    <div className="space-y-2">
      <label className="block text-sm">
        <span className="mb-1 block text-[color:var(--muted-foreground)]">
          Trace mode
        </span>
        <ExportPanelSelect
          aria-label="Trace mode"
          value={layer.traceMode ?? "realtime"}
          onSelect={(v) => onTraceMode(v as TraceMode)}
          options={[
            { value: "realtime", label: "Realtime (playhead)" },
            { value: "finished", label: "Finished (full series)" },
          ]}
        />
      </label>
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={secondSeries}
          onChange={(e) =>
            onConfig({ jointAngleChartSecondSeries: e.target.checked })
          }
        />
        Second joint series
      </label>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="mb-1 block text-[color:var(--muted-foreground)]">
            Series 1 joint
          </span>
          <ExportPanelSelect
            aria-label="Series 1 joint"
            value={jointA}
            onSelect={(v) => onConfig({ jointAngleChartJointA: v })}
            options={TRACE_JOINT_OPTIONS}
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1 block text-[color:var(--muted-foreground)]">
            Series 1 style
          </span>
          <ExportPanelSelect
            aria-label="Series 1 style"
            value={styleA}
            onSelect={(v) => onConfig({ jointAngleChartLineStyleA: v })}
            options={[
              { value: "solid", label: "Solid" },
              { value: "dashed", label: "Dashed" },
            ]}
          />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <span className="text-[color:var(--muted-foreground)]">Color 1</span>
        <input
          type="color"
          value={colorA}
          onChange={(e) => onConfig({ jointAngleChartColorA: e.target.value })}
          className="h-8 w-10 cursor-pointer rounded border border-[color:var(--border-secondary)] bg-transparent"
        />
        <input
          type="text"
          value={colorA}
          onChange={(e) => onConfig({ jointAngleChartColorA: e.target.value })}
          className="min-w-0 flex-1 rounded-lg border border-[color:var(--border-secondary)] bg-[color:var(--card-bg)] px-2 py-1.5 font-mono text-xs"
        />
      </label>
      {secondSeries ? (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-sm">
              <span className="mb-1 block text-[color:var(--muted-foreground)]">
                Series 2 joint
              </span>
              <ExportPanelSelect
                aria-label="Series 2 joint"
                value={jointB}
                onSelect={(v) => onConfig({ jointAngleChartJointB: v })}
                options={TRACE_JOINT_OPTIONS}
              />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-[color:var(--muted-foreground)]">
                Series 2 style
              </span>
              <ExportPanelSelect
                aria-label="Series 2 style"
                value={styleB}
                onSelect={(v) => onConfig({ jointAngleChartLineStyleB: v })}
                options={[
                  { value: "solid", label: "Solid" },
                  { value: "dashed", label: "Dashed" },
                ]}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <span className="text-[color:var(--muted-foreground)]">Color 2</span>
            <input
              type="color"
              value={colorB}
              onChange={(e) =>
                onConfig({ jointAngleChartColorB: e.target.value })
              }
              className="h-8 w-10 cursor-pointer rounded border border-[color:var(--border-secondary)] bg-transparent"
            />
            <input
              type="text"
              value={colorB}
              onChange={(e) =>
                onConfig({ jointAngleChartColorB: e.target.value })
              }
              className="min-w-0 flex-1 rounded-lg border border-[color:var(--border-secondary)] bg-[color:var(--card-bg)] px-2 py-1.5 font-mono text-xs"
            />
          </label>
        </>
      ) : null}
      <SliderRow
        label={`Line thickness · ${thickness}`}
        min={1}
        max={8}
        step={0.5}
        value={thickness}
        onChange={(n) => onConfig({ jointAngleChartLineThickness: n })}
      />
      <SliderRow
        label={`Trace height · ${Math.round(traceHeight * 100)}%`}
        min={0.08}
        max={0.5}
        step={0.01}
        value={traceHeight}
        onChange={(n) => onConfig({ jointAngleChartHeight: n })}
      />
      <SliderRow
        label={`Trace vertical · ${vertical.toFixed(2)}`}
        min={0}
        max={1}
        step={0.01}
        value={vertical}
        onChange={(n) => {
          onVertical(n);
          onConfig({ jointAngleChartVerticalOffset: n });
        }}
      />
    </div>
  );
}

function SliderRow({
  label,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block text-sm">
      <span className="text-[color:var(--muted-foreground)]">{label}</span>
      <input
        type="range"
        className="mt-1 w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function SegmentEditor({
  index,
  draft,
  activities,
  feedLoading,
  fieldClass,
  chartDefaults,
  chartStyleControls,
  onChange,
  onPlateFile,
}: {
  index: number;
  draft: SegmentDraft;
  activities: { id: string; title: string; subtitle: string }[];
  feedLoading: boolean;
  fieldClass: string;
  chartDefaults: {
    x: number;
    y: number;
    height: number;
    fadeStartFrame: number;
    fadeDurationFrames: number;
    entry: EntryPreset;
  };
  /** Shared glass/size knobs — usually only on segment 0. */
  chartStyleControls?: ReactNode;
  onChange: (patch: Partial<SegmentDraft>) => void;
  onPlateFile: (file: File | null) => void;
}) {
  const patchChart = (ci: number, patch: Partial<JointAngleChart>) => {
    onChange({
      charts: draft.charts.map((row, j) =>
        j === ci ? { ...row, ...patch } : row
      ),
    });
  };

  return (
    <fieldset className="rounded-xl border border-[color:var(--border-secondary)] p-4">
      <legend className="px-1 text-sm font-medium">Segment {index + 1}</legend>
      <div className="mt-2 space-y-3">
        <div className="flex gap-3 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="radio"
              checked={draft.source === "activity"}
              onChange={() => onChange({ source: "activity", overlays: "on" })}
            />
            Activity video
          </label>
          <label className="flex items-center gap-2">
            <input
              type="radio"
              checked={draft.source === "media"}
              onChange={() => onChange({ source: "media", overlays: "off" })}
            />
            Media / upload
          </label>
        </div>

        {draft.source === "activity" || draft.source === "media" ? (
          <label className="block text-sm">
            <span className="mb-1 block text-[color:var(--muted-foreground)]">
              {draft.source === "media"
                ? "Link analysis (optional activity)"
                : "Activity"}
            </span>
            <ExportPanelSelect
              aria-label="Activity"
              value={draft.activityId}
              disabled={feedLoading}
              searchable
              searchPlaceholder="Search activities…"
              placeholder={feedLoading ? "Loading…" : "Select activity…"}
              onSelect={(v) => onChange({ activityId: v })}
              options={[
                {
                  value: "",
                  label:
                    draft.source === "media"
                      ? "None (media only)"
                      : "Select activity…",
                },
                ...activities.map((a) => ({
                  value: a.id,
                  label: a.subtitle
                    ? `${a.title} — ${a.subtitle}`
                    : a.title,
                })),
              ]}
              contentClassName="max-h-72"
            />
          </label>
        ) : null}

        {draft.source === "media" ? (
          <>
            <label className="block text-sm">
              <span className="text-[color:var(--muted-foreground)]">
                Upload plate clip
              </span>
              <input
                type="file"
                accept="video/mp4,video/webm,video/*"
                className="mt-1 block w-full text-sm"
                onChange={(e) => onPlateFile(e.target.files?.[0] ?? null)}
              />
            </label>
            <label className="block text-sm">
              <span className="text-[color:var(--muted-foreground)]">
                Or plate URL / path
              </span>
              <input
                className={fieldClass}
                value={draft.plateSrc.startsWith("blob:") ? "" : draft.plateSrc}
                onChange={(e) => onChange({ plateSrc: e.target.value })}
                placeholder="/reels/plate.mp4 or https://…"
              />
            </label>
            {draft.plateSrc.startsWith("blob:") ? (
              <span className="text-xs text-[color:var(--muted-foreground)]">
                Using uploaded plate (preview blob)
              </span>
            ) : null}
          </>
        ) : null}

        <div className="space-y-3">
          <span className="text-sm text-[color:var(--muted-foreground)]">
            HUD charts
          </span>
          {draft.charts.map((c, ci) => {
            const x = c.x ?? chartDefaults.x;
            const y =
              c.y ??
              chartDefaults.y + ci * (chartDefaults.height + CHART_STACK_GAP);
            const fadeStart = c.fadeStartFrame ?? chartDefaults.fadeStartFrame;
            const fadeDur =
              c.fadeDurationFrames ?? chartDefaults.fadeDurationFrames;
            const entry = c.entry ?? chartDefaults.entry;
            const lineColor = c.lineColor?.trim() || DEFAULT_CHART_LINE_COLOR_DARK;
            return (
              <div
                key={`${c.joint}-${ci}`}
                className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3"
              >
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <ExportPanelSelect
                      aria-label={`Chart ${ci + 1} joint`}
                      value={c.joint}
                      onSelect={(v) =>
                        patchChart(ci, { joint: v as AngleJointKey })
                      }
                      options={JOINT_OPTIONS}
                    />
                  </div>
                  <button
                    type="button"
                    className="shrink-0 text-xs underline text-[color:var(--muted-foreground)]"
                    onClick={() =>
                      onChange({
                        charts: draft.charts.filter((_, j) => j !== ci),
                      })
                    }
                  >
                    Remove
                  </button>
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-[color:var(--muted-foreground)]">
                    Line color
                  </span>
                  <input
                    type="color"
                    aria-label={`Chart ${ci + 1} line color`}
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(lineColor)
                        ? lineColor
                        : DEFAULT_CHART_LINE_COLOR_DARK
                    }
                    onChange={(e) =>
                      patchChart(ci, { lineColor: e.target.value })
                    }
                    className="h-8 w-10 cursor-pointer rounded border border-[color:var(--border-secondary)] bg-transparent"
                  />
                  <input
                    type="text"
                    value={lineColor}
                    onChange={(e) =>
                      patchChart(ci, { lineColor: e.target.value })
                    }
                    className="min-w-0 flex-1 rounded-lg border border-[color:var(--border-secondary)] bg-[color:var(--card-bg)] px-2 py-1.5 font-mono text-xs"
                  />
                </label>
                <label className="block text-sm">
                  <span className="mb-1 block text-[color:var(--muted-foreground)]">
                    Entry direction
                  </span>
                  <ExportPanelSelect
                    aria-label={`Chart ${ci + 1} entry`}
                    value={entry}
                    onSelect={(v) =>
                      patchChart(ci, { entry: v as EntryPreset })
                    }
                    options={ENTRY_OPTIONS}
                  />
                </label>
                <SliderRow
                  label={`X · ${x.toFixed(2)}`}
                  min={CHART_X_MIN}
                  max={CHART_X_MAX}
                  step={0.01}
                  value={x}
                  onChange={(nx) => patchChart(ci, { x: nx })}
                />
                <SliderRow
                  label={`Y · ${y.toFixed(2)}`}
                  min={CHART_Y_MIN}
                  max={CHART_Y_MAX}
                  step={0.01}
                  value={y}
                  onChange={(ny) => patchChart(ci, { y: ny })}
                />
                <SliderRow
                  label={`Fade-in · ${fadeStart}f`}
                  min={0}
                  max={180}
                  step={1}
                  value={fadeStart}
                  onChange={(fadeStartFrame) =>
                    patchChart(ci, { fadeStartFrame })
                  }
                />
                <SliderRow
                  label={`Fade duration · ${fadeDur}f`}
                  min={1}
                  max={90}
                  step={1}
                  value={fadeDur}
                  onChange={(fadeDurationFrames) =>
                    patchChart(ci, { fadeDurationFrames })
                  }
                />
              </div>
            );
          })}
          {draft.charts.length < MAX_CHARTS_PER_SEGMENT ? (
            <button
              type="button"
              className="text-sm underline text-[color:var(--primary)]"
              onClick={() => {
                const used = new Set(draft.charts.map((row) => row.joint));
                const nextJoint =
                  JOINT_OPTIONS.find((j) => !used.has(j.value))?.value ??
                  "leftKneeAngles";
                const i = draft.charts.length;
                onChange({
                  charts: [
                    ...draft.charts,
                    {
                      kind: "jointAngle",
                      joint: nextJoint,
                      x: chartDefaults.x,
                      y:
                        chartDefaults.y +
                        i * (chartDefaults.height + CHART_STACK_GAP),
                      fadeStartFrame: chartDefaults.fadeStartFrame,
                      fadeDurationFrames: chartDefaults.fadeDurationFrames,
                      entry: chartDefaults.entry,
                    },
                  ],
                });
              }}
            >
              Add chart
            </button>
          ) : null}
          {chartStyleControls}
          {!chartStyleControls ? (
            <span className="block text-xs text-[color:var(--muted-foreground)]">
              Each chart has its own X/Y, entry direction, and segment-local
              fade. Shared size/glass are under segment 1 HUD chart style.
            </span>
          ) : null}
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={draft.overlays === "on"}
            onChange={(e) =>
              onChange({ overlays: e.target.checked ? "on" : "off" })
            }
          />
          Live overlays use activity visualConfig (skeleton / joint chips)
        </label>
      </div>
    </fieldset>
  );
}
