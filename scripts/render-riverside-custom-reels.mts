/**
 * Offline Remotion renders for Riverside pull-ups custom plate grades.
 *
 * Usage (repo root):
 *   npx --yes tsx scripts/render-riverside-custom-reels.mts
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { smoothOpenMoveAngleSeries } from "../src/lib/angleSeriesSmoothing";
import { buildHudAngleSeriesFromPoses } from "../src/lib/effects/stats";
import { hydrateOverlayControls } from "../reels/src/overlayControls";
import type { PlateGradeMode } from "../reels/src/helpers/plateGrade";
import type {
  AngleSeries,
  ProductInUseProps,
  ResolvedSegment,
} from "../reels/src/types";

const ACTIVITY_ID = "b7565819-25b1-47d0-bbaa-00c6d091d4cd";
const FPS = 30;
const BUCKET = "activity-sessions";
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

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

/** CLI: --preset=pullup-hud  [--frames=300-360] [--out=name.mp4] */
const ARGS = Object.fromEntries(
  process.argv
    .slice(2)
    .filter((a) => a.startsWith("--"))
    .map((a) => {
      const [k, ...v] = a.slice(2).split("=");
      return [k, v.join("=") || "true"];
    })
) as Record<string, string>;
const PRESET = ARGS.preset ?? "grade-modes";

function riversideOverlay(
  mode: PlateGradeMode,
  visualConfig: ResolvedSegment["visualConfig"]
) {
  // Seed from the account visualConfig (Riverside Pull-ups front — Standard):
  // dotted skeleton + elbow angle chips keep their saved styling.
  const base = hydrateOverlayControls(
    PRESET === "pullup-hud" ? (visualConfig ?? null) : null,
    null
  );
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
    // pullup-hud: static grade fitted from mova-reel-reel-01 (10).mp4
    // (background luma ~0.70x, offset -14 → brightness ~0.63, contrast ~1.11).
    plateBrightness: PRESET === "pullup-hud" ? 0.63 : 1,
    plateContrast: PRESET === "pullup-hud" ? 1.11 : 1,
    plateGradeMode: mode,
    ...(PRESET === "pullup-hud"
      ? {
          repHud: {
            enabled: true,
            showCounter: true,
            showPhase: true,
            // Top-left pocket between IG header safe zone and R Elbow HUD.
            x: 0.2,
            y: 0.135,
            scale: 0.75,
          },
        }
      : {}),
  };
}

function buildProps(
  plateUrl: string,
  poses: any[],
  angles: AngleSeries,
  visualConfig: ResolvedSegment["visualConfig"],
  frameIntervalSec: number | null,
  poseTimestamps: number[] | null,
  playbackPixelSize: { width: number; height: number } | null,
  mode: PlateGradeMode,
  matte: { fps: number; frameCount: number; httpBase: string }
): ProductInUseProps {
  const charts = [
    {
      kind: "jointAngle" as const,
      joint: "leftElbowAngles" as const,
      lineColor: "#00ff00",
      x: 0.55,
      y: 0.15,
      fadeStartFrame: 24,
      fadeDurationFrames: 15,
      entry: "fade" as const,
    },
    {
      kind: "jointAngle" as const,
      joint: "rightElbowAngles" as const,
      lineColor: "#00ff00",
      x: 0.14,
      y: 0.28,
      fadeStartFrame: 49,
      fadeDurationFrames: 15,
      entry: "fade" as const,
    },
  ];

  const segment: ResolvedSegment = {
    plateUrl,
    durationInFrames: matte.frameCount,
    poses: poses.length ? poses : undefined,
    poseTimestamps,
    frameIntervalSec,
    playbackPixelSize,
    visualConfig: visualConfig ?? null,
    angles,
    sportAnalysisKind: "pullups",
    sportAnalysis: null,
    charts,
    chart: charts[0],
    overlays: poses.length ? "on" : "off",
    activityId: ACTIVITY_ID,
    matte: {
      activityId: ACTIVITY_ID,
      fps: matte.fps,
      frameCount: matte.frameCount,
      enabled: true,
      httpBase: matte.httpBase,
    },
  };

  return {
    id: "riverside-custom",
    fps: FPS,
    uiSrc: "",
    showUiDevice: false,
    uiStartFrame: 0,
    uiAnimDurationFrames: 20,
    entry: "fade",
    x: 0.72,
    y: 0.78,
    scale: 0.72,
    borderRadius: 36,
    glassColor: "rgba(20,20,28,0.45)",
    glassOpacity: 0.25,
    glassBlur: 5,
    chartGlassTone: "dark",
    chartX: 0.14,
    chartY: 0.28,
    chartWidth: 0.29,
    chartHeight: 0.07,
    glassBorderOpacity: 0.35,
    glassShadow: 0.35,
    overlayStartFrame: 24,
    overlayAnimDurationFrames: 35,
    segments: [segment],
    overlayControls: riversideOverlay(mode, visualConfig),
  };
}

