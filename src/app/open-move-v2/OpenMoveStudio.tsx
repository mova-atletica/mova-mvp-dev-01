"use client";

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import Image from "next/image";
import * as Dialog from "@radix-ui/react-dialog";
import {
  AlertTriangle,
  Check,
  PanelLeftClose,
  PanelLeftOpen,
  Upload,
  Video,
  BarChart3,
  Loader2,
  X,
  Play,
} from "lucide-react";
import LiveVideoPlayer from "../../components/LiveVideoPlayer";
import { UsageGuideCarousel } from "../../components/UsageGuideCarousel";
import {
  computeAngleSeriesFromOpenMovePoses,
  optimizeOpenMovePosesForClient,
} from "../../lib/openMoveAngleSeries";
import {
  createMoveNetDetector,
  processVideoUrlForPoses,
} from "../../lib/tfjsProcessVideo";
import {
  analyzeCyclingDual,
  analyzePlank,
  analyzePoseFlexibility,
  analyzePullUps,
  analyzePushUps,
  analyzeSquat,
} from "../../lib/sportAnalysis";
import type {
  CyclingDualAnalysisResult,
  CyclingLeg,
  PoseFlexibilityAnalysisResult,
  PoseFlexibilityFocusArea,
  PoseFlexibilitySide,
  PlankAnalysisResult,
  PlankFacingSide,
  PullUpsAnalysisResult,
  PushUpsAnalysisResult,
  PushUpSide,
  SquatAnalysisResult,
  SquatSide,
  SportAnalysisKind,
} from "../../lib/sportAnalysis";
import {
  adviseOnSelectedSide,
  computeSideCoverage,
  sideCoverageWarning,
  type BodySide,
} from "../../lib/sportAnalysis/sideCoverage";
import type {
  ActivityPersistAnalysisMeta,
  ActivityPersistProgressPhase,
} from "../../lib/activityPersistMeta";
import type { SportMetricsSnapshot } from "../../lib/effects/stats";
import { createClient } from "../../lib/supabase/client";
import { retryActivitySessionVideo } from "../../lib/persistActivitySession";

import AssetVideoPlayerStage from "../motion-explore/AssetVideoPlayerStage";
import MotionAnalysisPanel from "../motion-explore/MotionAnalysisPanel";
import {
  AssetVideoPlayerChromeExportFooter,
  AssetVideoPlayerChromeRailScroll,
} from "../motion-explore/AssetVideoPlayerChromeRail";
import { useAssetVideoEngine } from "../motion-explore/useAssetVideoEngine";
import {
  AssetVideoEngineProvider,
  useAssetVideoEngineContext,
  useOptionalAssetVideoEngine,
} from "../motion-explore/assetVideoEngineContext";
import AppMegaMenu from "../../components/AppMegaMenu";
import { buildLeaderboardScorePayload } from "../../lib/leaderboardScore";
import { ProgramModalCloseButton } from "../../components/exercise-studio/ExerciseStudioProgramControls";
import { openMoveSessionHasActiveWork } from "../../lib/openMoveSession";
import { defaultOpenMoveSessionTitle } from "../../lib/openMoveSessionTitle";
import { activityTitleForScore } from "../../lib/activityFromScore";
import {
  ARCHIVE_RAIL_WIDTH_COLLAPSED,
  archiveCollapsedRailControlClass,
} from "../../components/archive/archiveRailTheme";
import OpenMoveSportSetupFields, {
  OpenMoveSportSetupTip,
  sportHasSetupControls,
} from "./OpenMoveSportSetupFields";
import { EmbeddedModalPopoverProvider } from "../../contexts/EmbeddedModalPopoverContext";
import { useAccount } from "../../contexts/MockAuthContext";
import type { LeaderboardScorePayload } from "../../types/account";
import type { SessionMovementMetrics } from "../../types/accountActivity";
import {
  getSportAnalysisLabel,
  type OpenMoveStudioProps,
} from "../../types/openMoveStudio";
import type { VisualOverlayPreset } from "../../lib/visualOverlayPreset";
import {
  resolveActiveOverlayEffects,
  serializeVisualOverlayPreset,
} from "../../lib/visualOverlayPreset";
import {
  sportCaptureContextFromStudio,
  sportCaptureDefaults,
} from "../../lib/sportCaptureDefaults";
import { VisualOverlayConfigActions } from "../motion-explore/VisualOverlayConfigActions";

/** Inline theme borders — `var(--border)` from ThemeContext; avoids Tailwind v4 not emitting `.border-border-theme`. */
const borderRightTheme = { borderRight: "1px solid var(--border)" } as const;
const borderBottomTheme = { borderBottom: "1px solid var(--border)" } as const;
const borderTopTheme = { borderTop: "1px solid var(--border)" } as const;
const borderAllTheme = { border: "1px solid var(--border-secondary)" } as const;

/** Rail width — CSS transition only (no framer-motion). */
const openMoveRailWidthTransition = "width 0.35s ease-in-out";

/**
 * True when a Radix popover/menu is currently mounted (open) — export format/quality,
 * effect-config selects, apps menu, etc. Used to stop the mobile rail backdrop from closing
 * the panel when a tap is really just dismissing one of those popovers.
 */
function isRailPopoverContentOpen(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(document.querySelector("[data-radix-popper-content-wrapper]"));
}

/** Desktop analysis drawer: fixed cap so landscape video keeps room in the stage row. */
const DESKTOP_ANALYSIS_DRAWER_WIDTH = "clamp(20rem, 42vw, 40rem)";
/** Slightly narrower in the homepage modal so the drawer isn't clipped by modal inset. */
const DESKTOP_ANALYSIS_DRAWER_WIDTH_EMBEDDED = "clamp(18rem, 32vw, 28rem)";
const FEATURED_VIDEO_MP4_PATH = "/featured/featured.mp4";
const FEATURED_KEYPOINTS_PATH = "/featured/featured-keypoints.json";
const FEATURED_FRAME_INTERVAL_SEC = 0.1;
const MOBILE_PERFORMANCE_NOTICE_STORAGE_KEY = "openMoveMobilePerformanceNoticeDismissed";
const SESSION_SAVE_FAILED =
  "This session could not be saved to your Activity. Check your connection and analyze again.";

/** The side the analyzed sport measured, for coverage advice. Null when it uses both. */
function selectedSideForSport(
  sport: SportAnalysisKind,
  setup: AnalyzedSetupSnapshot
): BodySide | null {
  if (sport === "plank") return setup.plankFacingSide;
  if (sport === "squat") return setup.squatSide;
  if (sport === "pushups") return setup.pushUpSide;
  if (sport === "cycling") return setup.cyclingLeg;
  if (sport === "poseFlexibility") return setup.poseFlexibilitySide;
  return null;
}

function openMovePortalLayers(embedded: boolean) {
  if (!embedded) {
    return {
      mobileRailBackdrop: 200,
      mobileRail: 210,
      guideOverlay: 215,
      guideContent: 220,
      analyticsOverlay: 215,
      analyticsContent: 220,
      performanceOverlay: 225,
      performanceContent: 226,
      liveOverlay: 230,
      liveContent: 231,
    } as const;
  }
  return {
    mobileRailBackdrop: 300,
    mobileRail: 310,
    guideOverlay: 315,
    guideContent: 320,
    analyticsOverlay: 315,
    analyticsContent: 320,
    performanceOverlay: 325,
    performanceContent: 326,
    liveOverlay: 330,
    liveContent: 331,
  } as const;
}

/** Stage overlay play/pause — tap center play to start, tap video area to pause. */
function StudioStagePlaybackOverlay() {
  const engine = useOptionalAssetVideoEngine();
  if (!engine) return null;
  const { isPlaying, toggleVideoPlayback } = engine;
  return (
    <>
      {isPlaying ? (
        <button
          type="button"
          onClick={toggleVideoPlayback}
          className="absolute inset-0 z-20 cursor-pointer"
          aria-label="Pause video"
        >
          
        </button>
      ) : (
        <div className="absolute inset-0 z-30 flex items-center justify-center">
          <button
            type="button"
            onClick={toggleVideoPlayback}
            style={borderAllTheme}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[color:color-mix(in_srgb,var(--card-bg)_88%,transparent)] text-[color:var(--foreground)] shadow-lg backdrop-blur-md transition hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]"
            aria-label="Play video"
            title="Play"
          >
            <Play className="h-5 w-5 translate-x-[1px]" stroke="currentColor" />
          </button>
        </div>
      )}
    </>
  );
}

function PausePlaybackWhenMobileAnalyticsOpen({ active }: { active: boolean }) {
  const engine = useOptionalAssetVideoEngine();

  useEffect(() => {
    if (!active) return;
    const video = engine?.videoRef?.current;
    if (!video || video.paused) return;
    video.pause();
  }, [active, engine]);

  return null;
}

/** Download & export — full-bleed rail footer; only when engine exists (session ready). */
function StudioRailExportFooter() {
  const engine = useOptionalAssetVideoEngine();
  if (!engine) return null;
  return (
    <AssetVideoPlayerChromeExportFooter engine={engine} accordionTitle="Download & export" />
  );
}

/** Effects rail — only valid inside AssetVideoEngineProvider */
function StudioPanelChrome({
  scrollContainer = "internal",
}: {
  scrollContainer?: "internal" | "passthrough";
}) {
  const engine = useAssetVideoEngineContext();
  return <AssetVideoPlayerChromeRailScroll engine={engine} scrollContainer={scrollContainer} />;
}

function AssetVideoSessionBridge({
  session,
  sportAnalysisKind,
  sportMetricsSnapshot,
  initialVisualConfig = null,
  restrictMiniAppOverlays = false,
  partnerEffectsEnabled = false,
  watermarkExports = false,
  metricsOnlyReplay = false,
  playbackPixelSize = null,
  sportAnalysis = null,
  sessionKind = "studio",
  children,
}: {
  session: SessionState & { status: "ready" };
  sportAnalysisKind: SportAnalysisKind;
  sportMetricsSnapshot: SportMetricsSnapshot | null;
  initialVisualConfig?: VisualOverlayPreset | null;
  restrictMiniAppOverlays?: boolean;
  partnerEffectsEnabled?: boolean;
  watermarkExports?: boolean;
  metricsOnlyReplay?: boolean;
  playbackPixelSize?: { width: number; height: number } | null;
  sportAnalysis?: unknown | null;
  sessionKind?: "mini-app" | "studio";
  children: React.ReactNode;
}) {
  const engine = useAssetVideoEngine({
    videoUrl: session.videoUrl ?? "",
    poses: session.poses,
    exerciseTitle: session.sessionLabel,
    sportAnalysisKind,
    sportMetricsSnapshot,
    restrictMiniAppOverlays,
    partnerEffectsEnabled,
    watermarkExports,
    poseTimestamps: session.poseTimestamps,
    frameIntervalSec: session.frameIntervalSec,
    metricsOnlyReplay,
    playbackPixelSize,
    sportAnalysis,
    sessionKind,
  });
  const hydratedVisualRef = useRef(false);
  const overlaySession = sportCaptureContextFromStudio({
    isQuickAnalysis: sessionKind === "mini-app",
    sportAnalysisKind,
    sportAnalysis,
  });

  useEffect(() => {
    if (hydratedVisualRef.current) return;
    const effects = resolveActiveOverlayEffects({
      rawVisualConfig: initialVisualConfig,
      restrictMiniAppOverlays,
      partnerEffectsEnabled,
      session: overlaySession,
    });
    if (effects.length === 0) return;
    hydratedVisualRef.current = true;
    engine.setActiveEffects(effects);
  }, [
    engine,
    initialVisualConfig,
    restrictMiniAppOverlays,
    partnerEffectsEnabled,
    overlaySession,
  ]);

  return <AssetVideoEngineProvider engine={engine}>{children}</AssetVideoEngineProvider>;
}

/** Provides video engine context when session has poses + video (for panel chrome + stage). */
function ConditionalEngineBridge({
  session,
  sportAnalysisKind,
  sportMetricsSnapshot,
  showVideoEngine,
  initialVisualConfig = null,
  restrictMiniAppOverlays = false,
  partnerEffectsEnabled = false,
  watermarkExports = false,
  sportAnalysis = null,
  sessionKind = "studio",
  children,
}: {
  session: SessionState;
  sportAnalysisKind: SportAnalysisKind;
  sportMetricsSnapshot: SportMetricsSnapshot | null;
  showVideoEngine: boolean;
  initialVisualConfig?: VisualOverlayPreset | null;
  restrictMiniAppOverlays?: boolean;
  partnerEffectsEnabled?: boolean;
  watermarkExports?: boolean;
  sportAnalysis?: unknown | null;
  sessionKind?: "mini-app" | "studio";
  children: React.ReactNode;
}) {
  const hasPoses = (session.poses?.length ?? 0) > 0;
  const metricsOnlyReplay =
    session.status === "ready" && !session.videoUrl && hasPoses;

  if (
    showVideoEngine &&
    session.status === "ready" &&
    hasPoses &&
    (session.videoUrl || metricsOnlyReplay)
  ) {
    return (
      <AssetVideoSessionBridge
        session={session as SessionState & { status: "ready" }}
        sportAnalysisKind={sportAnalysisKind}
        sportMetricsSnapshot={sportMetricsSnapshot}
        initialVisualConfig={initialVisualConfig}
        restrictMiniAppOverlays={restrictMiniAppOverlays}
        partnerEffectsEnabled={partnerEffectsEnabled}
        watermarkExports={watermarkExports}
        metricsOnlyReplay={metricsOnlyReplay}
        playbackPixelSize={session.playbackPixelSize}
        sportAnalysis={sportAnalysis}
        sessionKind={sessionKind}
      >
        {children}
      </AssetVideoSessionBridge>
    );
  }
  return <>{children}</>;
}

type SessionStatus =
  | "idle"
  | "loading_sample"
  | "clip_ready"
  | "processing_video"
  | "ready"
  | "error";

type AnalyzedSetupSnapshot = {
  cyclingLeg: CyclingLeg;
  plankFacingSide: PlankFacingSide;
  squatSide: SquatSide;
  pushUpSide: PushUpSide;
  poseFlexibilitySide: PoseFlexibilitySide;
  poseFlexibilityFocusAreas: PoseFlexibilityFocusArea[];
};

