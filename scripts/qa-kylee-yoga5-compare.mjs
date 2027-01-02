/**
 * Compare Yoga 5 back lab plates to approved stills (RGBA matte alpha).
 * node scripts/qa-kylee-yoga5-compare.mjs
 */
import { chromium } from "playwright";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const bundle = readFileSync(
  path.join(root, "../.tmp/qa/kylee-frost-look-bundle.js"),
  "utf8"
);

const SRC = "/Users/treybradley/Desktop/mova-kylee-frost-stills-990f/.tmp/kylee-stills-work/kylee-yoga-5-back_src.jpg";
const SRC_FALLBACK =
  "/Users/treybradley/Desktop/mova-kylee-frost-stills-990f/.tmp/kylee-frost-stills/outdoor_kylee-yoga-5-back_source-crest.jpg";
const MATTE = "/tmp/kylee-lab-look-qa/yoga5-rgba-matte.png";
const REF_DIR =
  "/Users/treybradley/Desktop/mova-kylee-frost-stills-990f/.tmp/kylee-frost-stills";
const OUT = path.join(root, "../.tmp/qa/yoga5-lab-plates");

const REF_FILES = {
  ref_ascii_graded: "outdoor_kylee-yoga-5-back_ascii-graded.jpg",
  ref_bands: "outdoor_kylee-yoga-5-back_color-bands.jpg",
  ref_graded_ghosts: "outdoor_kylee-yoga-5-back_graded-ghosts.jpg",
  ref_ascii_natural: "outdoor_kylee-yoga-5-back_ascii-natural.jpg",
};

function loadOr(pathA, pathB) {
  try {
    return readFileSync(pathA);
  } catch {
    return readFileSync(pathB);
  }
}

