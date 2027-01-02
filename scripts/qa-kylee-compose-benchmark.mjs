/**
 * Headless browser benchmark for Kylee compose hot paths (no partner auth).
 * Run: node scripts/qa-kylee-compose-benchmark.mjs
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
const port = process.env.PORT || "3004";
const base = `http://localhost:${port}`;

const html = `<!doctype html><meta charset=utf-8><body><img id=img crossorigin=anonymous>`;

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(`${base}/images/sports/studio.jpg`);
  await page.goto(`${base}/`);
  await page.setContent(html, { url: `${base}/qa-bench` });
  await page.evaluate((src) => {
    const img = document.getElementById("img");
    img.src = src;
    return new Promise((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej(new Error("image load failed"));
    });
  }, `${base}/images/sports/studio.jpg`);

  const timings = await page.evaluate(async ({ bundleCode, W, H }) => {
    const blob = new Blob([bundleCode], { type: "text/javascript" });
    const url = URL.createObjectURL(blob);
    const mod = await import(url);
    URL.revokeObjectURL(url);

    const img = document.getElementById("img");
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

    const matteC = document.createElement("canvas");
    matteC.width = W;
    matteC.height = H;
    const mctx = matteC.getContext("2d");
    mctx.fillStyle = "rgba(255,255,255,0)";
    mctx.fillRect(0, 0, W, H);
    mctx.fillStyle = "rgba(255,255,255,0.92)";
    mctx.beginPath();
    mctx.ellipse(W * 0.5, H * 0.55, W * 0.22, H * 0.35, 0, 0, Math.PI * 2);
    mctx.fill();

  const bench = (name, fn, reps = 5) => {
      const t0 = performance.now();
      for (let i = 0; i < reps; i++) fn();
      return { name, ms: (performance.now() - t0) / reps, reps };
    };

    const clean = c;
    const matte = matteC;
    const ascii = () => mod.renderAsciiBackground(clean, W, H);
    const grade = () => mod.buildKyleePeekPlate(clean, matte, "body_graded", W, H);
    const bands = () => mod.buildKyleePeekPlate(clean, matte, "color_bands_graded", W, H);
    const asciiGraded = () =>
      mod.buildKyleePeekPlate(clean, matte, "ascii_graded", W, H);

    return [
      bench("ascii_background", ascii, 3),
      bench("body_graded_peek_plate", grade, 5),
      bench("color_bands_graded_peek", bands, 5),
      bench("ascii_graded_peek", asciiGraded, 3),
    ];
  }, { bundleCode: bundle, W: 1080, H: 1920 });

  await browser.close();
  console.log(JSON.stringify({ base, timings }, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});