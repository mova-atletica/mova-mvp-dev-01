/**
 * Stylized archive thumbnail (still) via the reel compositor.
 *
 *   python scripts/archive-thumbs/prep.py frame <clip> <N>      # plate + rembg matte + meta
 *   npx tsx scripts/archive-thumbs/render.mts <clip> [--frame N] [--grade plate=.. body=..] [--out path]
 *
 * Layers (bottom → top): graded plate → mobility geometry (teal) → HUD glass cards →
 * segmented person (separate warm / high-contrast body grade) → Nico-dips skeleton.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildHudAngleSeriesFromPoses } from "../../src/lib/effects/stats";
import { hydrateOverlayControls } from "../../reels/src/overlayControls";
import type {
  AngleJointKey,
  JointAngleChart,
  ProductInUseProps,
  ResolvedSegment,
} from "../../reels/src/types";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HERE = path.join(REPO, "scripts/archive-thumbs");
const WORK = path.join(REPO, ".tmp/archive-thumbs");
const PUBLIC = path.join(WORK, "public");
const TEAL = "#22d3ee";
const FPS = 30;

type Grade = { brightness: number; contrast: number; saturate: number; warmth: number };
type ClipCfg = {
  frame: number;
  sides: "left" | "both";
  geoColor?: string;
  /** Pin a card (by label) at normalized [x, y] instead of auto-placing it. */
  cardPos?: Record<string, [number, number]>;
  grade?: { plate?: Partial<Grade>; body?: Partial<Grade> };
  margin?: number;
  joints: [AngleJointKey, string][];
  geometry: { axes: [string, string][]; arcs: string[]; arcRadius?: number };
};
type Cfg = { grade: { plate: Grade; body: Grade }; clips: Record<string, ClipCfg> };

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** CSS filter: brightness/contrast/saturate + a warmth shift (R up, B down) via SVG matrix. */
function gradeFilter(g: Grade): string {
  const r = (1 + g.warmth).toFixed(3);
  const b = (1 - g.warmth * 1.1).toFixed(3);
  const gg = (1 + g.warmth * 0.15).toFixed(3);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg"><filter id="w" color-interpolation-filters="sRGB">` +
    `<feColorMatrix type="matrix" values="${r} 0 0 0 0  0 ${gg} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0"/>` +
    `</filter></svg>`;
  const url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}#w")`;
  return `brightness(${g.brightness}) contrast(${g.contrast}) saturate(${g.saturate}) ${url}`;
}

function skeletonConfig(base: Record<string, unknown>, sides: "left" | "both") {
  const bones = ["5-7", "7-9", "11-13", "13-15", "5-11"];
  // Face joints (eye/ear) are dropped: with a person cutout they read as dots on the face.
  let joints = [5, 7, 9, 11, 13, 15];
  if (sides === "both") {
    bones.push("6-8", "8-10", "12-14", "14-16", "6-12", "5-6", "11-12");
    joints = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
  }
  return { ...base, selectedBones: bones, selectedJoints: joints };
}

function geometryConfig(spec: ClipCfg["geometry"], color: string) {
  return {
    showMobilityGeometry: true,
    mobilityGeometryAxes: spec.axes.map(([orient, target], i) => ({
      id: `ax-${i}`,
      orient,
      target,
      color,
      opacity: 0.95,
      lineStyle: "dashed",
      lineWidth: 1.8,
      lineLength: 1400,
      capStyle: "dot",
    })),
    mobilityGeometryArcs: spec.arcs.map((joint, i) => ({
      id: `arc-${i}`,
      joint,
      color: color === TEAL ? "#ffffff" : color,
      opacity: 0.95,
      lineStyle: "solid",
      lineWidth: 2,
      arcRadius: spec.arcRadius ?? 110,
    })),
  };
}

type Occ = { cols: number; rows: number; data: number[][] };
const COCO: Record<string, number[]> = {
  leftShoulder: [5], rightShoulder: [6], leftElbow: [7], rightElbow: [8],
  leftHip: [11], rightHip: [12], leftKnee: [13], rightKnee: [14], trunk: [5, 6, 11, 12],
};

