/**
 * Export frost-lab recipe stills via the SAME composeFrostFrame path as the
 * browser preview (not the Python offline renderer).
 *
 * Usage:
 *   npx tsx scripts/scan-truth/export_frost_canvas.ts \
 *     frost-lab-nico-viral-matrix.json \
 *     -o .tmp/frost-lab-nico-viral-matrix-canvas
 */
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { execFileSync } from "child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "fs";
import path from "path";
import { fileURLToPath } from "url";

import { composeFrostFrame, type FrostAssets } from "../../src/lib/frostLab/composeFrost";
import { mergeKnobs } from "../../src/lib/frostLab/defaults";
import type { FrostBeat, FrostKnobs, FrostRecipe } from "../../src/lib/frostLab/types";
import { FROST_H, FROST_W } from "../../src/lib/frostLab/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "../..");

/** Browser composeFrost uses document.createElement("canvas") — shim for Node. */
(globalThis as unknown as {
  document: {
    createElement: (tag: string) => unknown;
    documentElement: Record<string, never>;
  };
  getComputedStyle: (el?: unknown) => { getPropertyValue: (p: string) => string };
}).document = {
  createElement(tag: string) {
    if (tag !== "canvas") throw new Error(`export_frost_canvas: unsupported <${tag}>`);
    return createCanvas(1, 1);
  },
  documentElement: {},
};

/** frostTextCanvasFont probes computed styles in the browser — stub for Node. */
(globalThis as unknown as { getComputedStyle: (el?: unknown) => { getPropertyValue: (p: string) => string } }).getComputedStyle =
  () => ({
    getPropertyValue: () => "",
  });

function packRoot(recipe: FrostRecipe): string {
  const env = process.env.MOVA_SCAN_TRUTH_PACK?.trim();
  if (env) return env.replace(/^~/, process.env.HOME || "");
  const fromRecipe = (recipe as { pack?: string }).pack;
  if (fromRecipe) {
    return fromRecipe.replace(/^~/, process.env.HOME || "");
  }
  return path.join(process.env.HOME || "", "Downloads", "mova-scan-truth");
}

function hubClean(pack: string, angle: string, hub: number) {
  return path.join(
    pack,
    "_v7.3",
    "hubs",
    `clean-${angle}-f${String(hub).padStart(3, "0")}.png`
  );
}

function hubSkeleton(pack: string, angle: string, hub: number) {
  const reg = path.join(
    pack,
    "_v7.4",
    "reg",
    `skeleton-${angle}-f${String(hub).padStart(3, "0")}.png`
  );
  if (existsSync(reg)) return reg;
  return path.join(
    pack,
    "_v7.3",
    "hf",
    `skeleton-${angle}-f${String(hub).padStart(3, "0")}.png`
  );
}

function hubSkeletonAnatomy(
  pack: string,
  angle: string,
  hub: number,
  style = "gray"
) {
  const name = `skeleton-${angle}-f${String(hub).padStart(3, "0")}.png`;
  const anatomy =
    style === "xray" || style === "metallic" || style === "bone"
      ? path.join(pack, "_v7.5", "anatomy", style, name)
      : path.join(pack, "_v7.5", "anatomy", name);
  if (existsSync(anatomy)) return anatomy;
  return hubSkeleton(pack, angle, hub);
}

function mattePath(angle: string, frame: number) {
  return path.join(
    REPO,
    ".tmp",
    "scan-truth",
    "mattes",
    angle,
    `${String(frame).padStart(6, "0")}.png`
  );
}

function poseIndexForHub(hub: number, fps = 30, intervalSec = 0.1) {
  return Math.max(0, Math.round(hub / fps / intervalSec));
}

function loadKeypoints(angle: string, hub: number): FrostAssets["keypoints"] {
  const file = path.join(
    REPO,
    ".tmp",
    "scan-truth",
    "poses",
    `nico-shoulder-${angle}-poses.json`
  );
  if (!existsSync(file)) return [];
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as {
      frameIntervalSec?: number;
      poses: { keypoints: FrostAssets["keypoints"] }[];
    };
    const interval = raw.frameIntervalSec ?? 0.1;
    let idx = poseIndexForHub(hub, 30, interval);
    idx = Math.min(idx, Math.max(0, raw.poses.length - 1));
    return raw.poses[idx]?.keypoints ?? [];
  } catch {
    return [];
  }
}

