/**
 * Benchmark Kylee compose hot paths with Yoga 5 back (crest + RGBA matte) at FROST 1080×1920.
 *
 *   npx esbuild src/lib/frostLab/kyleeFrostLook.ts --bundle --format=esm --platform=browser \\
 *     --outfile=.tmp/qa/kylee-frost-look-bundle.js
 *   node scripts/qa-kylee-compose-benchmark.mjs
 *
 * Timings use Yoga 5 crest + RGBA matte, letterboxed to FROST 1080×1920 (same as composeFrost).
 */
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const bundle = readFileSync(
  path.join(root, "../.tmp/qa/kylee-frost-look-bundle.js"),
  "utf8"
);

const W = 1080;
const H = 1920;
const SRC =
  "/Users/treybradley/Desktop/mova-kylee-frost-stills-990f/.tmp/kylee-frost-stills/outdoor_kylee-yoga-5-back_source-crest.jpg";
const MATTE = "/tmp/kylee-lab-look-qa/yoga5-rgba-matte.png";

const srcB64 = readFileSync(SRC).toString("base64");
const matteB64 = readFileSync(MATTE).toString("base64");

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("about:blank");

  const result = await page.evaluate(
    async ({ bundleCode, srcB64, matteB64, W, H }) => {
      const mod = await import(
        URL.createObjectURL(new Blob([bundleCode], { type: "text/javascript" }))
      );

      const loadJpeg = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/jpeg;base64,${b64}`;
        });
      const loadPng = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/png;base64,${b64}`;
        });

      const srcImg = await loadJpeg(srcB64);
      const matteImg = await loadPng(matteB64);

      const coverDraw = (img) => {
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        const ctx = c.getContext("2d");
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const scale = Math.max(W / iw, H / ih);
        const dw = iw * scale;
        const dh = ih * scale;
        const dx = (W - dw) / 2;
        const dy = (H - dh) / 2;
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);
        ctx.drawImage(img, dx, dy, dw, dh);
        return c;
      };

      const clean = coverDraw(srcImg);
      const matte = coverDraw(matteImg);

      const bench = (name, fn, reps = 5, warmup = 1) => {
        for (let i = 0; i < warmup; i++) fn();
        const t0 = performance.now();
        for (let i = 0; i < reps; i++) fn();
        return {
          name,
          ms: (performance.now() - t0) / reps,
          reps,
        };
      };

      return {
        sourceNative: `${srcImg.naturalWidth}x${srcImg.naturalHeight}`,
        frost: `${W}x${H}`,
        timings: [
          bench(
            "renderAsciiBackground",
            () => mod.renderAsciiBackground(clean, W, H),
            5,
            1
          ),
          bench(
            "buildKyleeBehindPlate_color_bands",
            () => mod.buildKyleeBehindPlate(clean, matte, "color_bands", W, H),
            5,
            1
          ),
          bench(
            "buildKyleePeekPlate_body_graded",
            () => mod.buildKyleePeekPlate(clean, matte, "body_graded", W, H),
            5,
            2
          ),
          bench(
            "buildKyleePeekPlate_ascii_graded",
            () => mod.buildKyleePeekPlate(clean, matte, "ascii_graded", W, H),
            3,
            1
          ),
          bench(
            "buildKyleePeekPlate_color_bands_graded",
            () => mod.buildKyleePeekPlate(clean, matte, "color_bands_graded", W, H),
            5,
            1
          ),
        ],
      };
    },
    { bundleCode: bundle, srcB64, matteB64, W, H }
  );

  await browser.close();
  console.log(JSON.stringify({ inputs: { SRC, MATTE }, ...result }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});