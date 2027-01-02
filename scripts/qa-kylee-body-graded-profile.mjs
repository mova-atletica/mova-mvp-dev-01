/**
 * Profile buildKyleePeekPlate(body_graded) at 1080×1920 — Yoga 5 crest + RGBA matte.
 *
 *   npx esbuild src/lib/frostLab/kyleeFrostLook.ts --bundle --format=esm --platform=browser \\
 *     --outfile=.tmp/qa/kylee-frost-look-bundle.js
 *   node scripts/qa-kylee-body-graded-profile.mjs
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

      if (typeof mod.profileKyleeBodyGradedPeekPlate !== "function") {
        return { error: "profileKyleeBodyGradedPeekPlate not exported" };
      }

      const reps = 5;
      for (let i = 0; i < 2; i++) {
        mod.profileKyleeBodyGradedPeekPlate(clean, matte, W, H);
      }
      const samples = [];
      for (let i = 0; i < reps; i++) {
        samples.push(mod.profileKyleeBodyGradedPeekPlate(clean, matte, W, H));
      }

      const avg = (key) => {
        const nested = key.includes(".");
        if (!nested) {
          return samples.reduce((s, x) => s + x[key], 0) / reps;
        }
        const [a, b] = key.split(".");
        return samples.reduce((s, x) => s + x[a][b], 0) / reps;
      };

      return {
        frost: `${W}x${H}`,
        reps,
        totalMs: avg("totalMs"),
        buildKyleePeekPlateMs: avg("buildKyleePeekPlateMs"),
        breakdown: {
          drawSourceMs: avg("drawSourceMs"),
          getImageDataMs: avg("getImageDataMs"),
          matteAlphaMs: avg("matteAlphaMs"),
          scenePaletteMs: avg("scenePaletteMs"),
          gradeTotalMs: avg("gradeTotalMs"),
          putImageDataMs: avg("putImageDataMs"),
          grade: {
            snapshotMs: avg("grade.snapshotMs"),
            downsampleMs: avg("grade.downsampleMs"),
            classifySmallMs: avg("grade.classifySmallMs"),
            classifyUpsampleMs: avg("grade.classifyUpsampleMs"),
            boxMasksMs: avg("grade.boxMasksMs"),
            coralTargetsMs: avg("grade.coralTargetsMs"),
            hsvSmallMs: avg("grade.hsvSmallMs"),
            paintFalloffMs: avg("grade.paintFalloffMs"),
            paintBlendMs: avg("grade.paintBlendMs"),
          },
        },
        lastSample: samples[samples.length - 1],
      };
    },
    { bundleCode: bundle, srcB64, matteB64, W, H }
  );

  await browser.close();
  console.log(JSON.stringify(result, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});