/** Greedy per-card placement: avoid the body (occupancy grid) and each other, stay near the joint. */
function placeCards(
  joints: AngleJointKey[],
  anchors: ({ x: number; y: number } | null)[],
  occ: Occ,
  comp: { width: number; height: number }
) {
  void joints;
  const landscape = comp.width > comp.height;
  const cw = (landscape ? 400 : 270) / comp.width;
  const ch = (landscape ? 160 : 128) / comp.height;
  const m = 0.04;
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const occAt = (x: number, y: number) => {
    const c = Math.min(occ.cols - 1, Math.max(0, Math.floor(x * occ.cols)));
    const r = Math.min(occ.rows - 1, Math.max(0, Math.floor(y * occ.rows)));
    return occ.data[r]![c]!;
  };
  const bodyCells = (x: number, y: number) => {
    let n = 0;
    for (let i = 0; i <= 6; i++)
      for (let j = 0; j <= 4; j++) n += occAt(x + (cw * i) / 6, y + (ch * j) / 4);
    return n;
  };
  const aspect = comp.width / comp.height;
  return joints.map((_, idx) => {
    const a = anchors[idx] ?? { x: 0.5, y: 0.5 };
    let best = { x: m, y: 0.06, w: cw, h: ch };
    let bestCost = Infinity;
    for (let x = m; x <= 1 - m - cw + 1e-6; x += 0.02) {
      for (let y = 0.05; y <= 0.93 - ch; y += 0.015) {
        let cost = bodyCells(x, y) * 300;
        for (const p of placed) {
          const ox = Math.max(0, Math.min(x + cw, p.x + p.w) - Math.max(x, p.x));
          const oy = Math.max(0, Math.min(y + ch, p.y + p.h) - Math.max(y, p.y));
          if (ox * oy > 0) cost += 5000 + ox * oy * 1e5;
          // keep a gap between cards
          if (ox > 0 && Math.abs(y - p.y) < ch + 0.015 && !(oy > 0)) cost += 200;
        }
        const dx = (x + cw / 2 - a.x) * aspect;
        const dy = y + ch / 2 - a.y;
        cost += Math.hypot(dx, dy) * 4;
        if (cost < bestCost) {
          bestCost = cost;
          best = { x, y, w: cw, h: ch };
        }
      }
    }
    placed.push(best);
    return best;
  });
}