function startStaticServer(rootDir: string): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve, reject) => {
    const cors = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,HEAD,OPTIONS",
      "Access-Control-Allow-Headers": "*",
      "Access-Control-Expose-Headers": "*",
    };
    const server = http.createServer((req, res) => {
      try {
        if (req.method === "OPTIONS") {
          res.writeHead(204, cors);
          res.end();
          return;
        }
        const urlPath = decodeURIComponent((req.url || "/").split("?")[0] || "/");
        const rel = urlPath.replace(/^\/+/, "");
        const filePath = path.normalize(path.join(rootDir, rel));
        if (!filePath.startsWith(path.normalize(rootDir))) {
          res.writeHead(403, cors);
          res.end("Forbidden");
          return;
        }
        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          res.writeHead(404, cors);
          res.end("Not found");
          return;
        }
        const ext = path.extname(filePath).toLowerCase();
        const type =
          ext === ".png"
            ? "image/png"
            : ext === ".mp4"
              ? "video/mp4"
              : "application/octet-stream";
        const stat = fs.statSync(filePath);
        const size = stat.size;
        const range = req.headers.range;
        if (req.method === "HEAD") {
          res.writeHead(200, {
            ...cors,
            "Content-Type": type,
            "Content-Length": size,
            "Accept-Ranges": "bytes",
          });
          res.end();
          return;
        }
        if (range) {
          const m = /^bytes=(\d*)-(\d*)$/.exec(range);
          if (m) {
            const start = m[1] ? parseInt(m[1], 10) : 0;
            const end = m[2] ? parseInt(m[2], 10) : size - 1;
            const lo = Math.max(0, start);
            const hi = Math.min(size - 1, end);
            res.writeHead(206, {
              ...cors,
              "Content-Type": type,
              "Content-Length": hi - lo + 1,
              "Content-Range": `bytes ${lo}-${hi}/${size}`,
              "Accept-Ranges": "bytes",
            });
            fs.createReadStream(filePath, { start: lo, end: hi }).pipe(res);
            return;
          }
        }
        res.writeHead(200, {
          ...cors,
          "Content-Type": type,
          "Content-Length": size,
          "Accept-Ranges": "bytes",
        });
        fs.createReadStream(filePath).pipe(res);
      } catch (e) {
        res.writeHead(500, cors);
        res.end(String(e));
      }
    });
    // Bind localhost (not 127.0.0.1) so Remotion's localhost:3001 origin
    // is less likely to hit Chromium private-network blocks.
    server.listen(0, "localhost", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind static server"));
        return;
      }
      resolve({
        baseUrl: `http://localhost:${addr.port}`,
        close: () =>
          new Promise((r) => {
            server.close(() => r());
          }),
      });
    });
  });
}

