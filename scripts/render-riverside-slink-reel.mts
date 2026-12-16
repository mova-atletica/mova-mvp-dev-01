/**
 * Beat-locked Riverside pull-ups reel ↔ Alix Perez — Slink (10 bars from 1:06).
 *
 * Usage (repo root):
 *   npx --yes tsx scripts/render-riverside-slink-reel.mts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { smoothOpenMoveAngleSeries } from "../src/lib/angleSeriesSmoothing";
import { buildHudAngleSeriesFromPoses } from "../src/lib/effects/stats";
import { defaultOverlayControls } from "../reels/src/overlayControls";
import type { SlinkPullupReelProps } from "../reels/src/slink/SlinkPullupReel";
import {
  SLINK_BPM,
  SLINK_BEATS,
  SLINK_DURATION_FRAMES,
  SLINK_DURATION_SEC,
} from "../reels/src/slink/timeline";
import type { AngleSeries, ResolvedSegment } from "../reels/src/types";

const ACTIVITY_ID = "b7565819-25b1-47d0-bbaa-00c6d091d4cd";
const BUCKET = "activity-sessions";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SLINK_SRC =
  "/Users/treybradley/Desktop/pythonAudioCoding/songs/Alix Perez - Slink.wav";
/** Source in-point (seconds). Nudge here if the downbeat feels early/late. */
const SLINK_IN = 66.0;
const OUT_NAME = "mova-reel-riverside-slink.mp4";