async function main() {
  const clip = process.argv[2];
  if (!clip || clip.startsWith("--")) throw new Error("usage: render.mts <clip> [--frame N]");
  const cfg = JSON.parse(fs.readFileSync(path.join(HERE, "movements.json"), "utf8")) as Cfg;
  const spec = cfg.clips[clip];
  if (!spec) throw new Error(`no config for ${clip}`);
  const frame = Number(arg("frame") ?? spec.frame);

  const meta = JSON.parse(fs.readFileSync(path.join(WORK, "meta", `${clip}.json`), "utf8"));
  if (meta.frame !== frame) throw new Error(`prep frame ${meta.frame} != ${frame}; re-run prep.py frame`);
  const posesDoc = JSON.parse(fs.readFileSync(path.join(WORK, "poses", `${clip}.json`), "utf8"));
  const crop = meta.crop as { x: number; y: number; width: number; height: number };
  const comp = meta.comp as { width: number; height: number };
  const compId = comp.width > comp.height ? "ProductInUseLandscape" : "ProductInUse";
  const activityId = clip.replace(".", "-");

  // Poses into crop space.
  const poses = (posesDoc.poses as any[]).map((p) => ({
    keypoints: (p.keypoints ?? []).map((k: any) => ({ ...k, x: k.x - crop.x, y: k.y - crop.y })),
  }));
  const angles = buildHudAngleSeriesFromPoses(posesDoc.poses);
  if (!angles) throw new Error("no angle series");

  const vc = JSON.parse(fs.readFileSync(path.join(HERE, "nico-dips-visual-config.json"), "utf8"));
  const skel = vc.effects.find((e: any) => e.id === "skeleton-overlay");
  const controls = hydrateOverlayControls(null, null);
  for (const layer of controls.layers) {
    if (layer.id === "skeleton-overlay") {
      layer.enabled = true;
      layer.depth = "front";
      layer.config = skeletonConfig(skel.config, spec.sides);
    } else if (layer.id === "mobility-geometry") {
      layer.enabled = true;
      layer.depth = "behind";
      layer.config = geometryConfig(spec.geometry, spec.geoColor ?? TEAL);
    } else {
      layer.enabled = false;
    }
  }
  controls.chartsDepth = "behind";
  controls.snapshotFinishedCharts = true;
  const gPlate = { ...cfg.grade.plate, ...spec.grade?.plate };
  const gBody = { ...cfg.grade.body, ...spec.grade?.body };
  for (const kv of (arg("grade") ?? "").split(",").filter(Boolean)) {
    const [k, v] = kv.split("=");
    const [which, key] = k!.split(".") as ["plate" | "body", keyof Grade];
    (which === "plate" ? gPlate : gBody)[key] = Number(v);
  }
  (controls as any).plateFilter = gradeFilter(gPlate);
  (controls as any).bodyFilter = gradeFilter(gBody);

  // Joint anchor (normalized comp coords) at the hero frame, used to keep each card near its joint.
  const t = frame / FPS;
  let pi = 0;
  for (let i = 0; i < posesDoc.timestamps.length; i++)
    if (Math.abs(posesDoc.timestamps[i] - t) < Math.abs(posesDoc.timestamps[pi] - t)) pi = i;
  const kps = poses[pi]!.keypoints;
  const anchors = spec.joints.map(([jk]) => {
    const base = jk.replace(/Angles$/, "").replace(/Abd$/, "");
    const key = base.replace(/Shoulder.*/, "Shoulder");
    const idxs = COCO[key] ?? [];
    const pts = idxs.map((i) => kps[i]).filter(Boolean);
    if (!pts.length) return null;
    return {
      x: pts.reduce((a: number, k: any) => a + k.x, 0) / pts.length / crop.width,
      y: pts.reduce((a: number, k: any) => a + k.y, 0) / pts.length / crop.height,
    };
  });
  const cards = placeCards(spec.joints.map(([j]) => j), anchors, meta.occ, comp);
  spec.joints.forEach(([, label], i) => {
    const pin = spec.cardPos?.[label];
    if (pin) cards[i] = { ...cards[i]!, x: pin[0], y: pin[1] };
  });
  const charts: JointAngleChart[] = spec.joints.map(([joint, label], i) => ({
    kind: "jointAngle",
    joint,
    label,
    mono: true,
    showValue: false,
    lineColor: TEAL,
    x: cards[i]!.x,
    y: cards[i]!.y,
    width: cards[i]!.w,
    height: cards[i]!.h,
    fadeStartFrame: 0,
    fadeDurationFrames: 1,
    entry: "fade",
  }));

  const total = meta.frameCount as number;
  const segment: ResolvedSegment = {
    plateUrl: `sequence:plate-frames/${clip}`,
    durationInFrames: total,
    poses,
    poseTimestamps: posesDoc.timestamps,
    frameIntervalSec: posesDoc.frameIntervalSec,
    playbackPixelSize: { width: crop.width, height: crop.height },
    visualConfig: null,
    angles: angles as any,
    sportAnalysisKind: null,
    sportAnalysis: null,
    charts,
    chart: charts[0],
    overlays: "on",
    activityId,
    matte: { activityId, fps: FPS, frameCount: total, enabled: true, httpBase: "remotion-public" },
  };

  const props: ProductInUseProps = {
    id: `thumb-${clip}`,
    fps: FPS,
    uiSrc: "",
    showUiDevice: false,
    uiStartFrame: 0,
    uiAnimDurationFrames: 1,
    entry: "fade",
    x: 0.5,
    y: 0.5,
    scale: 1,
    borderRadius: 0,
    glassColor: "rgba(20,20,28,0.45)",
    glassOpacity: 0.3,
    glassBlur: 6,
    chartGlassTone: "dark",
    glassBorderOpacity: 0.4,
    glassShadow: 0.3,
    overlayStartFrame: 0,
    overlayAnimDurationFrames: 1,
    segments: [segment],
    overlayControls: controls as any,
  };

  fs.mkdirSync(path.join(WORK, "props"), { recursive: true });
  fs.mkdirSync(path.join(WORK, "out"), { recursive: true });
  const propsPath = path.join(WORK, "props", `${clip}.json`);
  fs.writeFileSync(propsPath, JSON.stringify(props));
  // The compositor asks for plate.mp4 audio; a stub keeps the loader quiet.
  const stub = path.join(PUBLIC, "plate.mp4");
  if (!fs.existsSync(stub)) fs.writeFileSync(stub, "");

  const out = arg("out") ?? path.join(WORK, "out", `${clip}.png`);
  const scale = arg("scale") ?? "2";
  const r = spawnSync(
    "npx",
    [
      "remotion", "still", "reels/src/index.ts", compId, out,
      `--frame=${frame}`,
      "--config=reels/remotion.config.ts",
      `--props=${propsPath}`,
      `--public-dir=${PUBLIC}`,
      `--scale=${scale}`,
      "--image-format=png",
      "--disable-web-security",
      "--timeout=120000",
    ],
    { cwd: REPO, stdio: "inherit", env: { ...process.env, REMOTION_PUBLIC_DIR_OVERRIDE: PUBLIC } }
  );
  if (r.status !== 0) throw new Error("remotion still failed");
  console.log(`→ ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