function renderOne(
  propsPath: string,
  outPath: string,
  publicDir: string
) {
  const frameRange = ARGS.frames ? [`--frames=${ARGS.frames}`] : [];
  console.log(`Rendering → ${outPath}`);
  const result = spawnSync(
    "npx",
    [
      "remotion",
      "render",
      "reels/src/index.ts",
      "ProductInUse",
      outPath,
      `--config=reels/remotion.config.ts`,
      `--props=${propsPath}`,
      `--public-dir=${publicDir}`,
      ...frameRange,
      "--disable-web-security",
      "--timeout=300000",
      // Mediabunny plate seeks are heavy; parallel tabs amortize wall time.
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
    throw new Error(`Remotion render failed for ${outPath}`);
  }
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
  const matte = {
    fps: progress.fps || 30,
    frameCount: Math.max(1, progress.done || progress.total || 843),
  };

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
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
      }
    );
    if (!poseRes.ok) {
      // Fallback: public/signed download via createSignedUrl REST
      const signed = await supabaseRest<{ signedURL?: string; signedUrl?: string }>(
        url,
        key,
        `/storage/v1/object/sign/${BUCKET}/${enc}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expiresIn: 3600 }),
        }
      );
      const signedPath = signed.signedUrl || signed.signedURL;
      if (!signedPath) {
        console.warn("Poses download failed:", poseRes.status);
      } else {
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
    } else {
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

  console.log(
    `Ready · poses=${poses.length} · angles=${angles.leftKneeAngles.length} · matte=${matte.frameCount}`
  );

  const tmpDir = path.join(REPO, ".tmp/riverside-custom-renders");
  fs.mkdirSync(tmpDir, { recursive: true });
  const downloads = path.join(os.homedir(), "Downloads");

  const jobs: { mode: PlateGradeMode; name: string }[] =
    PRESET === "pullup-hud"
      ? [
          {
            mode: "static",
            name: ARGS.out ?? "mova-reel-pullup-hud.mp4",
          },
        ]
      : [
          { mode: "timedRamp", name: "mova-reel-riverside-grade-timed.mp4" },
          { mode: "rightElbow", name: "mova-reel-riverside-grade-elbow.mp4" },
        ];

  // Remotion CLI symlinks publicDir into the ephemeral bundle — put plate
  // frames + mattes here (via dir symlinks) so Img/mask load same-origin via
  // staticFile(). Separate localhost HTTP servers are blocked from headless.
  const publicDir = path.join(tmpDir, "remotion-public");
  const framesDir = path.join(tmpDir, "plate-frames");
  fs.mkdirSync(publicDir, { recursive: true });
  const publicPlate = path.join(publicDir, "plate.mp4");
  console.log("Preparing Remotion public dir (plate + frames + mattes)…");
  fs.copyFileSync(localPlate, publicPlate);
  fs.writeFileSync(path.join(publicDir, ".gitkeep"), "");

  const frameCountExpected = matte.frameCount;
  const existingFrames = fs.existsSync(framesDir)
    ? fs.readdirSync(framesDir).filter((f) => f.endsWith(".jpg")).length
    : 0;
  if (existingFrames < frameCountExpected) {
    fs.mkdirSync(framesDir, { recursive: true });
    console.log(`Extracting ${frameCountExpected} plate frames via ffmpeg…`);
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
    if (ff.status !== 0) throw new Error("ffmpeg plate-frame extract failed");
  } else {
    console.log(`Reusing ${existingFrames} plate-frames`);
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
  console.log(`publicDir ${publicDir} (symlinked plate-frames + mattes)`);

  for (const job of jobs) {
    const props = buildProps(
      "sequence:plate-frames",
      poses,
      angles,
      (row.visual_config as ResolvedSegment["visualConfig"]) ?? null,
      frameIntervalSec,
      poseTimestamps,
      playbackPixelSize,
      job.mode,
      { ...matte, httpBase: "remotion-public" }
    );
    const propsPath = path.join(tmpDir, `props-${job.mode}.json`);
    fs.writeFileSync(propsPath, JSON.stringify(props));
    const propsMb = (fs.statSync(propsPath).size / (1024 * 1024)).toFixed(1);
    console.log(`Wrote props ${job.mode} (${propsMb} MB)`);
    const outTmp = path.join(tmpDir, job.name);
    renderOne(propsPath, outTmp, publicDir);
    const dest = path.join(downloads, job.name);
    fs.copyFileSync(outTmp, dest);
    console.log(`Copied → ${dest}`);
  }

  console.log("Done.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