mkdirSync(OUT, { recursive: true });
const srcBytes = loadOr(SRC, SRC_FALLBACK);
const matteBytes = readFileSync(MATTE);
const refB64 = Object.fromEntries(
  Object.entries(REF_FILES).map(([k, f]) => [
    k,
    readFileSync(path.join(REF_DIR, f)).toString("base64"),
  ])
);

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto("about:blank");

  const result = await page.evaluate(
    async ({ bundleCode, srcB64, matteB64, refB64 }) => {
      const blob = new Blob([bundleCode], { type: "text/javascript" });
      const mod = await import(URL.createObjectURL(blob));

      const loadImage = (b64) =>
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

      const loadJpegB64 = (b64) =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = `data:image/jpeg;base64,${b64}`;
        });

      const srcImg = await loadImage(srcB64);
      const matteImg = await loadPng(matteB64);
      const w = srcImg.naturalWidth;
      const h = srcImg.naturalHeight;

      const srcC = document.createElement("canvas");
      srcC.width = w;
      srcC.height = h;
      srcC.getContext("2d").drawImage(srcImg, 0, 0);
      const matteC = document.createElement("canvas");
      matteC.width = w;
      matteC.height = h;
      matteC.getContext("2d").drawImage(matteImg, 0, 0, w, h);

      const stats = (canvas, alpha) => {
        const d = canvas.getContext("2d").getImageData(0, 0, w, h).data;
        let sr = 0,
          sg = 0,
          sb = 0,
          n = 0,
          warm = 0,
          cool = 0;
        for (let i = 0; i < w * h; i++) {
          if (alpha[i] <= 0.5) continue;
          const p = i * 4;
          const r = d[p];
          const g = d[p + 1];
          const b = d[p + 2];
          sr += r;
          sg += g;
          sb += b;
          n++;
          if (r > b + 4) warm++;
          if (b > r + 4) cool++;
        }
        return {
          mean: [sr / n, sg / n, sb / n],
          warm: warm / n,
          cool: cool / n,
          n,
        };
      };

      const bgStats = (canvas, alpha) => {
        const d = canvas.getContext("2d").getImageData(0, 0, w, h).data;
        let sr = 0,
          sg = 0,
          sb = 0,
          n = 0;
        for (let i = 0; i < w * h; i++) {
          if (alpha[i] >= 0.12) continue;
          const p = i * 4;
          sr += d[p];
          sg += d[p + 1];
          sb += d[p + 2];
          n++;
        }
        return n ? [sr / n, sg / n, sb / n] : null;
      };

      const alphaFromMatte = () => {
        const md = matteC.getContext("2d").getImageData(0, 0, w, h).data;
        const a = new Float32Array(w * h);
        for (let i = 0; i < w * h; i++) a[i] = md[i * 4 + 3] / 255;
        return a;
      };
      const alpha = alphaFromMatte();

      const plates = {};
      const bench = (name, fn) => {
        const t0 = performance.now();
        const c = fn();
        const ms = performance.now() - t0;
        return { canvas: c, ms };
      };

      const graded = bench("body_graded", () =>
        mod.buildKyleePeekPlate(srcC, matteC, "body_graded", w, h)
      );
      const asciiBg = bench("ascii_bg", () => mod.renderAsciiBackground(srcC, w, h));
      const asciiGraded = bench("ascii_graded", () =>
        mod.buildKyleePeekPlate(srcC, matteC, "ascii_graded", w, h)
      );
      const bandsGraded = bench("bands_graded", () =>
        mod.buildKyleePeekPlate(srcC, matteC, "color_bands_graded", w, h)
      );

      plates.body_graded = stats(graded.canvas, alpha);
      plates.body_graded.ms = graded.ms;
      plates.ascii_graded = stats(asciiGraded.canvas, alpha);
      plates.ascii_graded.ms = asciiGraded.ms;
      plates.bands_graded = stats(bandsGraded.canvas, alpha);
      plates.bands_graded.ms = bandsGraded.ms;
      plates.ascii_bg = { bg: bgStats(asciiBg.canvas, alpha), ms: asciiBg.ms };

      const sourceBody = stats(srcC, alpha);
      sourceBody.ms = null;

      const refs = {};
      for (const [key, b64] of Object.entries(refB64)) {
        const img = await loadJpegB64(b64);
        const c = document.createElement("canvas");
        c.width = w;
        c.height = h;
        c.getContext("2d").drawImage(img, 0, 0, w, h);
        refs[key] = { body: stats(c, alpha), bg: bgStats(c, alpha) };
      }

      const toB64 = (canvas) => canvas.toDataURL("image/jpeg", 0.92).split(",")[1];

      return {
        w,
        h,
        sourceBody,
        plates,
        refs,
        images: {
          body_graded: toB64(graded.canvas),
          ascii_graded: toB64(asciiGraded.canvas),
          bands_graded: toB64(bandsGraded.canvas),
          ascii_bg: toB64(asciiBg.canvas),
        },
      };
    },
    {
      bundleCode: bundle,
      srcB64: srcBytes.toString("base64"),
      matteB64: matteBytes.toString("base64"),
      refB64,
    }
  );

  await browser.close();

  for (const [k, b64] of Object.entries(result.images)) {
    writeFileSync(path.join(OUT, `${k}.jpg`), Buffer.from(b64, "base64"));
  }

  const round3 = (x) => Math.round(x * 1000) / 1000;
  const fmtMean = (m) => m?.map((v) => round3(v));
  const report = {
    dimensions: `${result.w}x${result.h}`,
    sourceBody: {
      mean: fmtMean(result.sourceBody.mean),
      warm: round3(result.sourceBody.warm),
      cool: round3(result.sourceBody.cool),
    },
    lab: Object.fromEntries(
      Object.entries(result.plates).map(([k, v]) => {
        if (v.bg) {
          return [k, { bg: fmtMean(v.bg), ms: v.ms != null ? round3(v.ms) : undefined }];
        }
        return [
          k,
          {
            mean: fmtMean(v.mean),
            warm: round3(v.warm),
            cool: round3(v.cool),
            ms: v.ms != null ? round3(v.ms) : undefined,
          },
        ];
      })
    ),
    approved: Object.fromEntries(
      Object.entries(result.refs).map(([k, v]) => [
        k,
        v.error
          ? v
          : {
              body: {
                mean: fmtMean(v.body.mean),
                warm: round3(v.body.warm),
                cool: round3(v.body.cool),
              },
              bg: fmtMean(v.bg),
            },
      ])
    ),
    outDir: OUT,
  };

  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});