function analyzedSetupSnapshot(
  cyclingLeg: CyclingLeg,
  plankFacingSide: PlankFacingSide,
  squatSide: SquatSide,
  pushUpSide: PushUpSide,
  poseFlexibilitySide: PoseFlexibilitySide,
  poseFlexibilityFocusAreas: PoseFlexibilityFocusArea[]
): AnalyzedSetupSnapshot {
  return {
    cyclingLeg,
    plankFacingSide,
    squatSide,
    pushUpSide,
    poseFlexibilitySide,
    poseFlexibilityFocusAreas: [...poseFlexibilityFocusAreas],
  };
}

function analyzedSetupsMatch(a: AnalyzedSetupSnapshot, b: AnalyzedSetupSnapshot): boolean {
  if (a.cyclingLeg !== b.cyclingLeg) return false;
  if (a.plankFacingSide !== b.plankFacingSide) return false;
  if (a.squatSide !== b.squatSide) return false;
  if (a.pushUpSide !== b.pushUpSide) return false;
  if (a.poseFlexibilitySide !== b.poseFlexibilitySide) return false;
  if (a.poseFlexibilityFocusAreas.length !== b.poseFlexibilityFocusAreas.length) return false;
  return a.poseFlexibilityFocusAreas.every((area) => b.poseFlexibilityFocusAreas.includes(area));
}

function visualConfigForCapture(opts: {
  visualConfigRef: React.MutableRefObject<VisualOverlayPreset | null>;
  sportAnalysisKind: SportAnalysisKind;
  sportAnalysis: unknown;
  setup: AnalyzedSetupSnapshot;
  isQuickAnalysis: boolean;
}): VisualOverlayPreset {
  if (opts.visualConfigRef.current) return opts.visualConfigRef.current;
  return sportCaptureDefaults(
    sportCaptureContextFromStudio({
      isQuickAnalysis: opts.isQuickAnalysis,
      sportAnalysisKind: opts.sportAnalysisKind,
      sportAnalysis: opts.sportAnalysis,
      facingSide: selectedSideForSport(opts.sportAnalysisKind, opts.setup),
    })
  );
}

type SessionState = {
  status: SessionStatus;
  errorMessage?: string;
  videoUrl: string | null;
  videoSources: Array<{ src: string; type: string }> | null;
  poses: any[];
  angles: ReturnType<typeof computeAngleSeriesFromOpenMovePoses> | null;
  /** Time between pose samples (seconds); matches MoveNet video scan interval. */
  frameIntervalSec: number | null;
  /** Intrinsic pixel size at estimatePoses time (Storage poses.json / iOS normalize). */
  videoWidth: number | null;
  videoHeight: number | null;
  /** Pose coordinate space when replaying without video. */
  playbackPixelSize?: { width: number; height: number } | null;
  /** ARKit Live mp4 timeline; null for web/Vision uniform sampling. */
  poseTimestamps: number[] | null;
  /** Saved Insights + panel ROM; used when opening an activity (no recalc). */
  metrics: SessionMovementMetrics | null;
  /** UI label for current clip */
  sessionLabel: string;
  /** featured | upload | live */
  source: "featured" | "upload" | "live";
};

const initialSession: SessionState = {
  status: "loading_sample",
  /** Featured clip URL from first paint so the browser can fetch video while keypoints load. */
  videoUrl: FEATURED_VIDEO_MP4_PATH,
  videoSources: null,
  poses: [],
  angles: null,
  frameIntervalSec: null,
  videoWidth: null,
  videoHeight: null,
  poseTimestamps: null,
  metrics: null,
  sessionLabel: "",
  source: "featured",
};

const idleSession: SessionState = {
  status: "idle",
  videoUrl: null,
  videoSources: null,
  poses: [],
  angles: null,
  frameIntervalSec: null,
  videoWidth: null,
  videoHeight: null,
  poseTimestamps: null,
  metrics: null,
  sessionLabel: "",
  source: "upload",
};

/** Archive modal — default Open Movement Viz starts empty (no featured sample). */
const embeddedStudioIdleSession: SessionState = { ...idleSession };