async function loadBeatAssets(
  pack: string,
  beat: FrostBeat,
  knobs: FrostKnobs
): Promise<FrostAssets> {
  const lags = knobs.ghost.lags.length ? knobs.ghost.lags : [0];
  const clean = (await loadImage(hubClean(pack, beat.angle, beat.hub))) as unknown as CanvasImageSource;
  const skeleton = (await loadImage(
    hubSkeleton(pack, beat.angle, beat.hub)
  )) as unknown as CanvasImageSource;
  const skeletonAnatomy = (await loadImage(
    hubSkeletonAnatomy(pack, beat.angle, beat.hub, knobs.anatomyStyle)
  )) as unknown as CanvasImageSource;
  const mattes = new Map<number, CanvasImageSource>();
  await Promise.all(
    lags.map(async (lag) => {
      const frame = Math.max(0, beat.hub + lag);
      const p = mattePath(beat.angle, frame);
      if (!existsSync(p)) return;
      mattes.set(lag, (await loadImage(p)) as unknown as CanvasImageSource);
    })
  );
  if (!mattes.has(0)) {
    const p = mattePath(beat.angle, beat.hub);
    if (existsSync(p)) {
      mattes.set(0, (await loadImage(p)) as unknown as CanvasImageSource);
    }
  }
  return {
    clean,
    skeleton,
    skeletonAnatomy,
    mattes,
    keypoints: loadKeypoints(beat.angle, beat.hub),
  };
}

function parseArgs(argv: string[]) {
  const recipe = argv[0];
  if (!recipe) {
    console.error(
      "Usage: npx tsx scripts/scan-truth/export_frost_canvas.ts <recipe.json> -o <outdir>"
    );
    process.exit(1);
  }
  let out = path.join(REPO, ".tmp", "frost-canvas-export");
  for (let i = 1; i < argv.length; i++) {
    if (argv[i] === "-o" && argv[i + 1]) {
      out = path.resolve(argv[++i]!);
    }
  }
  return { recipePath: path.resolve(recipe), outDir: out };
}

async function main() {
  const { recipePath, outDir } = parseArgs(process.argv.slice(2));
  const recipe = JSON.parse(readFileSync(recipePath, "utf8")) as FrostRecipe;
  const pack = packRoot(recipe);
  const seq = recipe.sequence || [];
  if (!seq.length) throw new Error("empty sequence");

  mkdirSync(outDir, { recursive: true });
  for (const child of ["_cut"]) {
    rmSync(path.join(outDir, child), { recursive: true, force: true });
  }

  const stills: { file: string; hold: number }[] = [];
  for (let i = 0; i < seq.length; i++) {
    const beat = seq[i]!;
    const knobs = mergeKnobs(recipe.defaults, beat);
    const assets = await loadBeatAssets(pack, beat, knobs);
    const canvas = createCanvas(FROST_W, FROST_H);
    // composeFrostFrame expects HTMLCanvasElement; napi Canvas is API-compatible.
    composeFrostFrame(canvas as unknown as HTMLCanvasElement, assets, knobs);
    const dest = path.join(
      outDir,
      `${String(i).padStart(3, "0")}-${beat.angle}-f${String(beat.hub).padStart(3, "0")}.png`
    );
    writeFileSync(dest, canvas.toBuffer("image/png"));
    stills.push({
      file: dest,
      hold: knobs.hold_s ?? recipe.defaults.hold_s ?? 0.35,
    });
    process.stdout.write(`\rcanvas ${i + 1}/${seq.length}`);
  }
  console.log("\nstills", stills.length);

  const cut = path.join(outDir, "_cut");
  mkdirSync(cut, { recursive: true });
  const list: string[] = [];
  for (let i = 0; i < stills.length; i++) {
    const s = stills[i]!;
    const clip = path.join(cut, `${String(i).padStart(3, "0")}.mp4`);
    execFileSync(
      "ffmpeg",
      [
        "-y",
        "-loop",
        "1",
        "-i",
        s.file,
        "-t",
        s.hold.toFixed(3),
        "-vf",
        "fps=30,format=yuv420p",
        "-an",
        clip,
      ],
      { stdio: "pipe" }
    );
    list.push(`file '${path.basename(clip)}'`);
  }
  writeFileSync(path.join(cut, "list.txt"), list.join("\n") + "\n");
  const mp4 = path.join(outDir, `${recipe.name || "frost-lab"}.mp4`);
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      path.join(cut, "list.txt"),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-r",
      "30",
      "-movflags",
      "+faststart",
      mp4,
    ],
    { cwd: cut, stdio: "pipe" }
  );
  console.log("mp4", mp4);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