async function supabaseRest<T>(
  baseUrl: string,
  key: string,
  pathname: string,
  init?: RequestInit
): Promise<T> {
  const res = await fetch(`${baseUrl.replace(/\/$/, "")}${pathname}`, {
    ...init,
    headers: {
      apikey: key,
      Authorization: `Bearer ${key}`,
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw new Error(`${pathname} → ${res.status} ${await res.text()}`);
  }
  return (await res.json()) as T;
}

function loadEnvLocal() {
  const envPath = path.join(REPO, ".env.local");
  if (!fs.existsSync(envPath)) throw new Error(`Missing ${envPath}`);
  for (const line of fs.readFileSync(envPath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = val;
  }
}

function riversideOverlay() {
  const base = defaultOverlayControls();
  const layers = base.layers.map((layer) => {
    if (layer.id === "skeleton-overlay") {
      return { ...layer, enabled: true, depth: "front" as const };
    }
    if (layer.id === "joint-angles") {
      return { ...layer, enabled: true, depth: "front" as const };
    }
    if (layer.id === "mobility-geometry") {
      return { ...layer, enabled: false, depth: "behind" as const };
    }
    if (layer.id === "joint-angle-trace") {
      return {
        ...layer,
        enabled: true,
        depth: "behind" as const,
        traceMode: "realtime" as const,
        verticalOffset: 0.9,
        config: {
          ...layer.config,
          jointAngleChartJointA: "left_knee",
          jointAngleChartJointB: "right_knee",
          jointAngleChartColorA: "#5CE1FF",
          jointAngleChartColorB: "#00FF00",
          jointAngleChartSecondSeries: true,
          jointAngleChartLineStyleA: "solid",
          jointAngleChartLineStyleB: "solid",
          jointAngleChartLineThickness: 3,
          jointAngleChartHeight: 0.14,
          jointAngleChartVerticalOffset: 0.9,
          safeZoneEnabled: true,
        },
      };
    }
    return layer;
  });
  return {
    ...base,
    layers,
    chartsDepth: "behind" as const,
    uiDeviceDepth: "front" as const,
    plateBrightness: 1,
    plateContrast: 1,
    plateGradeMode: "rightElbow" as const,
  };
}

/** Elbow troughs = chin over bar (closed elbows). */
function detectChinFrames(series: (number | null)[]): number[] {
  const vals: { i: number; v: number }[] = [];
  for (let i = 0; i < series.length; i++) {
    const v = series[i];
    if (v != null && Number.isFinite(v)) vals.push({ i, v });
  }
  if (vals.length < 8) return [];
  const sorted = [...vals.map((x) => x.v)].sort((a, b) => a - b);
  const q1 = sorted[Math.floor(sorted.length * 0.25)]!;
  const q3 = sorted[Math.floor(sorted.length * 0.75)]!;
  const hits: number[] = [];
  let state: "open" | "bent" = "open";
  for (const { i, v } of vals) {
    if (state === "open" && v < q1 + 15) {
      state = "bent";
      hits.push(i);
    } else if (state === "bent" && v > q3 - 15) {
      state = "open";
    }
  }
  return hits;
}

function extractSlinkLoop(destWav: string) {
  if (!fs.existsSync(SLINK_SRC)) {
    throw new Error(`Missing Slink wav at ${SLINK_SRC}`);
  }
  // Exact N-beat length at locked BPM, then 12ms equal-power fades so a
  // video loop doesn't click at the seam.
  const fade = 0.012;
  const outStart = Math.max(0, SLINK_DURATION_SEC - fade);
  const ff = spawnSync(
    "ffmpeg",
    [
      "-y",
      "-ss",
      String(SLINK_IN),
      "-t",
      String(SLINK_DURATION_SEC),
      "-i",
      SLINK_SRC,
      "-af",
      `afade=t=in:st=0:d=${fade},afade=t=out:st=${outStart}:d=${fade}`,
      "-ac",
      "2",
      "-ar",
      "48000",
      "-c:a",
      "pcm_s16le",
      destWav,
    ],
    { stdio: "inherit" }
  );
  if (ff.status !== 0) throw new Error("ffmpeg Slink extract failed");
}

async function main() {
  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Need NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  }

  const localPlate = path.join(
    REPO,
    ".tmp/scan-truth/frost-lab-mova/videos",
    `${ACTIVITY_ID}.mp4`
  );
  const matteRoot = path.join(REPO, ".tmp/scan-truth/mattes");
  const progressPath = path.join(
    matteRoot,
    `activity-${ACTIVITY_ID}`,
    "progress.json"
  );
  if (!fs.existsSync(localPlate)) throw new Error(`Missing plate ${localPlate}`);
  if (!fs.existsSync(progressPath)) {
    throw new Error(`Missing matte progress ${progressPath}`);
  }
  const progress = JSON.parse(fs.readFileSync(progressPath, "utf8")) as {
    fps: number;
    done: number;
    total: number;
  };
  const matteCount = Math.max(1, progress.done || progress.total || 843);

  console.log(
    `Slink loop · ${SLINK_BPM} BPM · ${SLINK_BEATS} beats · ${SLINK_DURATION_SEC.toFixed(3)}s · ${SLINK_DURATION_FRAMES}f`
  );

  const tmpDir = path.join(REPO, ".tmp/riverside-custom-renders");
  fs.mkdirSync(tmpDir, { recursive: true });
  const publicDir = path.join(tmpDir, "remotion-public");
  const framesDir = path.join(tmpDir, "plate-frames");
  fs.mkdirSync(publicDir, { recursive: true });

  const audioName = "slink-loop.wav";
  const audioPath = path.join(publicDir, audioName);
  console.log(`Extracting Slink ${SLINK_BEATS / 4}-bar loop…`);
  extractSlinkLoop(audioPath);

  // Plate frames (reuse if present)
  const existing = fs.existsSync(framesDir)
    ? fs.readdirSync(framesDir).filter((f) => f.endsWith(".jpg")).length
    : 0;
  if (existing < matteCount) {
    fs.mkdirSync(framesDir, { recursive: true });
    console.log("Extracting plate JPEG sequence…");
    const ff = spawnSync(
      "ffmpeg",
      [
        "-y",
        "-i",
        localPlate,
        "-vf",
        "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
        "-q:v",
        "3",
        path.join(framesDir, "%06d.jpg"),
      ],
      { stdio: "inherit" }
    );
    if (ff.status !== 0) throw new Error("ffmpeg plate extract failed");
  } else {
    console.log(`Reusing ${existing} plate-frames`);
  }

  const linkFrames = path.join(publicDir, "plate-frames");
  const linkMattes = path.join(publicDir, "mattes");
  for (const link of [linkFrames, linkMattes]) {
    try {
      fs.lstatSync(link);
      fs.rmSync(link, { recursive: true, force: true });
    } catch {
      /* missing */
    }
  }
  fs.symlinkSync(framesDir, linkFrames, "dir");
  fs.symlinkSync(matteRoot, linkMattes, "dir");

  console.log(`Loading activity ${ACTIVITY_ID}…`);
  const rows = await supabaseRest<
    Array<{
      id: string;
      angles: AngleSeries | null;
      visual_config: ResolvedSegment["visualConfig"];
      poses_path: string | null;
      frame_interval_sec: number | null;
    }>
  >(
    url,
    key,
    `/rest/v1/activity_sessions?id=eq.${ACTIVITY_ID}&select=id,angles,visual_config,poses_path,frame_interval_sec`
  );
  const row = rows[0];
  if (!row) throw new Error("Activity not found");

  let poses: any[] = [];
  let poseTimestamps: number[] | null = null;
  let playbackPixelSize: { width: number; height: number } | null = null;
  let frameIntervalSec: number | null = row.frame_interval_sec ?? null;

  if (row.poses_path) {
    const enc = encodeURIComponent(row.poses_path);
    const poseRes = await fetch(
      `${url.replace(/\/$/, "")}/storage/v1/object/authenticated/${BUCKET}/${enc}`,
      { headers: { apikey: key, Authorization: `Bearer ${key}` } }
    );
    if (poseRes.ok) {
      const parsed = (await poseRes.json()) as {
        poses?: any[];
        timestamps?: number[];
        frameIntervalSec?: number;
        videoWidth?: number;
        videoHeight?: number;
      };
      poses = Array.isArray(parsed.poses) ? parsed.poses : [];
      poseTimestamps = Array.isArray(parsed.timestamps)
        ? parsed.timestamps
        : null;
      if (typeof parsed.frameIntervalSec === "number") {
        frameIntervalSec = parsed.frameIntervalSec;
      }
      if (parsed.videoWidth && parsed.videoHeight) {
        playbackPixelSize = {
          width: parsed.videoWidth,
          height: parsed.videoHeight,
        };
      }
    } else {
      const signed = await supabaseRest<{
        signedURL?: string;
        signedUrl?: string;
      }>(url, key, `/storage/v1/object/sign/${BUCKET}/${enc}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expiresIn: 3600 }),
      });
      const signedPath = signed.signedUrl || signed.signedURL;
      if (signedPath) {
        const full = signedPath.startsWith("http")
          ? signedPath
          : `${url.replace(/\/$/, "")}/storage/v1${signedPath}`;
        const signedRes = await fetch(full);
        if (signedRes.ok) {
          const parsed = (await signedRes.json()) as {
            poses?: any[];
            timestamps?: number[];
            frameIntervalSec?: number;
            videoWidth?: number;
            videoHeight?: number;
          };
          poses = Array.isArray(parsed.poses) ? parsed.poses : [];
          poseTimestamps = Array.isArray(parsed.timestamps)
            ? parsed.timestamps
            : null;
          if (typeof parsed.frameIntervalSec === "number") {
            frameIntervalSec = parsed.frameIntervalSec;
          }
          if (parsed.videoWidth && parsed.videoHeight) {
            playbackPixelSize = {
              width: parsed.videoWidth,
              height: parsed.videoHeight,
            };
          }
        }
      }
    }
  }

  const anglesFromPoses = poses.length
    ? (buildHudAngleSeriesFromPoses(poses) as AngleSeries | null)
    : null;
  const rawAngles = row.angles as AngleSeries | null;
  const angles =
    anglesFromPoses ??
    (rawAngles?.leftKneeAngles?.length
      ? (smoothOpenMoveAngleSeries(rawAngles) as unknown as AngleSeries)
      : null);
  if (!angles) throw new Error("No angle series for activity");

  // Chin = elbows closed (rightElbow troughs). Phase so chin hits snare each bar.
  const elbow = angles.rightElbowAngles ?? [];
  const chinHits = detectChinFrames(elbow);
  const chinPlateFrame = chinHits.find((f) => f >= 180) ?? chinHits[0] ?? 205;
  const chinIdx = chinHits.indexOf(chinPlateFrame);
  const naturalRepFrames =
    chinIdx >= 0 && chinHits[chinIdx + 1] != null
      ? chinHits[chinIdx + 1]! - chinPlateFrame
      : 61;
  const plateCount = fs
    .readdirSync(framesDir)
    .filter((f) => f.endsWith(".jpg")).length;

  const props: SlinkPullupReelProps = {
    plateFramesDir: "plate-frames",
    plateCount,
    chinPlateFrame,
    naturalRepFrames,
    audioSrc: audioName,
    poses,
    angles,
    poseTimestamps,
    frameIntervalSec,
    playbackPixelSize,
    visualConfig: (row.visual_config as ResolvedSegment["visualConfig"]) ?? null,
    overlayControls: riversideOverlay(),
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
      activityId: ACTIVITY_ID,
      fps: progress.fps || 30,
      frameCount: matteCount,
      enabled: true,
      httpBase: "remotion-public",
    },
  };

  const propsPath = path.join(tmpDir, "props-slink.json");
  fs.writeFileSync(propsPath, JSON.stringify(props));
  console.log(
    `Props · poses=${poses.length} · plates=${plateCount} · chin=${chinPlateFrame} · rep=${naturalRepFrames}f → snare/bar`
  );

  const outTmp = path.join(tmpDir, OUT_NAME);
  console.log(`Rendering → ${outTmp}`);
  const result = spawnSync(
    "npx",
    [
      "remotion",
      "render",
      "reels/src/index.ts",
      "SlinkPullupReel",
      outTmp,
      `--config=reels/remotion.config.ts`,
      `--props=${propsPath}`,
      `--public-dir=${publicDir}`,
      "--disable-web-security",
      "--timeout=180000",
      `--concurrency=${Math.max(2, Math.min(6, os.cpus().length - 1))}`,
    ],
    {
      cwd: REPO,
      env: {
        ...process.env,
        REMOTION_PUBLIC_DIR_OVERRIDE: publicDir,
      },
      stdio: "inherit",
    }
  );
  if (result.status !== 0) {
    throw new Error("Remotion Slink reel render failed");
  }

  const dest = path.join(os.homedir(), "Downloads", OUT_NAME);
  fs.copyFileSync(outTmp, dest);
  console.log(`Copied → ${dest}`);
  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