export default function OpenMoveStudio({
  mode = "default",
  initialSport = "pullups",
  analysisTitle,
  setupHint,
  embedded = false,
  embeddedCloseConfirmOpen = false,
  onClose,
  onActiveSessionChange,
  onUnsavedAnalysisChange,
  analysisSlug,
  onQuickAnalysisComplete,
  onStudioSessionPersist,
  initialHydration = null,
}: OpenMoveStudioProps = {}) {
  const isQuickAnalysis = mode === "quickAnalysis";
  const isHydrated = Boolean(initialHydration);
  const embeddedQuickAnalysis = embedded && isQuickAnalysis;
  const portalLayers = openMovePortalLayers(embedded);
  const skipFeaturedSample = (embedded && !isQuickAnalysis) || isHydrated;
  const deferRailUntilVideo = skipFeaturedSample || embeddedQuickAnalysis;
  const [session, setSession] = useState<SessionState>(() => {
    if (initialHydration) {
      return {
        status: "ready",
        videoUrl: initialHydration.videoUrl,
        videoSources: null,
        poses: initialHydration.poses,
        angles: initialHydration.angles,
        frameIntervalSec: initialHydration.frameIntervalSec,
        videoWidth: null,
        videoHeight: null,
        playbackPixelSize: initialHydration.playbackPixelSize ?? null,
        poseTimestamps: initialHydration.poseTimestamps,
        metrics: initialHydration.metrics,
        sessionLabel: initialHydration.sessionLabel,
        source: "upload",
      };
    }
    if (isQuickAnalysis) return idleSession;
    if (skipFeaturedSample) return embeddedStudioIdleSession;
    return initialSession;
  });
  const sessionVideoUrlRef = useRef<string | null>(session.videoUrl);
  sessionVideoUrlRef.current = session.videoUrl;
  /** In-memory upload/live bytes for reliable Activity video save (avoid re-fetching blob: URLs). */
  const videoBlobRef = useRef<Blob | null>(null);
  const videoFileNameRef = useRef<string | null>(null);
  const studioPersistKeyRef = useRef<string | null>(
    initialHydration
      ? `${initialHydration.activityId}:${initialHydration.poses.length}:${initialHydration.frameIntervalSec}`
      : null
  );
  const railVisible = !deferRailUntilVideo || session.status !== "idle";
  /** MVP sport analysis (cleared when a new clip is processed). */
  const [cyclingAnalysisResult, setCyclingAnalysisResult] = useState<CyclingDualAnalysisResult | null>(
    () =>
      initialHydration?.sportAnalysisKind === "cycling"
        ? (initialHydration.sportAnalysis as CyclingDualAnalysisResult | null)
        : null
  );
  const [cyclingAnalysisError, setCyclingAnalysisError] = useState<string | null>(null);
  const [pullUpsAnalysisResult, setPullUpsAnalysisResult] = useState<PullUpsAnalysisResult | null>(
    () =>
      initialHydration?.sportAnalysisKind === "pullups"
        ? (initialHydration.sportAnalysis as PullUpsAnalysisResult | null)
        : null
  );
  const [pullUpsAnalysisError, setPullUpsAnalysisError] = useState<string | null>(null);
  const [plankAnalysisResult, setPlankAnalysisResult] = useState<PlankAnalysisResult | null>(() =>
    initialHydration?.sportAnalysisKind === "plank"
      ? (initialHydration.sportAnalysis as PlankAnalysisResult | null)
      : null
  );
  const [plankAnalysisError, setPlankAnalysisError] = useState<string | null>(null);
  const [squatAnalysisResult, setSquatAnalysisResult] = useState<SquatAnalysisResult | null>(() =>
    initialHydration?.sportAnalysisKind === "squat"
      ? (initialHydration.sportAnalysis as SquatAnalysisResult | null)
      : null
  );
  const [squatAnalysisError, setSquatAnalysisError] = useState<string | null>(null);
  const [pushUpsAnalysisResult, setPushUpsAnalysisResult] = useState<PushUpsAnalysisResult | null>(
    () =>
      initialHydration?.sportAnalysisKind === "pushups"
        ? (initialHydration.sportAnalysis as PushUpsAnalysisResult | null)
        : null
  );
  const [pushUpsAnalysisError, setPushUpsAnalysisError] = useState<string | null>(null);
  const [poseFlexibilityAnalysisResult, setPoseFlexibilityAnalysisResult] =
    useState<PoseFlexibilityAnalysisResult | null>(() =>
      initialHydration?.sportAnalysisKind === "poseFlexibility"
        ? (initialHydration.sportAnalysis as PoseFlexibilityAnalysisResult | null)
        : null
    );
  const [poseFlexibilityAnalysisError, setPoseFlexibilityAnalysisError] = useState<string | null>(null);
  const hydrateSportKind = initialHydration?.sportAnalysisKind ?? null;
  const sportAnalysisKind: SportAnalysisKind = isQuickAnalysis
    ? initialSport
    : hydrateSportKind ?? "cycling";
  const [cyclingLeg, setCyclingLeg] = useState<CyclingLeg>("left");
  const [cyclingKneeMenuOpen, setCyclingKneeMenuOpen] = useState(false);
  const [plankFacingSide, setPlankFacingSide] = useState<PlankFacingSide>("left");
  const [plankSideMenuOpen, setPlankSideMenuOpen] = useState(false);
  const [squatSide, setSquatSide] = useState<SquatSide>("left");
  const [squatSideMenuOpen, setSquatSideMenuOpen] = useState(false);
  const [pushUpSide, setPushUpSide] = useState<PushUpSide>("left");
  const [pushUpSideMenuOpen, setPushUpSideMenuOpen] = useState(false);
  const [poseFlexibilitySide, setPoseFlexibilitySide] = useState<PoseFlexibilitySide>("left");
  const [poseFlexibilitySideMenuOpen, setPoseFlexibilitySideMenuOpen] = useState(false);
  const [poseFlexibilityFocusAreas, setPoseFlexibilityFocusAreas] = useState<PoseFlexibilityFocusArea[]>([
    "hips",
    "torso",
  ]);
  const [hasAnalyzed, setHasAnalyzed] = useState(() => isHydrated);
  const [lastAnalyzedSetup, setLastAnalyzedSetup] = useState<AnalyzedSetupSnapshot | null>(null);
  const [panelOpen, setPanelOpen] = useState(() => !deferRailUntilVideo || isHydrated);
  const [namePrompt, setNamePrompt] = useState<{
    draft: string;
    pendingKey: string;
    pending: {
      videoUrl: string | null;
      videoBlob?: Blob | null;
      videoFileName?: string | null;
      angles: NonNullable<SessionState["angles"]>;
      poses: any[];
      frameIntervalSec: number;
      videoWidth?: number | null;
      videoHeight?: number | null;
      poseTimestamps?: number[] | null;
      sessionLabel: string | null;
    };
  } | null>(null);
  const namePromptRef = useRef(namePrompt);
  namePromptRef.current = namePrompt;
  const [savedSessionTitle, setSavedSessionTitle] = useState<string | null>(
    () => initialHydration?.headerTitle ?? null
  );
  const [savedActivityId, setSavedActivityId] = useState<string | null>(
    () => initialHydration?.activityId ?? null
  );
  /** Save failed outright, or saved without part of the replay payload. */
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Analysis saved but video upload failed — in-session retry while blob is held. */
  const [videoUploadFailed, setVideoUploadFailed] = useState(false);
  const [videoRetrying, setVideoRetrying] = useState(false);
  const visualConfigRef = useRef<VisualOverlayPreset | null>(
    initialHydration?.visualConfig ?? null
  );
  /** Mini-app score ready to post from the left rail (replaces auto modal). */
  const [leaderboardScore, setLeaderboardScore] = useState<LeaderboardScorePayload | null>(null);
  const [leaderboardPosted, setLeaderboardPosted] = useState(false);
  /**
   * Mini-app analysis waiting on an explicit save. Held rather than persisted on
   * completion so switching the tracked side and re-analyzing does not leave a
   * row (and an upload) behind for every attempt.
   */
  const [pendingSave, setPendingSave] = useState<{
    score: LeaderboardScorePayload;
    meta: ActivityPersistAnalysisMeta;
  } | null>(null);
  /** Draft Activity title for mini-app / quick-analysis save (defaults from sport). */
  const [miniAppSessionTitleDraft, setMiniAppSessionTitleDraft] = useState("");
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">("idle");
  const [savePhase, setSavePhase] = useState<ActivityPersistProgressPhase | null>(null);
  const pendingSaveRef = useRef(pendingSave);
  pendingSaveRef.current = pendingSave;
  const saveStateRef = useRef(saveState);
  saveStateRef.current = saveState;
  /** Warns when the analyzed side barely tracked, naming the side that did. */
  const [sideCoverageNotice, setSideCoverageNotice] = useState<string | null>(null);
  const {
    isAuthenticated,
    profile,
    canPostToLeaderboard,
    submitLeaderboardScore,
    openSignIn,
    openOnboarding,
    hasCoachAccess,
    hasProAccess,
  } = useAccount();

  const saveProgressLabel = (phase: ActivityPersistProgressPhase | null) => {
    switch (phase) {
      case "poses":
        return "Uploading analysis data…";
      case "video":
        return "Uploading video…";
      case "analysis":
      default:
        return "Saving analysis…";
    }
  };
  /** Live capture stays a partner tool during beta; everyone else uploads a clip. */
  const canRecordLive = hasCoachAccess;
  const partnerEffectsEnabled = hasCoachAccess;
  const restrictMiniAppOverlays = isQuickAnalysis && !hasProAccess;
  const watermarkExports = isQuickAnalysis && !hasProAccess;
  /** Post only after Activity save finishes (and Pro video upload succeeds when required). */
  const canOfferLeaderboardPost =
    saveState === "saved" && !(hasProAccess && videoUploadFailed);
  const [isDesktop, setIsDesktop] = useState(false);
  const [viewportResolved, setViewportResolved] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [analyticsDrawerOpen, setAnalyticsDrawerOpen] = useState(true);
  /** Keeps analysis UI mounted until width collapse finishes so close animation stays smooth. */
  const [analyticsDrawerContentMounted, setAnalyticsDrawerContentMounted] = useState(true);
  const analyticsDrawerOpenRef = useRef(analyticsDrawerOpen);
  analyticsDrawerOpenRef.current = analyticsDrawerOpen;
  const [guideOpen, setGuideOpen] = useState(false);
  const [mobilePerformanceNoticeOpen, setMobilePerformanceNoticeOpen] = useState(false);
  const [detectorReady, setDetectorReady] = useState(false);
  const [tfProgress, setTfProgress] = useState(0);
  const [showLiveModal, setShowLiveModal] = useState(false);
  const [uploadDragActive, setUploadDragActive] = useState(false);
  const [uploadRejectHint, setUploadRejectHint] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const detectorRef = useRef<Awaited<ReturnType<typeof createMoveNetDetector>> | null>(null);
  const [videoIntrinsicAspect, setVideoIntrinsicAspect] = useState<{
    width: number;
    height: number;
  } | null>(null);

  /** Avoid SSR mismatch; portal target only exists on client. */
  const [portalTarget, setPortalTarget] = useState<HTMLElement | null>(null);
  /**
   * Defer backdrop pointer events so the same touch that opened the rail
   * does not immediately hit the full-screen close target (ghost close).
   */
  const [mobileRailBackdropReady, setMobileRailBackdropReady] = useState(false);
  /**
   * Set on the backdrop's pointerdown when a rail popover is open, so the ensuing click
   * (which really dismissed the popover) does not also collapse the panel.
   */
  const suppressBackdropCloseRef = useRef(false);

  /**
   * Portal mobile rail into the studio root (not document.body) so embedded Dialog
   * treats panel taps as inside content. Whitelisting body-portaled rail + preventDefault
   * on onPointerDownOutside cancels the original pointerdown and breaks all panel clicks.
   */
  const setStudioRootRef = useCallback((node: HTMLDivElement | null) => {
    setPortalTarget(node);
  }, []);
  const overlaySportMetricsSnapshot = useMemo(() => {
    if (!isQuickAnalysis) return null;
    const cadence = cyclingAnalysisResult?.trough?.cadence_rpm ?? cyclingAnalysisResult?.peak?.cadence_rpm ?? null;
    const repeatabilityRmse =
      cyclingAnalysisResult?.trough?.smoothness?.rmseOverallDeg ??
      cyclingAnalysisResult?.peak?.smoothness?.rmseOverallDeg ??
      null;
    const repeatabilityPct =
      repeatabilityRmse == null || !Number.isFinite(repeatabilityRmse)
        ? null
        : Math.max(0, Math.min(100, 100 - Math.min(100, repeatabilityRmse)));
    const repCount = pullUpsAnalysisResult?.rep_count ?? null;
    const squatReps = squatAnalysisResult?.rep_count ?? null;
    const pushupsReps = pushUpsAnalysisResult?.rep_count ?? null;
    const poseFlexMetrics = poseFlexibilityAnalysisResult?.focusMetrics ?? [];
    const poseMetric = (focusArea: PoseFlexibilityFocusArea) =>
      poseFlexMetrics.find((metric) => metric.focusArea === focusArea)?.value ?? null;

    const computeElbowSymmetry = () => {
      if (!session.angles) return null;
      const leftRaw = session.angles.leftElbowAngles;
      const rightRaw = session.angles.rightElbowAngles;
      if (!leftRaw?.length || !rightRaw?.length) return null;
      const left = leftRaw.filter((v) => v != null) as number[];
      const right = rightRaw.filter((v) => v != null) as number[];
      if (left.length === 0 || right.length === 0) return null;
      const lAvg = left.reduce((s, v) => s + v, 0) / left.length;
      const rAvg = right.reduce((s, v) => s + v, 0) / right.length;
      if (!Number.isFinite(lAvg) || !Number.isFinite(rAvg) || lAvg <= 0 || rAvg <= 0) return null;
      const diff = Math.abs(lAvg - rAvg);
      return Math.max(0, 100 - (diff / Math.max(lAvg, rAvg)) * 100);
    };

    return {
      cyclingCadenceRpm: cadence,
      cyclingStrokeRepeatability: repeatabilityPct,
      pullupsRepCount: repCount,
      pullupsElbowSymmetry: computeElbowSymmetry(),
      plankHoldDurationSec: plankAnalysisResult?.holdDurationSec ?? null,
      plankCorrectionCount: plankAnalysisResult?.correctionCount ?? null,
      plankAvgHipDeviation: null,
      plankAvgHipAngleDeg: plankAnalysisResult?.avgHipAngleDeg ?? null,
      squatRepCount: squatReps,
      pushupsRepCount: pushupsReps,
      poseFlexibilityLegsDeg: poseMetric("legs"),
      poseFlexibilityHipsDeg: poseMetric("hips"),
      poseFlexibilityTorsoDeg: poseMetric("torso"),
      poseFlexibilityShouldersDeg: poseMetric("shoulders"),
    };
  }, [
    isQuickAnalysis,
    cyclingAnalysisResult,
    pullUpsAnalysisResult,
    plankAnalysisResult,
    squatAnalysisResult,
    pushUpsAnalysisResult,
    poseFlexibilityAnalysisResult,
    session.angles,
  ]);

  useEffect(() => {
    if (!isDesktop && panelOpen) {
      setMobileRailBackdropReady(false);
      let cancelled = false;
      const id = window.requestAnimationFrame(() => {
        if (cancelled) return;
        window.requestAnimationFrame(() => {
          if (!cancelled) setMobileRailBackdropReady(true);
        });
      });
      return () => {
        cancelled = true;
        window.cancelAnimationFrame(id);
      };
    }
    setMobileRailBackdropReady(false);
  }, [isDesktop, panelOpen]);

  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      setIsDesktop(mq.matches);
      setViewportResolved(true);
    };
    onChange();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    }
    mq.addListener(onChange);
    return () => mq.removeListener(onChange);
  }, []);

  useEffect(() => {
    if (!viewportResolved) return;
    if (isDesktop) {
      setMobilePerformanceNoticeOpen(false);
      return;
    }
    try {
      if (window.localStorage.getItem(MOBILE_PERFORMANCE_NOTICE_STORAGE_KEY) === "true") return;
    } catch {
      // If storage is unavailable, show the notice for this session only.
    }
    setMobilePerformanceNoticeOpen(true);
  }, [isDesktop, viewportResolved]);

  const dismissMobilePerformanceNotice = useCallback(() => {
    try {
      window.localStorage.setItem(MOBILE_PERFORMANCE_NOTICE_STORAGE_KEY, "true");
    } catch {
      // Storage can be unavailable in restricted browser modes.
    }
    setMobilePerformanceNoticeOpen(false);
  }, []);

  useEffect(() => {
    onActiveSessionChange?.(openMoveSessionHasActiveWork(session, isQuickAnalysis));
  }, [session, isQuickAnalysis, onActiveSessionChange]);

  useEffect(() => {
    onUnsavedAnalysisChange?.(Boolean(pendingSave) && saveState !== "saved");
  }, [pendingSave, saveState, onUnsavedAnalysisChange]);

  useEffect(() => {
    if (deferRailUntilVideo && session.status !== "idle") {
      setPanelOpen(true);
    }
  }, [deferRailUntilVideo, session.status]);

  useEffect(() => {
    if (embeddedCloseConfirmOpen) {
      setPanelOpen(false);
    }
  }, [embeddedCloseConfirmOpen]);

  const togglePoseFlexibilityFocusArea = useCallback((area: PoseFlexibilityFocusArea) => {
    setPoseFlexibilityFocusAreas((prev) => {
      if (prev.includes(area)) {
        return prev.length <= 1 ? prev : prev.filter((item) => item !== area);
      }
      return prev.length >= 3 ? prev : [...prev, area];
    });
  }, []);

  useEffect(() => {
    if (!session.videoUrl) {
      setVideoIntrinsicAspect(null);
      return;
    }
    if (
      session.status !== "ready" &&
      session.status !== "loading_sample" &&
      session.status !== "processing_video" &&
      session.status !== "clip_ready"
    ) {
      setVideoIntrinsicAspect(null);
      return;
    }
    const url = session.videoUrl;
    setVideoIntrinsicAspect(null);
    let cancelled = false;
    const v = document.createElement("video");
    v.preload = "metadata";
    v.muted = true;
    v.playsInline = true;
    const onMeta = () => {
      if (cancelled) return;
      const w = v.videoWidth;
      const h = v.videoHeight;
      if (w > 0 && h > 0) {
        setVideoIntrinsicAspect({ width: w, height: h });
      }
    };
    v.addEventListener("loadedmetadata", onMeta);
    v.src = url;
    if (v.readyState >= HTMLMediaElement.HAVE_METADATA) {
      onMeta();
    }
    return () => {
      cancelled = true;
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeAttribute("src");
      v.load();
    };
  }, [session.status, session.videoUrl]);

  /** Portrait until intrinsic metadata; landscape if aspect ≥ 1.05 (avoids noisy 1:1 flicker). */
  const isLandscapeVideo = useMemo(() => {
    if (!videoIntrinsicAspect || videoIntrinsicAspect.height <= 0) return false;
    return videoIntrinsicAspect.width / videoIntrinsicAspect.height >= 1.05;
  }, [videoIntrinsicAspect]);

  /**
   * Desktop: when rail is collapsed and analysis is not using drawer width, grow the stage row
   * to the full video area (spacers stay zero). Inner row keeps justify-center so portrait stays centered.
   */
  const expandStageToRemainingWidth = useMemo(() => {
    if (!isDesktop || panelOpen) return false;
    if (!session.angles) return true;
    if (!analyticsDrawerContentMounted) return true;
    return !analyticsDrawerOpen;
  }, [
    isDesktop,
    panelOpen,
    session.angles,
    analyticsDrawerContentMounted,
    analyticsDrawerOpen,
  ]);

  useEffect(() => {
    if (isHydrated) return;
    let cancelled = false;
    (async () => {
      try {
        const d = await createMoveNetDetector();
        if (!cancelled) {
          detectorRef.current = d;
          setDetectorReady(true);
        }
      } catch (e) {
        console.error("MoveNet load failed:", e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isHydrated]);

  const onAnalyticsDrawerWidthTransitionEnd = useCallback(
    (e: React.TransitionEvent<HTMLDivElement>) => {
      if (e.propertyName !== "width" || e.target !== e.currentTarget) return;
      if (!analyticsDrawerOpenRef.current) {
        setAnalyticsDrawerContentMounted(false);
      }
    },
    []
  );

  useEffect(() => {
    if (analyticsDrawerOpen || !analyticsDrawerContentMounted) return;
    const id = window.setTimeout(() => {
      if (!analyticsDrawerOpenRef.current) {
        setAnalyticsDrawerContentMounted(false);
      }
    }, 400);
    return () => window.clearTimeout(id);
  }, [analyticsDrawerOpen, analyticsDrawerContentMounted]);

  const currentSetup = useMemo(
    () =>
      analyzedSetupSnapshot(
        cyclingLeg,
        plankFacingSide,
        squatSide,
        pushUpSide,
        poseFlexibilitySide,
        poseFlexibilityFocusAreas
      ),
    [cyclingLeg, plankFacingSide, squatSide, pushUpSide, poseFlexibilitySide, poseFlexibilityFocusAreas]
  );

  const setupChangedFromLastAnalyze = useMemo(() => {
    if (!lastAnalyzedSetup) return false;
    return !analyzedSetupsMatch(currentSetup, lastAnalyzedSetup);
  }, [currentSetup, lastAnalyzedSetup]);

  const sessionHasVideo = session.status !== "idle" && Boolean(session.videoUrl);
  const showVideoEngine = !embeddedQuickAnalysis || hasAnalyzed;
  /** Stays available after the first run so a mistaken side can be corrected. */
  const showAnalyzeButton =
    embeddedQuickAnalysis &&
    sessionHasVideo &&
    (!hasAnalyzed || setupChangedFromLastAnalyze);


  const clearSportAnalysisResults = useCallback(() => {
    setCyclingAnalysisResult(null);
    setCyclingAnalysisError(null);
    setPullUpsAnalysisResult(null);
    setPullUpsAnalysisError(null);
    setPlankAnalysisResult(null);
    setPlankAnalysisError(null);
    setSquatAnalysisResult(null);
    setSquatAnalysisError(null);
    setPushUpsAnalysisResult(null);
    setPushUpsAnalysisError(null);
    setPoseFlexibilityAnalysisResult(null);
    setPoseFlexibilityAnalysisError(null);
    setLeaderboardScore(null);
    setLeaderboardPosted(false);
  }, []);

  const applySportAnalysisFromData = useCallback(
    (
      angles: NonNullable<SessionState["angles"]>,
      poses: any[],
      frameIntervalSec: number,
      setup: AnalyzedSetupSnapshot,
      videoSize?: { videoWidth?: number | null; videoHeight?: number | null }
    ) => {
      setLeaderboardScore(null);
      setLeaderboardPosted(false);
      setPendingSave(null);
      setMiniAppSessionTitleDraft("");
      setSaveState("idle");
      setSavePhase(null);
      setVideoUploadFailed(false);

      const selectedSide = selectedSideForSport(sportAnalysisKind, setup);
      setSideCoverageNotice(
        selectedSide
          ? sideCoverageWarning(
              adviseOnSelectedSide(
                computeSideCoverage(poses, sportAnalysisKind),
                selectedSide
              )
            )
          : null
      );

      const emitQuickComplete = (
        kind: SportAnalysisKind,
        sportAnalysis: unknown,
        scoreBuilder: () => ReturnType<typeof buildLeaderboardScorePayload>
      ) => {
        if (!isQuickAnalysis || !analysisSlug) return;
        const payload = scoreBuilder();
        if (!payload) {
          setLeaderboardScore(null);
          setLeaderboardPosted(false);
          return;
        }
        setLeaderboardScore(payload);
        setLeaderboardPosted(false);
        setSaveError(null);
        // Held for an explicit save so re-analyzing a different side is free.
        setMiniAppSessionTitleDraft(activityTitleForScore(payload));
        setPendingSave({
          score: payload,
          meta: {
            videoUrl: sessionVideoUrlRef.current,
            videoBlob: videoBlobRef.current,
            videoFileName: videoFileNameRef.current,
            angles,
            poses,
            frameIntervalSec,
            videoWidth: videoSize?.videoWidth ?? null,
            videoHeight: videoSize?.videoHeight ?? null,
            poseTimestamps: session.poseTimestamps,
            sportAnalysisKind: kind,
            sportAnalysis,
            visualConfig: visualConfigForCapture({
              visualConfigRef,
              sportAnalysisKind: kind,
              sportAnalysis,
              setup,
              isQuickAnalysis: true,
            }),
          },
        });
      };

      if (sportAnalysisKind === "cycling") {
        setCyclingAnalysisResult(null);
        setCyclingAnalysisError(null);
        const res = analyzeCyclingDual({
          leftKneeAngles: angles.leftKneeAngles,
          rightKneeAngles: angles.rightKneeAngles,
          frameIntervalSec,
          leg: setup.cyclingLeg,
        });
        if (res.ok) {
          setCyclingAnalysisResult(res.result);
          setCyclingAnalysisError(null);
          emitQuickComplete("cycling", res.result, () =>
            buildLeaderboardScorePayload(analysisSlug!, "cycling", { cycling: res.result })
          );
        } else {
          setCyclingAnalysisResult(null);
          setCyclingAnalysisError(res.error);
        }
        return;
      }
      if (sportAnalysisKind === "pullups") {
        setPullUpsAnalysisResult(null);
        setPullUpsAnalysisError(null);
        const res = analyzePullUps({
          leftElbowAngles: angles.leftElbowAngles,
          rightElbowAngles: angles.rightElbowAngles,
          frameIntervalSec,
        });
        if (res.ok) {
          setPullUpsAnalysisResult(res.result);
          setPullUpsAnalysisError(null);
          emitQuickComplete("pullups", res.result, () =>
            buildLeaderboardScorePayload(analysisSlug!, "pullups", { pullUps: res.result })
          );
        } else {
          setPullUpsAnalysisResult(null);
          setPullUpsAnalysisError(res.error);
        }
        return;
      }
      if (sportAnalysisKind === "plank") {
        setPlankAnalysisResult(null);
        setPlankAnalysisError(null);
        const res = analyzePlank({
          poses,
          frameIntervalSec,
          facingSide: setup.plankFacingSide,
        });
        if (res.ok) {
          setPlankAnalysisResult(res.result);
          setPlankAnalysisError(null);
          emitQuickComplete("plank", res.result, () =>
            buildLeaderboardScorePayload(analysisSlug!, "plank", { plank: res.result })
          );
        } else {
          setPlankAnalysisResult(null);
          setPlankAnalysisError(res.error);
        }
        return;
      }
      if (sportAnalysisKind === "squat") {
        setSquatAnalysisResult(null);
        setSquatAnalysisError(null);
        const squatRes = analyzeSquat({
          poses,
          frameIntervalSec,
          side: setup.squatSide,
        });
        if (squatRes.ok) {
          setSquatAnalysisResult(squatRes.result);
          setSquatAnalysisError(null);
          emitQuickComplete("squat", squatRes.result, () =>
            buildLeaderboardScorePayload(analysisSlug!, "squat", { squat: squatRes.result })
          );
        } else {
          setSquatAnalysisResult(null);
          setSquatAnalysisError(squatRes.error);
        }
        return;
      }
      if (sportAnalysisKind === "pushups") {
        setPushUpsAnalysisResult(null);
        setPushUpsAnalysisError(null);
        const pushRes = analyzePushUps({
          poses,
          frameIntervalSec,
          side: setup.pushUpSide,
        });
        if (pushRes.ok) {
          setPushUpsAnalysisResult(pushRes.result);
          setPushUpsAnalysisError(null);
          emitQuickComplete("pushups", pushRes.result, () =>
            buildLeaderboardScorePayload(analysisSlug!, "pushups", { pushUps: pushRes.result })
          );
        } else {
          setPushUpsAnalysisResult(null);
          setPushUpsAnalysisError(pushRes.error);
        }
        return;
      }
      setPoseFlexibilityAnalysisResult(null);
      setPoseFlexibilityAnalysisError(null);
      const poseFlexRes = analyzePoseFlexibility({
        poses,
        frameIntervalSec,
        side: setup.poseFlexibilitySide,
        focusAreas: setup.poseFlexibilityFocusAreas,
      });
      if (poseFlexRes.ok) {
        setPoseFlexibilityAnalysisResult(poseFlexRes.result);
        setPoseFlexibilityAnalysisError(null);
        emitQuickComplete("poseFlexibility", poseFlexRes.result, () =>
          buildLeaderboardScorePayload(analysisSlug!, "poseFlexibility", {
            poseFlexibility: poseFlexRes.result,
          })
        );
      } else {
        setPoseFlexibilityAnalysisResult(null);
        setPoseFlexibilityAnalysisError(poseFlexRes.error);
      }
    },
    [sportAnalysisKind, isQuickAnalysis, analysisSlug]
  );

  /** Writes the held analysis to Activity. Safe to call twice; only the first saves. */
  const saveAnalysisToActivity = useCallback(async () => {
    const pending = pendingSaveRef.current;
    if (!pending || saveStateRef.current !== "idle") return;
    if (!isAuthenticated) {
      openSignIn();
      return;
    }

    const sessionTitle =
      miniAppSessionTitleDraft.trim() || activityTitleForScore(pending.score);

    setSaveState("saving");
    setSavePhase("analysis");
    setSaveError(null);
    setVideoUploadFailed(false);
    const res = await onQuickAnalysisComplete?.(pending.score, {
      ...pending.meta,
      videoBlob: videoBlobRef.current ?? pending.meta.videoBlob,
      videoFileName: videoFileNameRef.current ?? pending.meta.videoFileName,
      sessionTitle,
      onPersistProgress: (phase) => setSavePhase(phase),
    });
    if (res && (res.error || !res.activityId)) {
      setSaveState("idle");
      setSavePhase(null);
      setSaveError(SESSION_SAVE_FAILED);
      return;
    }
    setSaveState("saved");
    setSavePhase(null);
    setSavedSessionTitle(sessionTitle);
    if (res?.activityId) setSavedActivityId(res.activityId);
    if (res?.videoUploadFailed) {
      setVideoUploadFailed(true);
      setSaveError(res.warning ?? "Analysis saved, but the video did not upload. Stay on this screen to retry.");
    } else {
      setVideoUploadFailed(false);
      setSaveError(res?.warning ?? null);
    }
  }, [
    isAuthenticated,
    openSignIn,
    onQuickAnalysisComplete,
    miniAppSessionTitleDraft,
  ]);

  const retryFailedVideoUpload = useCallback(async () => {
    const activityId = savedActivityId;
    const blob = videoBlobRef.current;
    if (!activityId || !profile?.id || (!blob && !sessionVideoUrlRef.current)) return;
    if (!hasProAccess) return;

    setVideoRetrying(true);
    setSavePhase("video");
    setSaveError(null);
    const supabase = createClient();
    const { error } = await retryActivitySessionVideo(supabase, {
      userId: profile.id,
      sessionId: activityId,
      meta: {
        videoBlob: blob,
        videoUrl: sessionVideoUrlRef.current,
        videoFileName: videoFileNameRef.current,
        onPersistProgress: (phase) => setSavePhase(phase),
      },
    });
    setVideoRetrying(false);
    setSavePhase(null);
    if (error) {
      setVideoUploadFailed(true);
      setSaveError(error);
      return;
    }
    setVideoUploadFailed(false);
    setSaveError(null);
  }, [savedActivityId, profile?.id, hasProAccess]);

  const postLeaderboardFromRail = useCallback(() => {
    if (!leaderboardScore || leaderboardPosted) return;
    if (!isAuthenticated) {
      openSignIn();
      return;
    }
    if (!canPostToLeaderboard) {
      openOnboarding();
      return;
    }
    submitLeaderboardScore(leaderboardScore);
    setLeaderboardPosted(true);
    // A ranked score should always have a session behind it.
    void saveAnalysisToActivity();
  }, [
    saveAnalysisToActivity,
    leaderboardScore,
    leaderboardPosted,
    isAuthenticated,
    canPostToLeaderboard,
    openSignIn,
    openOnboarding,
    submitLeaderboardScore,
  ]);

  const persistStudioSessionIfNeeded = useCallback(
    (
      angles: NonNullable<SessionState["angles"]>,
      poses: any[],
      frameIntervalSec: number,
      videoUrl: string | null,
      sessionLabel: string | null,
      videoSize?: { videoWidth?: number | null; videoHeight?: number | null }
    ) => {
      if (isQuickAnalysis || !onStudioSessionPersist) return;
      const key = `${videoUrl ?? ""}:${poses.length}:${frameIntervalSec}`;
      if (studioPersistKeyRef.current === key) return;
      setNamePrompt({
        draft: defaultOpenMoveSessionTitle(),
        pendingKey: key,
        pending: {
          videoUrl,
          videoBlob: videoBlobRef.current,
          videoFileName: videoFileNameRef.current,
          angles,
          poses,
          frameIntervalSec,
          videoWidth: videoSize?.videoWidth ?? null,
          videoHeight: videoSize?.videoHeight ?? null,
          poseTimestamps: session.poseTimestamps ?? null,
          sessionLabel,
        },
      });
      setPanelOpen(true);
    },
    [isQuickAnalysis, onStudioSessionPersist]
  );

  const commitNamePrompt = useCallback(
    (title: string) => {
      const current = namePromptRef.current;
      if (!current || !onStudioSessionPersist) {
        setNamePrompt(null);
        return;
      }
      // Guard double-submit / Strict Mode duplicate creates.
      if (studioPersistKeyRef.current === current.pendingKey) {
        setNamePrompt(null);
        return;
      }
      studioPersistKeyRef.current = current.pendingKey;
      setNamePrompt(null);
      setSavedSessionTitle(title);
      setSaveState("saving");
      setSavePhase("analysis");
      setSaveError(null);
      setVideoUploadFailed(false);
      const result = onStudioSessionPersist({
        ...current.pending,
        videoBlob: videoBlobRef.current ?? current.pending.videoBlob,
        videoFileName: videoFileNameRef.current ?? current.pending.videoFileName,
        sessionTitle: title,
        visualConfig:
          visualConfigRef.current ??
          sportCaptureDefaults(
            sportCaptureContextFromStudio({
              isQuickAnalysis: false,
              sportAnalysisKind,
            })
          ),
        onPersistProgress: (phase) => setSavePhase(phase),
      });
      void Promise.resolve(result).then((res) => {
        if (!res) {
          setSaveState("idle");
          setSavePhase(null);
          return;
        }
        if (res.activityId) setSavedActivityId(res.activityId);
        if (res.error || !res.activityId) {
          setSaveState("idle");
          setSavePhase(null);
          setSaveError(SESSION_SAVE_FAILED);
          return;
        }
        setSaveState("saved");
        setSavePhase(null);
        if (res.videoUploadFailed) {
          setVideoUploadFailed(true);
          setSaveError(
            res.warning ??
              "Analysis saved, but the video did not upload. Stay on this screen to retry."
          );
        } else {
          setVideoUploadFailed(false);
          setSaveError(res.warning ?? null);
        }
      });
    },
    [onStudioSessionPersist, sportAnalysisKind]
  );

  const dismissNamePrompt = useCallback(() => {
    commitNamePrompt(defaultOpenMoveSessionTitle());
  }, [commitNamePrompt]);

  const confirmNamePrompt = useCallback(() => {
    const draft = namePromptRef.current?.draft.trim();
    commitNamePrompt(draft || defaultOpenMoveSessionTitle());
  }, [commitNamePrompt]);

  const attachVideoClip = useCallback(
    (
      videoUrl: string,
      label: string,
      source: SessionState["source"],
      videoBlob?: Blob | null,
      videoFileName?: string | null
    ) => {
      clearSportAnalysisResults();
      setHasAnalyzed(false);
      setLastAnalyzedSetup(null);
      studioPersistKeyRef.current = null;
      setSavedSessionTitle(null);
      setSavedActivityId(null);
      setVideoUploadFailed(false);
      setSaveError(null);
      visualConfigRef.current = null;
      videoBlobRef.current = videoBlob ?? null;
      videoFileNameRef.current = videoFileName ?? null;
      setNamePrompt(null);
      setSession({
        status: "clip_ready",
        videoUrl,
        videoSources: null,
        poses: [],
        angles: null,
        frameIntervalSec: null,
        videoWidth: null,
        videoHeight: null,
        poseTimestamps: null,
        metrics: null,
        sessionLabel: label,
        source,
        errorMessage: undefined,
      });
    },
    [clearSportAnalysisResults]
  );

  const runEmbeddedAnalyze = useCallback(async () => {
    const videoUrl = session.videoUrl;
    if (!videoUrl) return;

    if (
      hasAnalyzed &&
      session.status === "ready" &&
      session.angles &&
      session.frameIntervalSec != null
    ) {
      if (!setupChangedFromLastAnalyze) return;
      applySportAnalysisFromData(
        session.angles,
        session.poses,
        session.frameIntervalSec,
        currentSetup,
        { videoWidth: session.videoWidth, videoHeight: session.videoHeight }
      );
      setLastAnalyzedSetup(currentSetup);
      return;
    }

    if (session.status !== "clip_ready" && session.status !== "error") return;

    const detector = detectorRef.current;
    if (!detector) {
      setSession((s) => ({
        ...s,
        status: "error",
        errorMessage: "Pose model is still loading. Wait a moment and try again.",
      }));
      return;
    }

    clearSportAnalysisResults();
    setHasAnalyzed(false);
    setLastAnalyzedSetup(null);
    setSession((s) => ({
      ...s,
      status: "processing_video",
      videoUrl,
      videoSources: null,
      errorMessage: undefined,
      angles: null,
      frameIntervalSec: null,
      videoWidth: null,
      videoHeight: null,
      poseTimestamps: null,
      metrics: null,
      poses: [],
    }));
    setTfProgress(0);

    try {
      const { poses, frameIntervalSec, videoWidth, videoHeight } = await processVideoUrlForPoses(
        detector,
        videoUrl,
        (p) => setTfProgress(p)
      );
      const optimized = optimizeOpenMovePosesForClient(poses);
      const angles = computeAngleSeriesFromOpenMovePoses(optimized);
      setSession({
        status: "ready",
        videoUrl,
        videoSources: null,
        poses: optimized,
        angles,
        frameIntervalSec,
        videoWidth,
        videoHeight,
        poseTimestamps: null,
        metrics: null,
        sessionLabel: session.sessionLabel,
        source: session.source,
      });
      applySportAnalysisFromData(angles, optimized, frameIntervalSec, currentSetup, {
        videoWidth,
        videoHeight,
      });
      setHasAnalyzed(true);
      setLastAnalyzedSetup(currentSetup);
      persistStudioSessionIfNeeded(
        angles,
        optimized,
        frameIntervalSec,
        videoUrl,
        session.sessionLabel ?? null,
        { videoWidth, videoHeight }
      );
    } catch (e) {
      console.error(e);
      setSession((s) => ({
        ...s,
        status: "clip_ready",
        errorMessage: e instanceof Error ? e.message : "Could not analyze this video.",
        poses: [],
        angles: null,
        frameIntervalSec: null,
        videoWidth: null,
        videoHeight: null,
        poseTimestamps: null,
        metrics: null,
      }));
    }
  }, [
    session.videoUrl,
    session.status,
    session.angles,
    session.frameIntervalSec,
    session.videoWidth,
    session.videoHeight,
    session.poses,
    session.sessionLabel,
    session.source,
    hasAnalyzed,
    setupChangedFromLastAnalyze,
    currentSetup,
    clearSportAnalysisResults,
    applySportAnalysisFromData,
    persistStudioSessionIfNeeded,
  ]);

  const applyProcessedVideo = useCallback(
    (
      videoUrl: string,
      videoSources: Array<{ src: string; type: string }> | null,
      poses: any[],
      label: string,
      source: SessionState["source"],
      frameIntervalSec: number,
      videoSize?: { videoWidth?: number | null; videoHeight?: number | null }
    ) => {
      const optimized = optimizeOpenMovePosesForClient(poses);
      const angles = computeAngleSeriesFromOpenMovePoses(optimized);
      setCyclingAnalysisResult(null);
      setCyclingAnalysisError(null);
      setPullUpsAnalysisResult(null);
      setPullUpsAnalysisError(null);
      setPlankAnalysisResult(null);
      setPlankAnalysisError(null);
      setSquatAnalysisResult(null);
      setSquatAnalysisError(null);
      setPushUpsAnalysisResult(null);
      setPushUpsAnalysisError(null);
      setPoseFlexibilityAnalysisResult(null);
      setPoseFlexibilityAnalysisError(null);
      setSavedSessionTitle(null);
      setNamePrompt(null);
      setSession({
        status: "ready",
        videoUrl,
        videoSources,
        poses: optimized,
        angles,
        frameIntervalSec,
        videoWidth: videoSize?.videoWidth ?? null,
        videoHeight: videoSize?.videoHeight ?? null,
        poseTimestamps: null,
        metrics: null,
        sessionLabel: label,
        source,
      });
      persistStudioSessionIfNeeded(
        angles,
        optimized,
        frameIntervalSec,
        videoUrl,
        label,
        videoSize
      );
    },
    [persistStudioSessionIfNeeded]
  );

  const runTfjsOnUrl = useCallback(
    async (videoUrl: string, label: string, source: SessionState["source"]) => {
      const detector = detectorRef.current;
      if (!detector) {
        setSession((s) => ({
          ...s,
          status: "error",
          errorMessage: "Pose model is still loading. Wait a moment and try again.",
        }));
        return;
      }
      setCyclingAnalysisResult(null);
      setCyclingAnalysisError(null);
      setPullUpsAnalysisResult(null);
      setPullUpsAnalysisError(null);
      setPlankAnalysisResult(null);
      setPlankAnalysisError(null);
      setSquatAnalysisResult(null);
      setSquatAnalysisError(null);
      setPushUpsAnalysisResult(null);
      setPushUpsAnalysisError(null);
      setPoseFlexibilityAnalysisResult(null);
      setPoseFlexibilityAnalysisError(null);
      setSession((s) => ({
        ...s,
        status: "processing_video",
        videoUrl,
        videoSources: null,
        errorMessage: undefined,
        sessionLabel: label,
        source,
        angles: null,
        frameIntervalSec: null,
        videoWidth: null,
        videoHeight: null,
        poseTimestamps: null,
        metrics: null,
        poses: [],
      }));
      setTfProgress(0);
      try {
        const { poses, frameIntervalSec, videoWidth, videoHeight } = await processVideoUrlForPoses(
          detector,
          videoUrl,
          (p) => setTfProgress(p)
        );
        applyProcessedVideo(videoUrl, null, poses, label, source, frameIntervalSec, {
          videoWidth,
          videoHeight,
        });
      } catch (e) {
        console.error(e);
        setSession((s) => ({
          ...s,
          status: "error",
          errorMessage:
            e instanceof Error ? e.message : "Could not analyze this video.",
        }));
      }
    },
    [applyProcessedVideo]
  );

  const loadFeaturedSample = useCallback(async () => {
    setCyclingAnalysisResult(null);
    setCyclingAnalysisError(null);
    setPullUpsAnalysisResult(null);
    setPullUpsAnalysisError(null);
    setPlankAnalysisResult(null);
    setPlankAnalysisError(null);
    setSquatAnalysisResult(null);
    setSquatAnalysisError(null);
    setPushUpsAnalysisResult(null);
    setPushUpsAnalysisError(null);
    setPoseFlexibilityAnalysisResult(null);
    setPoseFlexibilityAnalysisError(null);
    videoBlobRef.current = null;
    videoFileNameRef.current = null;
    setSession({ ...initialSession, status: "loading_sample" });
    try {
      const keypointsRes = await fetch(FEATURED_KEYPOINTS_PATH, { cache: "default" });
      if (!keypointsRes.ok) {
        setSession({
          ...initialSession,
          status: "error",
          videoUrl: null,
          errorMessage:
            "Featured sample unavailable. Upload a video or record live to continue.",
        });
        return;
      }
      const raw = await keypointsRes.json();
      const posesArray = Array.isArray(raw) ? raw : (raw as { poses?: any[] }).poses;
      if (!posesArray?.length) {
        setSession({
          ...initialSession,
          status: "error",
          videoUrl: null,
          errorMessage:
            "Featured sample unavailable. Upload a video or record live to continue.",
        });
        return;
      }
      applyProcessedVideo(
        FEATURED_VIDEO_MP4_PATH,
        null,
        posesArray,
        "Featured sample",
        "featured",
        FEATURED_FRAME_INTERVAL_SEC
      );
    } catch (e) {
      console.error(e);
      setSession({
        ...initialSession,
        status: "error",
        videoUrl: null,
        errorMessage:
          "Featured sample unavailable. Upload a video or record live to continue.",
      });
    }
  }, [applyProcessedVideo]);

  const runSportAnalysis = useCallback(() => {
    if (!session.angles || session.frameIntervalSec == null) return;
    applySportAnalysisFromData(
      session.angles,
      session.poses,
      session.frameIntervalSec,
      currentSetup,
      { videoWidth: session.videoWidth, videoHeight: session.videoHeight }
    );
  }, [
    session.angles,
    session.frameIntervalSec,
    session.videoWidth,
    session.videoHeight,
    session.poses,
    currentSetup,
    applySportAnalysisFromData,
  ]);

  useEffect(() => {
    if (!isQuickAnalysis && !embedded) {
      loadFeaturedSample();
    }
  }, [isQuickAnalysis, embedded, loadFeaturedSample]);

  useEffect(() => {
    if (!isQuickAnalysis || embeddedQuickAnalysis) return;
    if (session.status !== "ready") return;
    if (!session.angles || session.frameIntervalSec == null) return;
    runSportAnalysis();
  }, [
    isQuickAnalysis,
    embeddedQuickAnalysis,
    session.status,
    session.angles,
    session.frameIntervalSec,
    session.poses,
    cyclingLeg,
    plankFacingSide,
    squatSide,
    pushUpSide,
    poseFlexibilitySide,
    poseFlexibilityFocusAreas,
    sportAnalysisKind,
    runSportAnalysis,
  ]);

  const handleVideoFile = useCallback(
    async (file: File) => {
      const looksLikeVideo =
        file.type.startsWith("video/") ||
        /\.(mp4|mov|webm|m4v|avi|mkv)$/i.test(file.name);
      if (!looksLikeVideo) {
        setUploadRejectHint("Please choose a video file.");
        return;
      }
      setUploadRejectHint(null);
      const url = URL.createObjectURL(file);
      if (embeddedQuickAnalysis) {
        attachVideoClip(url, file.name || "Uploaded video", "upload", file, file.name);
        return;
      }
      videoBlobRef.current = file;
      videoFileNameRef.current = file.name;
      await runTfjsOnUrl(url, file.name || "Uploaded video", "upload");
    },
    [embeddedQuickAnalysis, attachVideoClip, runTfjsOnUrl]
  );

  const onFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await handleVideoFile(file);
    e.target.value = "";
  };

  const onRecordingComplete = async (result: {
    url: string;
    blob: Blob;
    durationSec: number;
  }) => {
    setShowLiveModal(false);
    const liveName = result.blob.type.includes("mp4")
      ? "live-recording.mp4"
      : result.blob.type.includes("webm")
        ? "live-recording.webm"
        : "live-recording.mp4";
    if (embeddedQuickAnalysis) {
      attachVideoClip(result.url, "Live recording", "live", result.blob, liveName);
      return;
    }
    videoBlobRef.current = result.blob;
    videoFileNameRef.current = liveName;
    await runTfjsOnUrl(result.url, "Live recording", "live");
  };

  const sportSetupFields = (
    <OpenMoveSportSetupFields
      embedded={embedded}
      hideTip={embeddedQuickAnalysis}
      sportAnalysisKind={sportAnalysisKind}
      cyclingLeg={cyclingLeg}
      cyclingKneeMenuOpen={cyclingKneeMenuOpen}
      onCyclingKneeMenuOpenChange={setCyclingKneeMenuOpen}
      onCyclingLegChange={setCyclingLeg}
      plankFacingSide={plankFacingSide}
      plankSideMenuOpen={plankSideMenuOpen}
      onPlankSideMenuOpenChange={setPlankSideMenuOpen}
      onPlankFacingSideChange={setPlankFacingSide}
      squatSide={squatSide}
      squatSideMenuOpen={squatSideMenuOpen}
      onSquatSideMenuOpenChange={setSquatSideMenuOpen}
      onSquatSideChange={setSquatSide}
      pushUpSide={pushUpSide}
      pushUpSideMenuOpen={pushUpSideMenuOpen}
      onPushUpSideMenuOpenChange={setPushUpSideMenuOpen}
      onPushUpSideChange={setPushUpSide}
      poseFlexibilitySide={poseFlexibilitySide}
      poseFlexibilitySideMenuOpen={poseFlexibilitySideMenuOpen}
      onPoseFlexibilitySideMenuOpenChange={setPoseFlexibilitySideMenuOpen}
      onPoseFlexibilitySideChange={setPoseFlexibilitySide}
      poseFlexibilityFocusAreas={poseFlexibilityFocusAreas}
      onTogglePoseFlexibilityFocusArea={togglePoseFlexibilityFocusArea}
    />
  );

  const uploadRecordDisabled =
    session.status === "processing_video" || (!embeddedQuickAnalysis && !detectorReady);

  const uploadDropStyle = uploadDragActive
    ? {
        border: "1px dashed color-mix(in srgb, var(--accent, #3b82f6) 70%, transparent)",
        backgroundColor: "color-mix(in srgb, var(--accent, #3b82f6) 12%, transparent)",
      }
    : {
        border: "1px dashed color-mix(in srgb, var(--border-secondary) 90%, transparent)",
        backgroundColor: "color-mix(in srgb, var(--foreground) 6%, transparent)",
      };

  const uploadRecordButtons = (
    <div className="flex w-full max-w-sm flex-col items-stretch gap-1.5">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={uploadRecordDisabled}
          onDragEnter={(e) => {
            e.preventDefault();
            e.stopPropagation();
            if (!uploadRecordDisabled) setUploadDragActive(true);
          }}
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDragLeave={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setUploadDragActive(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setUploadDragActive(false);
            if (uploadRecordDisabled) return;
            const file = e.dataTransfer.files?.[0];
            if (file) void handleVideoFile(file);
          }}
          style={uploadDropStyle}
          className="inline-flex min-h-[2.75rem] flex-1 items-center justify-center gap-2 rounded-lg px-4 py-6 text-xs font-light text-[color:var(--foreground)] transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)] disabled:opacity-50"
        >
          <Upload size={12} />
          {uploadDragActive ? "Drop video" : "Upload Video"}
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={onFileChange}
        />
        {canRecordLive ? (
          <>
            <span
              className="shrink-0 text-[11px] uppercase tracking-wider text-[color:var(--muted)]"
              aria-hidden
            >
               or
            </span>
            <button
              type="button"
              onClick={() => setShowLiveModal(true)}
              disabled={uploadRecordDisabled}
              style={borderAllTheme}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)] px-4 py-6 text-xs font-light text-[color:var(--foreground)] transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_15%,transparent)] disabled:opacity-50"
            >
              <Video size={12} /> Record Live
            </button>
          </>
        ) : null}
      </div>
      {uploadRejectHint ? (
        <p className="text-[10px] leading-snug text-red-500/90">{uploadRejectHint}</p>
      ) : null}
    </div>
  );

  const desktopCollapsedRail = (
    <div className="flex h-full flex-col items-center gap-3 py-3">
      {!embedded ? (
        <Link
          href="/"
          className={archiveCollapsedRailControlClass}
          aria-label="Mova Archive home"
          title="Mova Archive"
        >
          <Image
            src="/images/brand/logo/Logo_Contained.svg"
            alt=""
            width={24}
            height={24}
            className="h-8 w-8"
            style={{ filter: "var(--logo-color)" }}
          />
        </Link>
      ) : null}
      <button
        type="button"
        onClick={() => setPanelOpen(true)}
        style={borderAllTheme}
        className={`${archiveCollapsedRailControlClass} text-[color:var(--muted-foreground)] transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)] hover:text-[color:var(--foreground)]`}
        aria-label="Expand panel"
        title="Expand panel"
      >
        <PanelLeftOpen size={18} />
      </button>
      {embedded && onClose ? (
        <ProgramModalCloseButton onClose={onClose} />
      ) : (
        <AppMegaMenu activeApp="studio" iconOnly embeddedInModal={embedded} />
      )}
    </div>
  );

  const panelContent = (
    <div className="flex h-full min-h-0 flex-col">
      {/* Sticky header: title, upload/record, play/pause when ready */}
      <div
        style={borderBottomTheme}
        className="sticky top-0 z-10 flex-shrink-0 p-8 pb-4"
      >
        <div className="relative space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <h1 className="font-light uppercase tracking-wider text-[color:var(--muted-foreground)]" style={{ fontSize: "18px" }}>
                {isHydrated
                  ? initialHydration?.headerTitle || "Motion Studio"
                  : savedSessionTitle
                    ? savedSessionTitle
                    : isQuickAnalysis
                      ? analysisTitle ?? getSportAnalysisLabel(sportAnalysisKind)
                      : "Motion Studio"}
              </h1>
              <p className="mt-0 text-xs font-normal leading-relaxed text-[color:var(--muted)]">
                {isHydrated ? (
                  <>Add overlays and export this session.</>
                ) : saveState === "saving" ? (
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2
                      size={12}
                      className="shrink-0 animate-spin text-[color:var(--muted-foreground)]"
                      aria-hidden
                    />
                    {saveProgressLabel(savePhase)}
                  </span>
                ) : savedSessionTitle ? (
                  saveError ? (
                    <>Add overlays and export when ready.</>
                  ) : (
                    <span className="inline-flex items-center gap-1.5">
                      <Check
                        size={12}
                        className="shrink-0 text-[color:#10b981]"
                        aria-hidden
                      />
                      Saved to Activity. Add overlays and export when ready.
                    </span>
                  )
                ) : embeddedQuickAnalysis ? (
                  <>Upload or record a clip, then analyze.</>
                ) : isQuickAnalysis ? (
                  <>
                    {setupHint ? `${setupHint}. ` : null}
                    Upload or record a clip — analysis runs automatically when ready.
                  </>
                ) : (
                  <>
                    Visualize body movement with effects and joint charts. For best results, please{" "}
                    <button
                      type="button"
                      onClick={() => setGuideOpen(true)}
                      className="text-[12px] font-normal text-[color:var(--muted-foreground)] underline decoration-border-theme underline-offset-2 transition-all hover:text-[color:var(--foreground)] hover:decoration-[color:var(--muted-foreground)]"
                    >
                      read our usage guide.
                    </button>
                  </>
                )}
              </p>
            </div>
            <div className="relative z-30 flex items-center gap-2">
              {embedded && onClose ? (
                <ProgramModalCloseButton onClose={onClose} />
              ) : (
                <AppMegaMenu activeApp="studio" embeddedInModal={embedded} />
              )}
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                style={borderAllTheme}
                className="inline-flex shrink-0 rounded-lg p-2 text-[color:var(--muted-foreground)] backdrop-blur-md transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]"
                aria-label="Collapse panel"
                title="Collapse panel"
              >
                <PanelLeftClose size={18} />
              </button>
            </div>
          </div>

          {saveError ? (
            <div
              role="status"
              aria-live="polite"
              className="flex flex-col gap-2 rounded-lg px-3 py-2"
              style={{
                border: "1px solid color-mix(in srgb, #ef4444 45%, transparent)",
                backgroundColor: "color-mix(in srgb, #ef4444 10%, transparent)",
              }}
            >
              <div className="flex items-start gap-2">
                <AlertTriangle size={14} className="mt-0.5 shrink-0 text-[#ef4444]" aria-hidden />
                <p className="flex-1 text-[11px] leading-snug text-[color:var(--foreground)]">
                  {saveError}
                </p>
                <button
                  type="button"
                  onClick={() => setSaveError(null)}
                  className="shrink-0 rounded p-0.5 text-[color:var(--muted-foreground)] transition-colors hover:text-[color:var(--foreground)]"
                  aria-label="Dismiss save warning"
                >
                  <X size={13} />
                </button>
              </div>
            </div>
          ) : null}

          {namePrompt ? (
            <div style={borderTopTheme} className="space-y-2 pt-2">
              <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                Name this session
              </p>
              <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                Saves your analysis and video clip to Activity under this name.
              </p>
              <input
                type="text"
                value={namePrompt.draft}
                onChange={(event) =>
                  setNamePrompt((current) =>
                    current ? { ...current, draft: event.target.value } : current
                  )
                }
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    confirmNamePrompt();
                  }
                }}
                autoFocus
                className="w-full rounded-lg px-3 py-2 text-sm text-[color:var(--foreground)] outline-none"
                style={{
                  border: "1px solid var(--border-secondary)",
                  backgroundColor: "var(--background)",
                }}
                aria-label="Session name"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={dismissNamePrompt}
                  style={borderAllTheme}
                  className="rounded-lg px-3 py-2 text-xs font-medium text-[color:var(--foreground)] transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_8%,transparent)]"
                >
                  Skip
                </button>
                <button
                  type="button"
                  onClick={confirmNamePrompt}
                  className="rounded-lg px-3 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90"
                  style={{ background: "var(--accent,#3b82f6)" }}
                >
                  Save analysis + video
                </button>
              </div>
            </div>
          ) : null}

          {embeddedQuickAnalysis ? (
            <div style={borderTopTheme} className="space-y-2 pt-2">
              <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                {canRecordLive ? "Upload or record video" : "Upload video"}
              </p>
              <OpenMoveSportSetupTip sportAnalysisKind={sportAnalysisKind} />
              {uploadRecordButtons}
              {session.sessionLabel ? (
                <p className="line-clamp-2 text-[11px] text-[color:var(--muted)]">
                  <span className="text-[color:var(--muted-foreground)]">Current video source:</span>{" "}
                  {session.sessionLabel}
                </p>
              ) : null}
            </div>
          ) : (
            <>
              {isQuickAnalysis ? (
                <div style={borderTopTheme} className="space-y-2 pt-2">
                  <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                    Setup
                  </p>
                  {sportSetupFields}
                  {sideCoverageNotice ? (
                    <p className="text-[10px] leading-snug text-amber-500">{sideCoverageNotice}</p>
                  ) : null}
                </div>
              ) : null}

              {!isHydrated ? (
                <div style={borderTopTheme} className="space-y-2 pt-2">
                  <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                    {canRecordLive ? "Upload or record video" : "Upload video"}
                  </p>
                  {uploadRecordButtons}
                  {session.sessionLabel ? (
                    <p className="line-clamp-2 text-[11px] text-[color:var(--muted)]">
                      <span className="text-[color:var(--muted-foreground)]">Current video source:</span>{" "}
                      {session.sessionLabel}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>

      {/*
        Layout contract: fill space below header with a flex column so ChromeRail gets a height budget.
        Embedded mini apps: Setup / Save / Leaderboard scroll with overlays so export stays reachable.
        Do not wrap StudioPanelChrome in overflow-y-auto — ChromeRail owns scroll + pinned export footer.
      */}
      <div className="flex min-h-0 flex-1 flex-col">
        {session.status === "processing_video" ? (
          <div style={borderBottomTheme} className="flex-shrink-0 px-8 py-2">
            <div className="h-1.5 overflow-hidden rounded-full bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]">
              <div
                className="h-full bg-[var(--accent,#3b82f6)] transition-all"
                style={{ width: `${tfProgress}%` }}
              />
            </div>
            <p className="mt-1 text-[10px] text-[color:var(--muted)]">
              Analyzing motion… {tfProgress}%
            </p>
          </div>
        ) : null}

        {embeddedQuickAnalysis && sessionHasVideo ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="open-move-studio-panel-scroll min-h-0 flex-1 overflow-y-auto p-8 pt-2">
              {sportHasSetupControls(sportAnalysisKind) ? (
                <div className="space-y-2 pb-4">
                  <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                    Setup
                  </p>
                  {sportSetupFields}
                  {session.status === "clip_ready" && !hasAnalyzed ? (
                    <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                      Choose your setup, then analyze.
                    </p>
                  ) : null}
                  {sideCoverageNotice ? (
                    <p className="text-[10px] leading-snug text-amber-500">{sideCoverageNotice}</p>
                  ) : null}
                  {hasAnalyzed && setupChangedFromLastAnalyze ? (
                    <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                      Setup changed — analyze again to update these results.
                    </p>
                  ) : null}
                </div>
              ) : null}
              {showAnalyzeButton ? (
                <div
                  style={sportHasSetupControls(sportAnalysisKind) ? borderTopTheme : undefined}
                  className="space-y-2 pb-4 pt-2"
                >
                  {session.errorMessage && session.status === "clip_ready" ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{session.errorMessage}</p>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void runEmbeddedAnalyze()}
                    disabled={
                      session.status === "processing_video" ||
                      !detectorReady ||
                      poseFlexibilityFocusAreas.length < 1
                    }
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent,#3b82f6)] px-3 py-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
                  >
                    {hasAnalyzed ? "Re-analyze" : "Analyze"}
                  </button>
                </div>
              ) : null}
              {!isAuthenticated && hasAnalyzed && (pendingSave || leaderboardScore) ? (
                <div className="space-y-2 pb-4 pt-2">
                  <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                    Save your result
                  </p>
                  {leaderboardScore ? (
                    <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                      {leaderboardScore.sportTitle}:{" "}
                      <span className="font-medium text-[color:var(--foreground)]">
                        {leaderboardScore.formattedScore}
                      </span>{" "}
                      ({leaderboardScore.metricLabel})
                    </p>
                  ) : null}
                  <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                    Saves your analysis to Activity and lets you post to the leaderboard. Free
                    includes mini apps; Pro keeps the video recording.
                  </p>
                  <button
                    type="button"
                    onClick={openSignIn}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium transition-opacity hover:opacity-90"
                    style={{
                      background: "var(--primary-button-bg)",
                      color: "var(--primary-button-text)",
                      border: "2px solid var(--primary-button-border)",
                    }}
                  >
                    Sign in to save
                  </button>
                </div>
              ) : (
                <>
                  {pendingSave && hasAnalyzed ? (
                    <div className="space-y-2 pb-4 pt-2">
                      <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                        Save to activity
                      </p>
                      <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                        {saveState === "saving"
                          ? saveProgressLabel(savePhase)
                          : saveState === "saved"
                            ? videoUploadFailed
                              ? "Analysis is in Activity, but the video still needs to upload."
                              : "Saved to Activity. Reopen it anytime from your account."
                            : hasProAccess
                              ? "Name this session, then save your analysis and video clip to Activity."
                              : "Name this session, then save your analysis to Activity. Upgrade to Pro to keep the recording too."}
                      </p>
                      {saveState === "idle" ? (
                        <input
                          type="text"
                          value={miniAppSessionTitleDraft}
                          onChange={(event) => setMiniAppSessionTitleDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              void saveAnalysisToActivity();
                            }
                          }}
                          className="w-full rounded-lg px-3 py-2 text-sm text-[color:var(--foreground)] outline-none"
                          style={{
                            border: "1px solid var(--border-secondary)",
                            backgroundColor: "var(--background)",
                          }}
                          aria-label="Session name"
                          placeholder="Session name"
                        />
                      ) : null}
                      <button
                        type="button"
                        onClick={() => void saveAnalysisToActivity()}
                        disabled={saveState !== "idle"}
                        aria-busy={saveState === "saving"}
                        style={borderAllTheme}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)] px-3 py-2.5 text-xs font-medium text-[color:var(--foreground)] transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_15%,transparent)] disabled:cursor-default disabled:opacity-60"
                      >
                        {saveState === "saving" ? (
                          <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden />
                        ) : null}
                        {saveState === "saved" ? (
                          <Check size={14} className="shrink-0 text-[color:#10b981]" aria-hidden />
                        ) : null}
                        {saveState === "saved"
                          ? "Saved to Activity"
                          : saveState === "saving"
                            ? saveProgressLabel(savePhase)
                            : hasProAccess
                              ? "Save analysis + video"
                              : "Save analysis"}
                      </button>
                      {saveState === "saved" && videoUploadFailed && hasProAccess ? (
                        <button
                          type="button"
                          disabled={videoRetrying}
                          onClick={() => void retryFailedVideoUpload()}
                          aria-busy={videoRetrying}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                          style={{ background: "var(--accent,#3b82f6)" }}
                        >
                          {videoRetrying ? (
                            <Loader2 size={14} className="shrink-0 animate-spin" aria-hidden />
                          ) : null}
                          {videoRetrying
                            ? saveProgressLabel(savePhase ?? "video")
                            : "Retry video upload"}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {leaderboardScore && hasAnalyzed && canOfferLeaderboardPost ? (
                    <div style={borderTopTheme} className="space-y-2 pb-4 pt-2">
                      <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                        Post to leaderboard
                      </p>
                      <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                        {leaderboardScore.sportTitle}:{" "}
                        <span className="font-medium text-[color:var(--foreground)]">
                          {leaderboardScore.formattedScore}
                        </span>{" "}
                        ({leaderboardScore.metricLabel})
                      </p>
                      <button
                        type="button"
                        onClick={postLeaderboardFromRail}
                        disabled={leaderboardPosted}
                        className="inline-flex w-full items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-xs font-medium transition-opacity hover:opacity-90 disabled:cursor-default disabled:opacity-60"
                        style={
                          leaderboardPosted
                            ? {
                                border: "1px solid var(--border-secondary)",
                                color: "var(--muted-foreground)",
                                backgroundColor: "transparent",
                              }
                            : {
                                background: "var(--primary-button-bg)",
                                color: "var(--primary-button-text)",
                                border: "2px solid var(--primary-button-border)",
                              }
                        }
                      >
                        {leaderboardPosted
                          ? "Posted to leaderboard"
                          : !canPostToLeaderboard
                            ? "Complete profile"
                            : "Post to leaderboard"}
                      </button>
                    </div>
                  ) : null}
                </>
              )}

              {session.status === "ready" && hasAnalyzed ? (
                <>
                  <div
                    className="mb-0 flex items-start justify-between gap-2 pt-2"
                  >
                    <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                      Movement Visualization
                    </p>
                    <VisualOverlayConfigActions
                      activityId={savedActivityId}
                      visualConfigRef={visualConfigRef}
                    />
                  </div>
                  <StudioPanelChrome scrollContainer="passthrough" />
                </>
              ) : null}
            </div>
            {session.status === "ready" && hasAnalyzed ? <StudioRailExportFooter /> : null}
          </div>
        ) : session.status === "ready" && (!embeddedQuickAnalysis || hasAnalyzed) ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="open-move-studio-panel-scroll min-h-0 flex-1 overflow-y-auto p-8 pt-2">
              {isQuickAnalysis && !embeddedQuickAnalysis ? (
                <div className="mb-0 space-y-2 text-[color:var(--foreground)]">
                  <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                    Analysis
                  </p>
                  <p className="text-sm font-medium text-[color:var(--foreground)]">
                    {getSportAnalysisLabel(sportAnalysisKind)}
                  </p>
                  <p className="text-[10px] leading-snug text-[color:var(--muted)]">
                    Analysis runs automatically when your clip is ready.
                  </p>
                  {sportAnalysisKind === "cycling" && cyclingAnalysisError ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{cyclingAnalysisError}</p>
                  ) : sportAnalysisKind === "cycling" && cyclingAnalysisResult ? (
                    <p className="text-[10px] text-[color:var(--muted)]">
                      View results in the &quot;Sport analysis&quot; tab.
                    </p>
                  ) : null}
                  {sportAnalysisKind === "pullups" && pullUpsAnalysisError ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{pullUpsAnalysisError}</p>
                  ) : sportAnalysisKind === "pullups" && pullUpsAnalysisResult ? (
                    <p className="text-[10px] text-[color:var(--muted)]">
                      View results in the &quot;Sport analysis&quot; tab.
                    </p>
                  ) : null}
                  {sportAnalysisKind === "plank" && plankAnalysisError ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{plankAnalysisError}</p>
                  ) : sportAnalysisKind === "plank" && plankAnalysisResult ? (
                    <p className="text-[10px] text-[color:var(--muted)]">
                      View results in the &quot;Sport analysis&quot; tab.
                    </p>
                  ) : null}
                  {sportAnalysisKind === "squat" && squatAnalysisError ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{squatAnalysisError}</p>
                  ) : sportAnalysisKind === "squat" && squatAnalysisResult ? (
                    <p className="text-[10px] text-[color:var(--muted)]">
                      View results in the &quot;Sport analysis&quot; tab.
                    </p>
                  ) : null}
                  {sportAnalysisKind === "pushups" && pushUpsAnalysisError ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{pushUpsAnalysisError}</p>
                  ) : sportAnalysisKind === "pushups" && pushUpsAnalysisResult ? (
                    <p className="text-[10px] text-[color:var(--muted)]">
                      View results in the &quot;Sport analysis&quot; tab.
                    </p>
                  ) : null}
                  {sportAnalysisKind === "poseFlexibility" && poseFlexibilityAnalysisError ? (
                    <p className="text-[10px] leading-snug text-red-500/90">{poseFlexibilityAnalysisError}</p>
                  ) : sportAnalysisKind === "poseFlexibility" && poseFlexibilityAnalysisResult ? (
                    <p className="text-[10px] text-[color:var(--muted)]">
                      View results in the &quot;Sport analysis&quot; tab.
                    </p>
                  ) : null}
                </div>
              ) : null}
              <div
                className={`mb-0 flex items-start justify-between gap-2 ${isQuickAnalysis && !embeddedQuickAnalysis ? "mt-6" : ""}`}
              >
                <p className="text-[11px] font-normal uppercase tracking-wider text-[color:var(--muted-foreground)]">
                  Movement Visualization
                </p>
                <VisualOverlayConfigActions
                  activityId={savedActivityId}
                  visualConfigRef={visualConfigRef}
                />
              </div>
              <StudioPanelChrome scrollContainer="passthrough" />
            </div>
            <StudioRailExportFooter />
          </div>
        ) : null}
      </div>
    </div>
  );

  const showHydratedSportTab = Boolean(
    isHydrated && initialHydration?.sportAnalysis && hydrateSportKind
  );

  const sportAnalysisPanelProps =
    isQuickAnalysis || showHydratedSportTab
      ? {
          enableSportAnalysisTab: true as const,
          sportAnalysisKind,
          cyclingAnalysisResult,
          cyclingAnalysisError,
          pullUpsAnalysisResult,
          pullUpsAnalysisError,
          plankAnalysisResult,
          plankAnalysisError,
          squatAnalysisResult,
          squatAnalysisError,
          pushUpsAnalysisResult,
          pushUpsAnalysisError,
          poseFlexibilityAnalysisResult,
          poseFlexibilityAnalysisError,
        }
      : { enableSportAnalysisTab: false as const };

  const currentSportAnalysis = useMemo(() => {
    if (initialHydration?.sportAnalysis) return initialHydration.sportAnalysis;
    if (sportAnalysisKind === "pullups") return pullUpsAnalysisResult;
    if (sportAnalysisKind === "pushups") return pushUpsAnalysisResult;
    if (sportAnalysisKind === "squat") return squatAnalysisResult;
    if (sportAnalysisKind === "plank") return plankAnalysisResult;
    if (sportAnalysisKind === "cycling") return cyclingAnalysisResult;
    if (sportAnalysisKind === "poseFlexibility") return poseFlexibilityAnalysisResult;
    return null;
  }, [
    initialHydration?.sportAnalysis,
    sportAnalysisKind,
    pullUpsAnalysisResult,
    pushUpsAnalysisResult,
    squatAnalysisResult,
    plankAnalysisResult,
    cyclingAnalysisResult,
    poseFlexibilityAnalysisResult,
  ]);

  const readyEngineStage =
    session.status === "ready" && (session.poses?.length ?? 0) > 0 && showVideoEngine;
  const showClipStage =
    Boolean(session.videoUrl) &&
    (session.status === "clip_ready" ||
      session.status === "processing_video" ||
      session.status === "loading_sample");
  const showStageArea = readyEngineStage || showClipStage;

  return (
    <EmbeddedModalPopoverProvider embeddedInModal={embedded}>
    <ConditionalEngineBridge
      session={session}
      sportAnalysisKind={sportAnalysisKind}
      sportMetricsSnapshot={overlaySportMetricsSnapshot}
      showVideoEngine={showVideoEngine}
      initialVisualConfig={initialHydration?.visualConfig ?? null}
      restrictMiniAppOverlays={restrictMiniAppOverlays}
      partnerEffectsEnabled={partnerEffectsEnabled}
      watermarkExports={watermarkExports}
      sportAnalysis={currentSportAnalysis}
      sessionKind={isQuickAnalysis ? "mini-app" : "studio"}
    >
    <div
      ref={setStudioRootRef}
      className={`relative flex w-full overflow-hidden bg-[var(--background)] text-[var(--foreground)] ${
        embedded ? "h-full min-h-0 flex-col" : "h-[100dvh]"
      }`}
    >
      <div className={`flex min-h-0 min-w-0 flex-1 overflow-hidden ${embedded ? "w-full" : "w-full"}`}>
      <PausePlaybackWhenMobileAnalyticsOpen active={!isDesktop && analyticsOpen} />
      {isDesktop && railVisible ? (
        <aside
          style={{
            width: panelOpen ? "30vw" : ARCHIVE_RAIL_WIDTH_COLLAPSED,
            transition: openMoveRailWidthTransition,
            ...borderRightTheme,
          }}
          className="z-20 flex h-full min-h-0 min-w-0 max-w-[min(28vw)] flex-shrink-0 flex-col overflow-hidden bg-[var(--header-bg)] backdrop-blur-xl"
        >
          {panelOpen ? panelContent : desktopCollapsedRail}
        </aside>
      ) : null}

      {/* &lt;lg: overlay rail — portaled into studio root (inside Dialog when embedded) */}
      {portalTarget && !isDesktop && railVisible && panelOpen
        ? createPortal(
            <>
              <button
                type="button"
                className="absolute inset-y-0 right-0 bg-black/50"
                style={{
                  left: "min(79vw, 30rem)",
                  zIndex: portalLayers.mobileRailBackdrop,
                  pointerEvents: mobileRailBackdropReady ? "auto" : "none",
                }}
                aria-label="Close controls panel"
                onPointerDown={() => {
                  suppressBackdropCloseRef.current = isRailPopoverContentOpen();
                }}
                onClick={() => {
                  if (suppressBackdropCloseRef.current) {
                    suppressBackdropCloseRef.current = false;
                    return;
                  }
                  setPanelOpen(false);
                }}
              />
              <div
                className="absolute left-0 top-0 flex h-full max-h-full flex-col overflow-hidden bg-[var(--header-bg)] backdrop-blur-xl"
                style={{
                  ...borderRightTheme,
                  width: "min(79vw, 30rem)",
                  zIndex: portalLayers.mobileRail,
                }}
              >
                {panelContent}
              </div>
            </>,
            portalTarget
          )
        : null}

      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div className={`flex min-h-0 min-w-0 flex-1 ${isDesktop ? "flex-row" : "flex-col"}`}>
          {/* Video area */}
          <div className="relative flex min-h-0 min-w-0 flex-1 items-center justify-center bg-[var(--background)]">
          {embedded && onClose && (isDesktop ? !railVisible : !panelOpen) ? (
            <div
              className="absolute z-[100]"
              style={{
                top: "max(1rem, env(safe-area-inset-top))",
                right: "max(1rem, env(safe-area-inset-right))",
              }}
            >
              <ProgramModalCloseButton onClose={onClose} />
            </div>
          ) : null}
          {!isDesktop ? (
            <div
              className="absolute z-[100] flex flex-col gap-2"
              style={{
                top: "max(1rem, env(safe-area-inset-top))",
                left: "max(1rem, env(safe-area-inset-left))",
              }}
            >
              {railVisible && !panelOpen ? (
                <button
                  type="button"
                  onClick={() => setPanelOpen(true)}
                  className="inline-flex rounded-lg bg-[color:color-mix(in_srgb,var(--card-bg)_88%,transparent)] p-2 text-[color:var(--muted-foreground)] shadow-lg backdrop-blur-md transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)] hover:text-[color:var(--foreground)]"
                  style={borderAllTheme}
                  aria-label="Open controls panel"
                  title="Open controls panel"
                >
                  <PanelLeftOpen size={18} />
                </button>
              ) : null}
              {session.status === "ready" && session.angles && (!embeddedQuickAnalysis || hasAnalyzed) && !analyticsOpen ? (
                <button
                  type="button"
                  onClick={() => setAnalyticsOpen(true)}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[color:color-mix(in_srgb,var(--card-bg)_88%,transparent)] text-[color:var(--foreground)] shadow-lg backdrop-blur-md transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]"
                  style={borderAllTheme}
                  aria-label="Open motion analysis"
                  title="Motion analysis"
                >
                  <BarChart3 size={16} stroke="currentColor" />
                </button>
              ) : null}
            </div>
          ) : null}
          {isQuickAnalysis && session.status === "idle" && !embeddedQuickAnalysis ? (
            <div className="flex max-w-md flex-col items-center gap-4 px-6 text-center">
              <p className="text-base text-[color:var(--foreground)]">Upload or record to get started</p>
              {uploadRecordButtons}
              {setupHint ? (
                <p className="text-xs text-[color:var(--muted)]">{setupHint}</p>
              ) : null}
            </div>
          ) : null}
          {embeddedQuickAnalysis && session.status === "idle" ? (
            <div className="flex max-w-md flex-col items-center gap-5 px-6 text-center">
              <p className="text-base font-light text-[color:var(--foreground)]">
                Upload or record a video to get started
              </p>
              {setupHint ? (
                <p className="text-xs text-[color:var(--muted)]">{setupHint}</p>
              ) : null}
              {uploadRecordButtons}
            </div>
          ) : null}
          {skipFeaturedSample && session.status === "idle" ? (
            <div className="flex max-w-md flex-col items-center gap-6 px-6 text-center">
              <p className="text-base mb-0 font-light text-[color:var(--foreground)]">
                Upload or record a video to get started
              </p>
              <div className="w-full mb-0 text-sm leading-relaxed text-[color:var(--muted-foreground)]">
                <p className="mb-2 text-xs font-medium text-[color:var(--foreground)]">For best results, remember:</p>
                <ul className="space-y-1 mb-0 text-left">
                  <li> •  Full body inside the camera frame</li>
                  <li> •  Film only one person at a time</li>
                  <li> •  Avoid people in the background</li>
                  <li> •  Maintain good lighting and contrast</li>
                </ul>
              </div>
              {uploadRecordButtons}
            </div>
          ) : null}
          {session.status === "loading_sample" && !session.videoUrl && !skipFeaturedSample ? (
            <div className="flex flex-col items-center gap-3 text-[color:var(--muted-foreground)]">
              <Loader2 className="h-9 w-9 animate-spin text-[var(--accent,#3b82f6)]" />
              <p className="text-md">Loading featured sample…</p>
            </div>
          ) : null}

          {session.status === "error" && (
            <div className="max-w-md px-4 text-center">
              <p className="text-[color:var(--foreground)] opacity-90 text-sm mb-4">{session.errorMessage}</p>
              <div className="flex flex-wrap gap-2 justify-center">
                {isQuickAnalysis || embedded ? (
                  uploadRecordButtons
                ) : (
                  <button
                    type="button"
                    onClick={() => loadFeaturedSample()}
                    className="px-4 py-2 rounded-lg text-sm bg-[var(--accent,#3b82f6)] text-white"
                  >
                    Retry
                  </button>
                )}
                {!embedded ? (
                  <Link
                    href="/"
                    style={borderAllTheme}
                    className="px-4 py-2 rounded-lg text-sm text-[color:var(--foreground)] opacity-90"
                  >
                    Home
                  </Link>
                ) : null}
              </div>
            </div>
          )}

          {showStageArea && (
              <div className="absolute inset-0 flex items-center justify-center md:p-4">
                {readyEngineStage ? (
                  <div
                    className={
                      isDesktop
                        ? "flex h-full min-h-[min(50vh,520px)] max-h-full w-full max-w-full self-stretch items-stretch justify-center md:max-h-[calc(100dvh-24px)]"
                        : "flex h-full min-h-[min(50vh,520px)] max-h-full w-full max-w-full self-stretch items-stretch justify-center"
                    }
                  >
                    <div className="flex h-full w-full min-w-0 flex-row items-stretch">
                      <div
                        className="min-h-0"
                        style={{
                          flexGrow: 0,
                          flexShrink: 0,
                          flexBasis: 0,
                          minWidth: 0,
                          maxWidth: 0,
                          overflow: "hidden",
                          pointerEvents: "none",
                        }}
                        aria-hidden
                      />
                      <div
                        className="flex h-full min-h-0 flex-row items-stretch gap-3 justify-center"
                        style={
                          analyticsDrawerContentMounted ||
                          expandStageToRemainingWidth
                            ? {
                                flexGrow: 1,
                                flexShrink: 1,
                                flexBasis: 0,
                                minWidth: 0,
                              }
                            : {
                                flexGrow: 0,
                                flexShrink: 1,
                                flexBasis: "auto",
                                minWidth: 0,
                                maxWidth: "100%",
                              }
                        }
                      >
                        <div
                          className={
                            isDesktop
                              ? isLandscapeVideo
                                ? "flex min-h-0 min-w-0 flex-1 items-center justify-center self-stretch [contain:layout]"
                                : "flex h-full min-w-[min(12rem,42vw)] flex-none items-center justify-center self-stretch"
                              : "flex w-full min-h-0 min-w-0 max-w-full flex-1 items-center justify-center self-stretch [contain:layout]"
                          }
                        >
                          <AssetVideoPlayerStage
                            videoUrl={session.videoUrl ?? ""}
                            metricsOnlyReplay={!session.videoUrl}
                            videoSources={session.videoSources ?? undefined}
                            intrinsicAspect={videoIntrinsicAspect}
                            heightDriven={!isLandscapeVideo}
                            className={
                              isLandscapeVideo
                                ? isDesktop
                                  ? "relative mx-auto h-auto w-full max-h-[min(94dvh,calc(100dvh-24px))] max-w-full min-h-0 overflow-hidden rounded-lg bg-[#111214] shadow-lg"
                                  : "relative mx-auto h-auto w-full max-h-[100dvh] max-w-full min-h-0 overflow-hidden"
                                : expandStageToRemainingWidth
                                  ? "relative max-h-full overflow-hidden rounded-lg bg-[#111214] shadow-lg md:max-h-[min(94dvh,calc(100dvh-24px))]"
                                  : "relative max-h-full overflow-hidden bg-[#111214] shadow-lg md:max-h-[min(100dvh,calc(100dvh-0px))]"
                            }
                          >
                            {!session.videoUrl ? (
                              <div className="pointer-events-none absolute inset-x-0 top-3 z-40 px-3 text-center">
                                <p className="rounded-lg bg-black/55 px-3 py-2 text-[11px] leading-snug text-white/90">
                                  No video for this session — poses and overlays replay on a neutral stage.
                                </p>
                              </div>
                            ) : null}
                            <StudioStagePlaybackOverlay />
                          </AssetVideoPlayerStage>
                        </div>
                        {session.angles && isDesktop ? (
                          <div
                            className="flex min-h-0 min-w-0 shrink-0 flex-row items-stretch gap-2"
                            style={{
                              flexGrow: 0,
                              flexShrink: 0,
                              flexBasis: "auto",
                              minWidth: 0,
                            }}
                          >
                            {!analyticsDrawerContentMounted ? (
                              <div className="flex shrink-0 flex-col items-center justify-start self-stretch py-0">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAnalyticsDrawerContentMounted(true);
                                    // Next frame: first paint drawer at width 0 so width transition runs to 100%.
                                    requestAnimationFrame(() => {
                                      requestAnimationFrame(() => setAnalyticsDrawerOpen(true));
                                    });
                                  }}
                                  style={borderAllTheme}
                                  className="inline-flex rounded-lg p-2 text-[color:var(--muted-foreground)] transition-colors hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]"
                                  aria-label="Show analytics"
                                  title="Show analytics"
                                >
                                  <BarChart3 size={18} />
                                </button>
                              </div>
                            ) : analyticsDrawerContentMounted ? (
                              <div
                                onTransitionEnd={onAnalyticsDrawerWidthTransitionEnd}
                                style={{
                                  width: analyticsDrawerOpen
                                    ? embedded
                                      ? DESKTOP_ANALYSIS_DRAWER_WIDTH_EMBEDDED
                                      : DESKTOP_ANALYSIS_DRAWER_WIDTH
                                    : 0,
                                  transition: openMoveRailWidthTransition,
                                }}
                                className={`flex min-h-0 min-w-0 flex-shrink-0 flex-col overflow-hidden ${!analyticsDrawerOpen ? "pointer-events-none" : ""}`}
                              >
                                <div className="min-h-0 flex-1 overflow-hidden p-0 open-move-studio-panel-scroll">
                                  <MotionAnalysisPanel
                                    poses={session.poses}
                                    angles={session.angles}
                                    videoUrl={session.videoUrl ?? ""}
                                    frameIntervalSec={session.frameIntervalSec}
                                    poseTimestamps={session.poseTimestamps}
                                    panelJointStats={session.metrics?.panelJointStats}
                                    syncPlaybackFrame={Boolean(session.videoUrl)}
                                    onRequestClose={() => setAnalyticsDrawerOpen(false)}
                                    {...sportAnalysisPanelProps}
                                  />
                                </div>
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                      <div
                        className="min-h-0"
                        style={{
                          flexGrow: 0,
                          flexShrink: 0,
                          flexBasis: 0,
                          minWidth: 0,
                          maxWidth: 0,
                          overflow: "hidden",
                          pointerEvents: "none",
                        }}
                        aria-hidden
                      />
                    </div>
                  </div>
                ) : session.status === "clip_ready" ? (
                  <div className="flex max-w-lg flex-col items-center gap-3 px-4">
                    <div
                      style={borderAllTheme}
                      className="relative aspect-[9/16] max-h-[70dvh] w-full overflow-hidden rounded-lg bg-[var(--surface)]"
                    >
                      <video
                        src={session.videoUrl ?? undefined}
                        className="h-full w-full object-contain"
                        muted
                        playsInline
                        controls
                      />
                    </div>
                  </div>
                ) : session.status === "processing_video" ? (
                  <div
                    style={borderAllTheme}
                    className="relative aspect-[9/16] max-h-[70dvh] w-full max-w-lg overflow-hidden rounded-lg bg-[var(--surface)]"
                  >
                    <video
                      src={session.videoUrl ?? undefined}
                      className="w-full h-full object-contain opacity-40"
                      muted
                      playsInline
                      controls={false}
                    />
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[color:color-mix(in_srgb,var(--foreground)_35%,transparent)]">
                      <Loader2 className="h-8 w-8 animate-spin text-[var(--accent,#3b82f6)]" />
                      <p className="text-sm text-[color:var(--foreground)]">Analyzing motion… {tfProgress}%</p>
                    </div>
                  </div>
                ) : session.status === "loading_sample" ? (
                  <div
                    style={borderAllTheme}
                    className="relative aspect-[9/16] max-h-[70dvh] w-full max-w-lg overflow-hidden rounded-lg bg-[var(--surface)]"
                  >
                    <video
                      src={session.videoUrl ?? undefined}
                      className="w-full h-full object-contain opacity-40"
                      muted
                      playsInline
                      preload="auto"
                      controls={false}
                    />
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[color:color-mix(in_srgb,var(--foreground)_35%,transparent)]">
                      <Loader2 className="h-8 w-8 animate-spin text-[var(--accent,#3b82f6)]" />
                      <p className="text-sm text-[color:var(--foreground)]">Loading featured sample…</p>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>

      </div>

      <Dialog.Root
        open={viewportResolved && !isDesktop && mobilePerformanceNoticeOpen}
        onOpenChange={(open) => {
          if (open) {
            setMobilePerformanceNoticeOpen(true);
            return;
          }
          dismissMobilePerformanceNotice();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay
            className="fixed inset-0 bg-black/55"
            style={{ zIndex: portalLayers.performanceOverlay }}
          />
          <Dialog.Content
            style={{
              ...borderAllTheme,
              width: "min(calc(100vw - 2rem), 22rem)",
              zIndex: portalLayers.performanceContent,
            }}
            className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-xl bg-[var(--card-bg)] p-4 text-[color:var(--foreground)] shadow-2xl outline-none"
          >
            <Dialog.Title className="text-base font-medium">Get Mova on iPhone</Dialog.Title>
            <Dialog.Description className="mt-2 text-sm leading-relaxed text-[color:var(--muted-foreground)]">
              Motion Studio runs best on desktop or in the free iOS app. Mobile web is for browsing —
              open the App Store for full analysis on the go.
            </Dialog.Description>
            <button
              type="button"
              onClick={dismissMobilePerformanceNotice}
              className="mt-4 inline-flex w-full items-center justify-center rounded-lg bg-[var(--accent,#3b82f6)] px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90"
            >
              Got it
            </button>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <Dialog.Root open={guideOpen} onOpenChange={setGuideOpen}>
        <Dialog.Portal>
          <Dialog.Overlay
            className="fixed inset-0 bg-black/60"
            style={{ zIndex: portalLayers.guideOverlay }}
          />
          {/*
            Full-viewport flex shell: centers card (no left:50% + translate). Transparent + pointer-events-none
            so overlay receives outside clicks; py-8 keeps space when vertically centered.
          */}
          <Dialog.Content
            className="fixed inset-0 flex items-center justify-center overflow-y-auto border-0 bg-transparent px-4 py-8 shadow-none outline-none pointer-events-none"
            style={{ zIndex: portalLayers.guideContent }}
          >
            <div
              className="pointer-events-auto flex min-w-0 flex-col overflow-hidden rounded-xl bg-[var(--card-bg)] p-3 shadow-2xl backdrop-blur-xl sm:p-4"
              style={{
                ...borderAllTheme,
                height: "min(78vh, 640px)",
                maxHeight: "min(78vh, 640px)",
                width: "min(calc(100vw - 2rem), 600px)",
              }}
            >
              <div className="mb-3 flex flex-shrink-0 items-center justify-between">
                <Dialog.Title className="text-sm text-[color:var(--foreground)]">
                  Usage guide
                </Dialog.Title>
                <Dialog.Close className="rounded p-1 text-[color:var(--muted-foreground)] hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]">
                  <X size={18} />
                </Dialog.Close>
              </div>
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden pr-1">
                <UsageGuideCarousel
                  active={guideOpen}
                  appearance="onCard"
                  maxWidth="100%"
                  className="h-full min-h-0"
                />
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Mobile: analytics dialog — portaled full-screen sheet (plain Studio + mini-app/quick-analysis) */}
      {!isDesktop ? (
      <Dialog.Root open={analyticsOpen} onOpenChange={setAnalyticsOpen}>
        <Dialog.Portal>
          <Dialog.Overlay
            className="fixed inset-0 bg-black/70"
            style={{ zIndex: portalLayers.analyticsOverlay }}
          />
          <Dialog.Content
            style={{ ...borderAllTheme, zIndex: portalLayers.analyticsContent }}
            className="fixed inset-x-2 bottom-2 top-2 flex flex-col overflow-hidden rounded-xl bg-[var(--background)] shadow-2xl backdrop-blur-xl"
          >
            <div className="flex justify-between items-center px-2 py-2 flex-shrink-0">
              <Dialog.Title className="text-sm font-medium text-[color:var(--foreground)]">Motion analysis</Dialog.Title>
              <Dialog.Close className="p-1 rounded text-[color:var(--muted-foreground)] hover:bg-[color:color-mix(in_srgb,var(--foreground)_10%,transparent)]">
                <X size={18} />
              </Dialog.Close>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto open-move-studio-panel-scroll p-2">
              {session.status === "ready" && session.angles && (!embeddedQuickAnalysis || hasAnalyzed) ? (
                <Suspense
                  fallback={
                    <div className="flex justify-center py-12">
                      <Loader2 className="animate-spin text-[color:var(--muted)]" />
                    </div>
                  }
                >
                  <MotionAnalysisPanel
                    poses={session.poses}
                    angles={session.angles}
                    videoUrl={session.videoUrl ?? ""}
                    frameIntervalSec={session.frameIntervalSec}
                    poseTimestamps={session.poseTimestamps}
                    panelJointStats={session.metrics?.panelJointStats}
                    syncPlaybackFrame={Boolean(session.videoUrl)}
                    {...sportAnalysisPanelProps}
                  />
                </Suspense>
              ) : (
                <p className="text-sm text-[color:var(--muted)] p-4">Load a sample or upload a video first.</p>
              )}
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      ) : null}

      {/* Live record modal — fullscreen video; close via toolbar, Escape, or Change Method */}
      {canRecordLive ? (
      <Dialog.Root open={showLiveModal} onOpenChange={setShowLiveModal}>
        <Dialog.Portal>
          <Dialog.Overlay
            className="fixed inset-0 bg-black"
            style={{ zIndex: portalLayers.liveOverlay }}
          />
          <Dialog.Content
            className="fixed inset-0 flex flex-col overflow-hidden border-0 bg-black p-0 shadow-none outline-none"
            style={{
              zIndex: portalLayers.liveContent,
              width: "100dvw",
              height: "100dvh",
              maxWidth: "100dvw",
              maxHeight: "100dvh",
              overscrollBehavior: "none",
              touchAction: "manipulation",
            }}
          >
            <Dialog.Title
              style={{
                position: "absolute",
                left: "-10000px",
                top: "0",
                width: "1px",
                height: "1px",
                margin: "-1px",
                padding: 0,
                overflow: "hidden",
                clip: "rect(0, 0, 0, 0)",
                whiteSpace: "nowrap",
                border: 0,
              }}
            >
              Record from camera
            </Dialog.Title>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <LiveVideoPlayer
                onRecordingComplete={onRecordingComplete}
                onMethodChange={() => setShowLiveModal(false)}
                onEmbeddedClose={() => setShowLiveModal(false)}
                referenceAngles={undefined}
                exercise={null}
                plankLiveCoach={isQuickAnalysis && sportAnalysisKind === "plank"}
                plankFacingSide={plankFacingSide}
                squatLiveCoach={isQuickAnalysis && sportAnalysisKind === "squat"}
                squatSide={squatSide}
                layoutVariant="embeddedFullscreen"
              />
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      ) : null}

      </div>
    </div>
    </ConditionalEngineBridge>
    </EmbeddedModalPopoverProvider>
  );
}
