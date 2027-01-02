/**
 * Kylee frost look — live port of scripts/kylee-frost-stills/render_stills.py
 * and render_peek.py pairing rules. Luminance-preserving body grade; scene
 * ASCII and color-band plates; no frost "warm" wash for the body.
 */

import { defaultOverlayLayer } from "./defaults";
import type { FrostKnobs, FrostSource } from "./types";
import { FROST_H, FROST_W } from "./types";

const ASCII_RAMP = " .:-=+*#%@";
const ASCII_CELL = 12;
/** Classify/grade on a shorter buffer, then upsample onto the person matte (keeps full-res palette). */
const KYLEE_GRADE_MAX_H = 480;

const STYLIZED_BACKGROUNDS = new Set(["ascii", "bands"]);

export type FrostBackgroundFamily = "scene" | "ascii" | "bands";

export function frostBackgroundFamily(source: FrostSource): FrostBackgroundFamily {
  switch (source) {
    case "ascii":
    case "ascii_graded":
      return "ascii";
    case "color_bands":
    case "color_bands_graded":
      return "bands";
    default:
      return "scene";
  }
}

/** Refuse stylized peek on matching stylized frost (scene-on-scene allowed). */
export function assertBackgroundPairing(peek: FrostSource, behind: FrostSource): void {
  const peekFamily = frostBackgroundFamily(peek);
  const behindFamily = frostBackgroundFamily(behind);
  if (
    STYLIZED_BACKGROUNDS.has(peekFamily) &&
    peekFamily === behindFamily
  ) {
    throw new Error(
      `stylized peek ${peek} cannot sit on matching frost ${behind}`
    );
  }
}

export function isValidBackgroundPairing(
  peek: FrostSource,
  behind: FrostSource
): boolean {
  try {
    assertBackgroundPairing(peek, behind);
    return true;
  } catch {
    return false;
  }
}

export function isKyleeBehindPlate(source: FrostSource): boolean {
  return (
    source === "ascii" ||
    source === "color_bands" ||
    source === "scene"
  );
}

/** Approved stills keep ASCII / band fields sharp (no frost blur on those plates). */
export function isSharpStylizedBehind(source: FrostSource): boolean {
  return source === "ascii" || source === "color_bands";
}

export function isKyleePeekPlate(source: FrostSource): boolean {
  return (
    source === "body_graded" ||
    source === "ascii" ||
    source === "ascii_graded" ||
    source === "color_bands" ||
    source === "color_bands_graded" ||
    source === "scene"
  );
}

export function kyleeFrostSurfaceForBehind(
  family: FrostBackgroundFamily,
  surface: FrostKnobs["surface"]
): FrostKnobs["surface"] {
  if (family === "ascii") {
    return { ...surface, blur: 5.5, grain: 3, mono: false, desat: 0 };
  }
  if (family === "bands") {
    return { ...surface, blur: 8, grain: 4, mono: false, desat: 0 };
  }
  return surface;
}

// --- image helpers ---

function clamp(n: number, a: number, b: number) {
  return Math.max(a, Math.min(b, n));
}

function luminance(r: number, g: number, b: number) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/** Same result as sorting and taking index floor(n/2), for 8-bit channel samples. */
function medianPickUint8(arr: number[]): number {
  if (!arr.length) return 0;
  const target = Math.floor(arr.length / 2);
  const hist = new Int32Array(256);
  for (const v of arr) hist[v & 255]++;
  let seen = 0;
  for (let i = 0; i < 256; i++) {
    seen += hist[i]!;
    if (seen > target) return i;
  }
  return 0;
}

function drawSourceToCanvas(
  source: CanvasImageSource,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, w, h);
  return c;
}

function isSized2dCanvas(
  src: CanvasImageSource,
  w: number,
  h: number
): src is HTMLCanvasElement & { width: number; height: number } {
  const c = src as {
    width?: number;
    height?: number;
    getContext?: (id: string) => unknown;
  };
  return (
    typeof c.getContext === "function" &&
    c.width === w &&
    c.height === h
  );
}

function alphaGridFromMatte(
  matte: CanvasImageSource | null | undefined,
  w: number,
  h: number
): Float32Array | null {
  if (!matte) return null;
  let img: ImageData;
  if (isSized2dCanvas(matte, w, h)) {
    img = matte.getContext("2d")!.getImageData(0, 0, w, h);
  } else {
    const c = drawSourceToCanvas(matte, w, h);
    img = c.getContext("2d")!.getImageData(0, 0, w, h);
  }
  const d = img.data;
  const a = new Float32Array(w * h);
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    a[p] = d[i + 3]! / 255;
  }
  return a;
}

type ScenePalette = {
  sky: [number, number, number];
  sea: [number, number, number];
  wall: [number, number, number];
  ground: [number, number, number];
  cloth: [number, number, number];
  coral: [number, number, number];
  bands: [number, number, number][];
};

function sliceMedians(
  data: Uint8ClampedArray,
  alpha: Float32Array | null,
  w: number,
  h: number,
  slices = 16
): [number, number, number][] {
  const bands: [number, number, number][] = [];
  for (let i = 0; i < slices; i++) {
    const y0 = Math.floor((h * i) / slices);
    const y1 = Math.floor((h * (i + 1)) / slices);
    const rs: number[] = [];
    const gs: number[] = [];
    const bs: number[] = [];
    const allR: number[] = [];
    const allG: number[] = [];
    const allB: number[] = [];
    const yStep = h >= 1200 ? 2 : 1;
    const xStep = w >= 900 ? 2 : 1;
    for (let y = y0; y < y1; y += yStep) {
      for (let x = 0; x < w; x += xStep) {
        const p = (y * w + x) * 4;
        const r = data[p]!;
        const g = data[p + 1]!;
        const b = data[p + 2]!;
        allR.push(r);
        allG.push(g);
        allB.push(b);
        const af = alpha ? alpha[y * w + x]! : 0;
        if (af < 0.12) {
          rs.push(r);
          gs.push(g);
          bs.push(b);
        }
      }
    }
    const pick = (arr: number[]) => medianPickUint8(arr);
    if (rs.length) {
      bands.push([pick(rs), pick(gs), pick(bs)]);
    } else {
      bands.push([pick(allR), pick(allG), pick(allB)]);
    }
  }
  return bands;
}

function isBlue(color: [number, number, number]) {
  const [r, , b] = color;
  return b > r + 12;
}

function lumaColor(color: [number, number, number]) {
  return luminance(color[0], color[1], color[2]);
}

export function scenePaletteFromImageData(
  data: Uint8ClampedArray,
  alpha: Float32Array | null,
  w: number,
  h: number
): ScenePalette {
  const bands = sliceMedians(data, alpha, w, h, 16);
  const sky = meanColors(bands.slice(0, 4));
  let seaIdx: number | null = null;
  let seaScore = -1e9;
  for (let i = 6; i < 12; i++) {
    const color = bands[i]!;
    if (!isBlue(color)) continue;
    const score = color[2] - color[0] - 0.35 * lumaColor(color);
    if (score > seaScore) {
      seaScore = score;
      seaIdx = i;
    }
  }
  const sea = seaIdx !== null ? bands[seaIdx]! : bands[8]!;
  let wall: [number, number, number] | null = null;
  const start = seaIdx !== null ? seaIdx + 1 : 10;
  for (let i = start; i < bands.length; i++) {
    const color = bands[i]!;
    if (lumaColor(color) > 168 && !isBlue(color)) {
      wall = color;
      break;
    }
  }
  if (!wall) wall = bands[Math.min(bands.length - 2, start + 1)]!;
  let ground = bands[bands.length - 1]!;
  for (let i = bands.length - 1; i >= Math.max(0, bands.length - 4); i--) {
    if (lumaColor(bands[i]!) > 160) {
      ground = bands[i]!;
      break;
    }
  }
  const clothSrc = isBlue(sea) ? sea : sky;
  const cloth: [number, number, number] = [
    clamp(0.45 * sky[0] + 0.55 * clothSrc[0] * 0.82, 0, 255),
    clamp(0.45 * sky[1] + 0.55 * clothSrc[1] * 0.98, 0, 255),
    clamp(0.45 * sky[2] + 0.55 * clothSrc[2] * 1.12, 0, 255),
  ];
  const coral: [number, number, number] = [
    0.72 * 214 + 0.28 * wall[0],
    0.72 * 112 + 0.28 * wall[1],
    0.72 * 92 + 0.28 * wall[2],
  ];
  return {
    sky,
    sea,
    wall,
    ground,
    cloth,
    coral,
    bands: [sky, sea, wall, ground],
  };
}

function meanColors(colors: [number, number, number][]): [number, number, number] {
  let r = 0,
    g = 0,
    b = 0;
  for (const c of colors) {
    r += c[0];
    g += c[1];
    b += c[2];
  }
  const n = Math.max(1, colors.length);
  return [r / n, g / n, b / n];
}

// OpenCV-style HSV (H 0–179, S/V 0–255)
function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const d = mx - mn;
  let h = 0;
  const s = mx === 0 ? 0 : (d / mx) * 255;
  const v = mx * 255;
  if (d !== 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 30) % 180;
    if (h < 0) h += 180;
  }
  return [h, s, v];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  h = ((h % 180) + 180) % 180;
  s = clamp(s, 0, 255) / 255;
  v = clamp(v, 0, 255) / 255;
  const c = v * s;
  const x = c * (1 - Math.abs(((h / 30) % 2) - 1));
  const m = v - c;
  let rp = 0,
    gp = 0,
    bp = 0;
  const hi = Math.floor(h / 30);
  switch (hi) {
    case 0:
      rp = c;
      gp = x;
      break;
    case 1:
      rp = x;
      gp = c;
      break;
    case 2:
      gp = c;
      bp = x;
      break;
    case 3:
      gp = x;
      bp = c;
      break;
    case 4:
      rp = x;
      bp = c;
      break;
    default:
      rp = c;
      bp = x;
      break;
  }
  return [
    Math.round((rp + m) * 255),
    Math.round((gp + m) * 255),
    Math.round((bp + m) * 255),
  ];
}

type RegionBox = { x0: number; y0: number; x1: number; y1: number };

function regionForMask(mask: Uint8Array, w: number, h: number, pad: number): RegionBox {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  }
  if (x1 < 0) return { x0: 0, y0: 0, x1: w - 1, y1: h - 1 };
  return {
    x0: Math.max(0, x0 - pad),
    y0: Math.max(0, y0 - pad),
    x1: Math.min(w - 1, x1 + pad),
    y1: Math.min(h - 1, y1 + pad),
  };
}

let growFrontierA: Int32Array | null = null;
let growFrontierB: Int32Array | null = null;

/** cv2.dilate(seed) & allow — matches render_stills.grow(). */
function growMask(
  seed: Uint8Array,
  allow: Uint8Array,
  w: number,
  h: number,
  iters: number,
  box: RegionBox
): Uint8Array {
  const cur = new Uint8Array(w * h);
  const maxN = w * h;
  if (!growFrontierA || !growFrontierB || growFrontierA.length < maxN) {
    growFrontierA = new Int32Array(maxN);
    growFrontierB = new Int32Array(maxN);
  }
  let curF: Int32Array = growFrontierA;
  let nextF: Int32Array = growFrontierB;
  let curLen = 0;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = y * w + x;
      if (!seed[i]) continue;
      cur[i] = 1;
      curF[curLen++] = i;
    }
  }
  for (let t = 0; t < iters; t++) {
    let nextLen = 0;
    for (let fi = 0; fi < curLen; fi++) {
      const i = curF[fi]!;
      const y = (i / w) | 0;
      const x = i % w;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dy && !dx) continue;
          const yy = y + dy;
          const xx = x + dx;
          if (
            yy < box.y0 ||
            yy > box.y1 ||
            xx < box.x0 ||
            xx > box.x1 ||
            yy < 0 ||
            yy >= h ||
            xx < 0 ||
            xx >= w
          ) {
            continue;
          }
          const j = yy * w + xx;
          if (allow[j] && !cur[j]) {
            cur[j] = 1;
            nextF[nextLen++] = j;
          }
        }
      }
    }
    if (!nextLen) break;
    const swap = curF;
    curF = nextF;
    nextF = swap;
    curLen = nextLen;
  }
  return cur;
}

function dilateBox5(mask: Uint8Array, w: number, h: number, box: RegionBox): Uint8Array {
  const out = new Uint8Array(w * h);
  const r = 2;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      let on = false;
      for (let dy = -r; dy <= r && !on; dy++) {
        for (let dx = -r; dx <= r && !on; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
          if (mask[yy * w + xx]) on = true;
        }
      }
      if (on) out[y * w + x] = 1;
    }
  }
  return out;
}

function erodeBox5(mask: Uint8Array, w: number, h: number, box: RegionBox): Uint8Array {
  const out = new Uint8Array(w * h);
  const r = 2;
  for (let y = box.y0; y <= box.y1; y++) {
    for (let x = box.x0; x <= box.x1; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let ok = true;
      for (let dy = -r; dy <= r && ok; dy++) {
        for (let dx = -r; dx <= r && ok; dx++) {
          const yy = y + dy;
          const xx = x + dx;
          if (yy < 0 || yy >= h || xx < 0 || xx >= w) {
            ok = false;
            continue;
          }
          if (!mask[yy * w + xx]) ok = false;
        }
      }
      if (ok) out[i] = 1;
    }
  }
  return out;
}

function morphClose5(mask: Uint8Array, w: number, h: number, box: RegionBox): Uint8Array {
  return erodeBox5(dilateBox5(mask, w, h, box), w, h, box);
}

function dropSmallComponents(mask: Uint8Array, w: number, h: number, minArea: number) {
  const labels = new Int32Array(w * h).fill(-1);
  let next = 0;
  const areas: number[] = [];
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
    [-1, -1],
    [-1, 1],
    [1, -1],
    [1, 1],
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i] || labels[i]! >= 0) continue;
      const id = next++;
      let area = 0;
      const stack = [i];
      labels[i] = id;
      while (stack.length) {
        const p = stack.pop()!;
        area++;
        const py = Math.floor(p / w);
        const px = p % w;
        for (const [dy, dx] of dirs) {
          const yy = py + dy;
          const xx = px + dx;
          if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
          const j = yy * w + xx;
          if (!mask[j] || labels[j]! >= 0) continue;
          labels[j] = id;
          stack.push(j);
        }
      }
      areas[id] = area;
    }
  }
  for (let i = 0; i < w * h; i++) {
    if (labels[i]! < 0 || areas[labels[i]!]! >= minArea) continue;
    mask[i] = 0;
  }
}

function rgbYCrcb(r: number, g: number, b: number) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cr = (r - y) * 0.713 + 128;
  return { y, cr };
}

let blurKernel: Float32Array | null = null;
let blurTmpA: Float32Array | null = null;
let blurTmpB: Float32Array | null = null;

function gaussianKernel1d(sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 3));
  const k = new Float32Array(radius * 2 + 1);
  let sum = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k[i + radius] = v;
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i]! /= sum;
  return k;
}

function ensureBlurBuffers(n: number, sigma = 1.1) {
  if (!blurKernel) blurKernel = gaussianKernel1d(sigma);
  if (!blurTmpA || blurTmpA.length !== n) {
    blurTmpA = new Float32Array(n);
    blurTmpB = new Float32Array(n);
  }
}

/** cv2.GaussianBlur(mask, (0,0), 1.1) — separable, no canvas readback. */
function gaussianBlurFloat(
  src: Float32Array,
  w: number,
  h: number,
  sigma = 1.1
): Float32Array {
  const n = w * h;
  ensureBlurBuffers(n, sigma);
  const k = blurKernel!;
  const r = (k.length - 1) >> 1;
  const tmp = blurTmpA!;
  const out = blurTmpB!;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let ki = 0; ki < k.length; ki++) {
        const xx = clamp(x + ki - r, 0, w - 1);
        v += src[row + xx]! * k[ki]!;
      }
      tmp[row + x] = v;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let ki = 0; ki < k.length; ki++) {
        const yy = clamp(y + ki - r, 0, h - 1);
        v += tmp[yy * w + x]! * k[ki]!;
      }
      out[y * w + x] = v;
    }
  }
  return out;
}

function softenMaskInRegion(
  mask: Float32Array,
  w: number,
  h: number,
  box: RegionBox,
  pad = 6
): Float32Array {
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(w - 1, box.x1 + pad);
  const y1 = Math.min(h - 1, box.y1 + pad);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const sub = new Float32Array(bw * bh);
  for (let y = y0; y <= y1; y++) {
    const dstRow = (y - y0) * bw;
    const srcRow = y * w;
    for (let x = x0; x <= x1; x++) {
      sub[dstRow + (x - x0)] = mask[srcRow + x]!;
    }
  }
  const blurred = gaussianBlurFloat(sub, bw, bh, 1.1);
  const result = new Float32Array(w * h);
  result.set(mask);
  for (let y = y0; y <= y1; y++) {
    const srcRow = (y - y0) * bw;
    const dstRow = y * w;
    for (let x = x0; x <= x1; x++) {
      result[dstRow + x] = clamp(blurred[srcRow + (x - x0)]!, 0, 1);
    }
  }
  return result;
}

function boolFromAlpha(alpha: Float32Array, w: number, h: number, thresh: number) {
  const out = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = alpha[i]! > thresh ? 1 : 0;
  return out;
}

function classifyRegions(
  data: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number
): { skin: Float32Array; cloth: Float32Array; hair: Float32Array } {
  const person = boolFromAlpha(alpha, w, h, 0.28);
  const box = regionForMask(person, w, h, 22);
  const hsvS = new Float32Array(w * h);
  const hsvV = new Float32Array(w * h);
  const crMap = new Float32Array(w * h);
  const rMap = new Float32Array(w * h);
  const bMap = new Float32Array(w * h);

  let yTop = h;
  let yBot = 0;
  const blueSeed = new Uint8Array(w * h);
  const paleSeed = new Uint8Array(w * h);
  const darkMass = new Uint8Array(w * h);
  const blueAllow = new Uint8Array(w * h);
  const paleAllow = new Uint8Array(w * h);
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const i = row + x;
      if (!person[i]) continue;
      yTop = Math.min(yTop, y);
      yBot = Math.max(yBot, y);
      const p = i * 4;
      const r = data[p]!;
      const g = data[p + 1]!;
      const b = data[p + 2]!;
      rMap[i] = r;
      bMap[i] = b;
      const [, s, v] = rgbToHsv(r, g, b);
      hsvS[i] = s;
      hsvV[i] = v;
      const cr = rgbYCrcb(r, g, b).cr;
      crMap[i] = cr;
      if (b > r + 16 && cr < 130 && s > 36) blueSeed[i] = 1;
      if (v > 146 && s < 50 && cr < 141) paleSeed[i] = 1;
      if (v < 58) darkMass[i] = 1;
      if (b > r + 10 && cr < 132 && s > 28) blueAllow[i] = 1;
      if (v > 112 && s < 68 && cr < 144) paleAllow[i] = 1;
    }
  }
  const bodyH = Math.max(1, yBot - yTop);
  const blueKit = growMask(blueSeed, blueAllow, w, h, 10, box);
  const paleKit = growMask(paleSeed, paleAllow, w, h, 20, box);

  const lower = new Uint8Array(w * h);
  const upper = new Uint8Array(w * h);
  const headZone = new Uint8Array(w * h);
  const lowerY = yTop + Math.floor(0.62 * bodyH);
  const upperY = yTop + Math.floor(0.38 * bodyH);
  let darkLower = 0;
  let darkUpper = 0;
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const i = row + x;
      if (y >= lowerY) lower[i] = 1;
      if (y <= upperY) upper[i] = 1;
      if (darkMass[i] && lower[i]) darkLower++;
      if (darkMass[i] && upper[i]) darkUpper++;
    }
  }
  const inverted = darkLower >= darkUpper;
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const i = row + x;
      headZone[i] = inverted ? lower[i]! : upper[i]!;
    }
  }

  const hairSeed = new Uint8Array(w * h);
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const i = row + x;
      if (darkMass[i] && headZone[i]) hairSeed[i] = 1;
    }
  }
  const hairAllow = new Uint8Array(w * h);
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const i = row + x;
      if (!person[i] || !headZone[i]) continue;
      if (hsvV[i]! < 64 && crMap[i]! < 131) hairAllow[i] = 1;
    }
  }
  const hairMask = growMask(hairSeed, hairAllow, w, h, 12, box);

  const extremity = new Uint8Array(w * h);
  const topExt = yTop + Math.floor(0.16 * bodyH);
  const botExt = yTop + Math.floor(0.78 * bodyH);
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      if (y <= topExt || y >= botExt) extremity[row + x] = 1;
    }
  }

  const darkSeed = new Uint8Array(w * h);
  const darkAllow = new Uint8Array(w * h);
  for (let y = box.y0; y <= box.y1; y++) {
    const row = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const i = row + x;
      if (darkMass[i] && !hairMask[i] && !extremity[i]) darkSeed[i] = 1;
      if (person[i] && hsvV[i]! < 70 && !hairMask[i] && !extremity[i]) darkAllow[i] = 1;
    }
  }
  const darkKit = growMask(darkSeed, darkAllow, w, h, 8, box);

  const kitPre = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (
      person[i] &&
      (blueKit[i] || paleKit[i] || darkKit[i]) &&
      !hairMask[i] &&
      !extremity[i]
    ) {
      kitPre[i] = 1;
    }
  }
  let kitClosed = morphClose5(kitPre, w, h, box);
  const kit = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    kit[i] =
      kitClosed[i] && person[i] && !hairMask[i] && !extremity[i] ? 1 : 0;
  }

  const skinPre = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (person[i] && !kit[i] && !hairMask[i]) skinPre[i] = 1;
  }
  const skinClosed = morphClose5(skinPre, w, h, box);
  dropSmallComponents(skinClosed, w, h, 16);
  const skinBool = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    skinBool[i] =
      skinClosed[i] && person[i] && !hairMask[i] && !kit[i] ? 1 : 0;
  }

  const skin = new Float32Array(w * h);
  const cloth = new Float32Array(w * h);
  const hair = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (skinBool[i]) skin[i] = 1;
    else if (person[i] && !hairMask[i]) cloth[i] = 1;
    if (hairMask[i]) hair[i] = 1;
  }

  const softenBox = regionForMask(skinBool, w, h, 8);
  return {
    skin: softenMaskInRegion(skin, w, h, softenBox),
    cloth: softenMaskInRegion(cloth, w, h, softenBox),
    hair: softenMaskInRegion(hair, w, h, softenBox),
  };
}

let falloffPaddedMask: Uint8Array | null = null;
let falloffPaddedDist: Float32Array | null = null;
let falloffFallBuf: Float32Array | null = null;

function interiorFalloffBox(
  alpha: Float32Array,
  w: number,
  h: number,
  box: RegionBox
): { fall: Float32Array; bw: number } {
  const pad = 14;
  const x0 = Math.max(0, box.x0 - pad);
  const y0 = Math.max(0, box.y0 - pad);
  const x1 = Math.min(w - 1, box.x1 + pad);
  const y1 = Math.min(h - 1, box.y1 + pad);
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const pn = bw * bh;
  if (!falloffPaddedMask || falloffPaddedMask.length < pn) {
    falloffPaddedMask = new Uint8Array(pn);
    falloffPaddedDist = new Float32Array(pn);
  }
  const mask = falloffPaddedMask;
  const dist = falloffPaddedDist!;
  for (let y = y0; y <= y1; y++) {
    const dstRow = (y - y0) * bw;
    const srcRow = y * w;
    for (let x = x0; x <= x1; x++) {
      mask[dstRow + (x - x0)] = alpha[srcRow + x]! > 0.4 ? 1 : 0;
    }
  }
  for (let i = 0; i < pn; i++) dist[i] = mask[i] ? 9999 : 0;
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const i = y * bw + x;
      if (!mask[i]) continue;
      let d = 0;
      if (x > 0) d = Math.min(d, dist[i - 1]! + 1);
      if (y > 0) d = Math.min(d, dist[i - bw]! + 1);
      dist[i] = Math.min(dist[i]!, d);
    }
  }
  for (let y = bh - 1; y >= 0; y--) {
    for (let x = bw - 1; x >= 0; x--) {
      const i = y * bw + x;
      if (!mask[i]) continue;
      if (x + 1 < bw) dist[i] = Math.min(dist[i]!, dist[i + 1]! + 1);
      if (y + 1 < bh) dist[i] = Math.min(dist[i]!, dist[i + bw]! + 1);
    }
  }
  const pbw = box.x1 - box.x0 + 1;
  const pbh = box.y1 - box.y0 + 1;
  const fn = pbw * pbh;
  if (!falloffFallBuf || falloffFallBuf.length < fn) {
    falloffFallBuf = new Float32Array(fn);
  }
  const fall = falloffFallBuf.subarray(0, fn);
  for (let y = box.y0; y <= box.y1; y++) {
    const srcRow = (y - y0) * bw;
    const ly = (y - box.y0) * pbw;
    const dstRow = y * w;
    for (let x = box.x0; x <= box.x1; x++) {
      const d = dist[srcRow + (x - x0)]!;
      const gi = dstRow + x;
      fall[ly + (x - box.x0)] =
        clamp(d / 12, 0.78, 1) * clamp(alpha[gi]!, 0, 1);
    }
  }
  return { fall, bw: pbw };
}

function fallBoxAt(
  fall: Float32Array,
  bw: number,
  box: RegionBox,
  x: number,
  y: number
) {
  return fall[(y - box.y0) * bw + (x - box.x0)]!;
}

function mod180(v: number) {
  return ((v % 180) + 180) % 180;
}

function shiftHsvAt(
  data: Uint8ClampedArray,
  i: number,
  a: number,
  hue: number,
  satBoost: number
) {
  const p = i * 4;
  let [hh, ss, vv] = rgbToHsv(data[p]!, data[p + 1]!, data[p + 2]!);
  const dh = mod180(hue - hh + 90) - 90;
  hh = mod180(hh + dh * a);
  ss = clamp(ss * (1 - a) + clamp(ss * satBoost, 0, 255) * a, 0, 255);
  const [r, g, b] = hsvToRgb(hh, ss, vv);
  data[p] = r;
  data[p + 1] = g;
  data[p + 2] = b;
}

function shiftHsvSparse(
  data: Uint8ClampedArray,
  indices: number[],
  amounts: Float32Array | number[],
  hue: number,
  satBoost: number
) {
  for (let k = 0; k < indices.length; k++) {
    const a = clamp(amounts[k]!, 0, 1);
    if (a <= 0) continue;
    shiftHsvAt(data, indices[k]!, a, hue, satBoost);
  }
}

function shiftHsvRegion(
  data: Uint8ClampedArray,
  amount: Float32Array,
  hue: number,
  satBoost: number,
  w: number,
  h: number,
  box?: RegionBox,
  indices?: number[]
) {
  if (indices) {
    for (const i of indices) {
      const a = clamp(amount[i]!, 0, 1);
      if (a <= 0) continue;
      shiftHsvAt(data, i, a, hue, satBoost);
    }
    return;
  }
  const x0 = box?.x0 ?? 0;
  const y0 = box?.y0 ?? 0;
  const x1 = box?.x1 ?? w - 1;
  const y1 = box?.y1 ?? h - 1;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      const a = clamp(amount[i]!, 0, 1);
      if (a <= 0) continue;
      shiftHsvAt(data, i, a, hue, satBoost);
    }
  }
}

function recolorKeepLumaAt(
  sr: number,
  sg: number,
  sb: number,
  target: [number, number, number],
  a: number,
  tgtY = Math.max(1, luminance(target[0], target[1], target[2]))
): [number, number, number] {
  if (a <= 0) return [sr, sg, sb];
  const pixY = luminance(sr, sg, sb);
  const paintedR = target[0] * (pixY / tgtY);
  const paintedG = target[1] * (pixY / tgtY);
  const paintedB = target[2] * (pixY / tgtY);
  const mixedR = 0.12 * sr + 0.88 * paintedR;
  const mixedG = 0.12 * sg + 0.88 * paintedG;
  const mixedB = 0.12 * sb + 0.88 * paintedB;
  return [
    clamp(sr * (1 - a) + mixedR * a, 0, 255),
    clamp(sg * (1 - a) + mixedG * a, 0, 255),
    clamp(sb * (1 - a) + mixedB * a, 0, 255),
  ];
}

function recolorKeepLuma(
  data: Uint8ClampedArray,
  target: [number, number, number],
  amount: Float32Array,
  w: number,
  h: number,
  box?: RegionBox,
  indices?: number[]
) {
  if (indices) {
    for (const i of indices) {
      const a = amount[i]!;
      if (a <= 0) continue;
      const p = i * 4;
      const [r, g, b] = recolorKeepLumaAt(
        data[p]!,
        data[p + 1]!,
        data[p + 2]!,
        target,
        a
      );
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
    }
    return;
  }
  const x0 = box?.x0 ?? 0;
  const y0 = box?.y0 ?? 0;
  const x1 = box?.x1 ?? w - 1;
  const y1 = box?.y1 ?? h - 1;
  for (let y = y0; y <= y1; y++) {
    const row = y * w;
    for (let x = x0; x <= x1; x++) {
      const i = row + x;
      const a = amount[i]!;
      if (a <= 0) continue;
      const p = i * 4;
      const [r, g, b] = recolorKeepLumaAt(
        data[p]!,
        data[p + 1]!,
        data[p + 2]!,
        target,
        a
      );
      data[p] = r;
      data[p + 1] = g;
      data[p + 2] = b;
    }
  }
}

function medianFromHist(hist: Int32Array, count: number) {
  if (count <= 0) return 0;
  const mid = Math.floor(count / 2);
  let c = 0;
  for (let v = 0; v < 256; v++) {
    c += hist[v]!;
    if (c > mid) return v;
  }
  return 255;
}

function halfDownsampleRgba(
  src: Uint8ClampedArray,
  w: number,
  h: number
): Uint8ClampedArray {
  const nw = w >> 1;
  const nh = h >> 1;
  const out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const yy = y * 2 + dy;
          const xx = x * 2 + dx;
          if (yy >= h || xx >= w) continue;
          const p = (yy * w + xx) * 4;
          r += src[p]!;
          g += src[p + 1]!;
          b += src[p + 2]!;
          n++;
        }
      }
      if (!n) n = 1;
      const q = (y * nw + x) * 4;
      out[q] = Math.round(r / n);
      out[q + 1] = Math.round(g / n);
      out[q + 2] = Math.round(b / n);
      out[q + 3] = 255;
    }
  }
  return out;
}

function halfDownsampleAlpha(
  src: Float32Array,
  w: number,
  h: number
): Float32Array {
  const nw = w >> 1;
  const nh = h >> 1;
  const out = new Float32Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      let s = 0,
        n = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const yy = y * 2 + dy;
          const xx = x * 2 + dx;
          if (yy >= h || xx >= w) continue;
          s += src[yy * w + xx]!;
          n++;
        }
      }
      out[y * nw + x] = n ? s / n : 0;
    }
  }
  return out;
}

function downsampleForGrade(
  data: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  maxH: number
) {
  let d = data;
  let a = alpha;
  let cw = w;
  let ch = h;
  while (ch > maxH) {
    d = halfDownsampleRgba(d, cw, ch);
    a = halfDownsampleAlpha(a, cw, ch);
    cw >>= 1;
    ch >>= 1;
  }
  return { data: d, alpha: a, w: cw, h: ch };
}

function sampleNearestRgb(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  fx: number,
  fy: number
): [number, number, number] {
  const x = clamp(Math.round(fx), 0, w - 1);
  const y = clamp(Math.round(fy), 0, h - 1);
  const p = (y * w + x) * 4;
  return [src[p]!, src[p + 1]!, src[p + 2]!];
}

function sampleBilinearRgb(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  fx: number,
  fy: number
): [number, number, number] {
  const x0 = clamp(Math.floor(fx), 0, w - 1);
  const y0 = clamp(Math.floor(fy), 0, h - 1);
  const x1 = clamp(x0 + 1, 0, w - 1);
  const y1 = clamp(y0 + 1, 0, h - 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const read = (x: number, y: number) => {
    const p = (y * w + x) * 4;
    return [src[p]!, src[p + 1]!, src[p + 2]!] as const;
  };
  const c00 = read(x0, y0);
  const c10 = read(x1, y0);
  const c01 = read(x0, y1);
  const c11 = read(x1, y1);
  const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
  const r =
    lerp(lerp(c00[0], c10[0], tx), lerp(c01[0], c11[0], tx), ty);
  const g =
    lerp(lerp(c00[1], c10[1], tx), lerp(c01[1], c11[1], tx), ty);
  const b =
    lerp(lerp(c00[2], c10[2], tx), lerp(c01[2], c11[2], tx), ty);
  return [r, g, b];
}

function sampleMaskBilinearFx(
  src: Float32Array,
  sw: number,
  sh: number,
  sx: number,
  sy: number
): number {
  const y0 = clamp(Math.floor(sy), 0, sh - 1);
  const y1 = clamp(y0 + 1, 0, sh - 1);
  const ty = sy - y0;
  const x0 = clamp(Math.floor(sx), 0, sw - 1);
  const x1 = clamp(x0 + 1, 0, sw - 1);
  const tx = sx - x0;
  const v00 = src[y0 * sw + x0]!;
  const v10 = src[y0 * sw + x1]!;
  const v01 = src[y1 * sw + x0]!;
  const v11 = src[y1 * sw + x1]!;
  const top = v00 + (v10 - v00) * tx;
  const bot = v01 + (v11 - v01) * tx;
  return top + (bot - top) * ty;
}

function sampleMaskBilinearAt(
  src: Float32Array,
  sw: number,
  sh: number,
  dw: number,
  dh: number,
  x: number,
  y: number
): number {
  const sy = ((y + 0.5) * sh) / dh - 0.5;
  const sx = ((x + 0.5) * sw) / dw - 0.5;
  return sampleMaskBilinearFx(src, sw, sh, sx, sy);
}

type SmallRegionMasks = {
  skin: Float32Array;
  cloth: Float32Array;
  sw: number;
  sh: number;
};

type MaskSampleGrid = {
  rowSy: Float32Array;
  colSx: Float32Array;
  pbw: number;
  pbh: number;
};

type BoxRegionMasks = {
  skin: Float32Array;
  cloth: Float32Array;
  bw: number;
  bh: number;
};

function regionMasksOnBox(
  skin: Float32Array,
  cloth: Float32Array,
  sw: number,
  sh: number,
  sampleGrid: MaskSampleGrid
): BoxRegionMasks {
  const { rowSy, colSx, pbw, pbh } = sampleGrid;
  const skinBox = new Float32Array(pbw * pbh);
  const clothBox = new Float32Array(pbw * pbh);
  for (let yi = 0; yi < pbh; yi++) {
    const sy = rowSy[yi]!;
    const li = yi * pbw;
    for (let xi = 0; xi < pbw; xi++) {
      const sx = colSx[xi]!;
      const o = li + xi;
      skinBox[o] = sampleMaskBilinearFx(skin, sw, sh, sx, sy);
      clothBox[o] = sampleMaskBilinearFx(cloth, sw, sh, sx, sy);
    }
  }
  return { skin: skinBox, cloth: clothBox, bw: pbw, bh: pbh };
}

function maskSampleGrid(
  personBox: RegionBox,
  sw: number,
  sh: number,
  w: number,
  h: number
): MaskSampleGrid {
  const pbw = personBox.x1 - personBox.x0 + 1;
  const pbh = personBox.y1 - personBox.y0 + 1;
  const rowSy = new Float32Array(pbh);
  const colSx = new Float32Array(pbw);
  for (let yi = 0; yi < pbh; yi++) {
    const y = personBox.y0 + yi;
    rowSy[yi] = ((y + 0.5) * sh) / h - 0.5;
  }
  for (let xi = 0; xi < pbw; xi++) {
    const x = personBox.x0 + xi;
    colSx[xi] = ((x + 0.5) * sw) / w - 0.5;
  }
  return { rowSy, colSx, pbw, pbh };
}

function coralClothTargets(
  data: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  palette: ScenePalette,
  skin: Float32Array | null,
  cloth: Float32Array | null,
  personBox: RegionBox,
  smallMasks?: SmallRegionMasks,
  sampleGrid?: MaskSampleGrid,
  boxMasks?: BoxRegionMasks
): { coral: [number, number, number]; clothTgt: [number, number, number] } {
  const rHist = new Int32Array(256);
  const gHist = new Int32Array(256);
  const bHist = new Int32Array(256);
  const crHist = new Int32Array(256);
  const cgHist = new Int32Array(256);
  const cbHist = new Int32Array(256);
  let skinN = 0;
  let clothN = 0;
  const pbw = personBox.x1 - personBox.x0 + 1;
  const pbh = personBox.y1 - personBox.y0 + 1;
  if (boxMasks) {
    for (let yi = 0; yi < pbh; yi++) {
      const y = personBox.y0 + yi;
      const row = y * w;
      const li = yi * boxMasks.bw;
      for (let xi = 0; xi < pbw; xi++) {
        const x = personBox.x0 + xi;
        const i = row + x;
        const a = alpha[i]!;
        if (a <= 0.5) continue;
        const p = i * 4;
        const sk = boxMasks.skin[li + xi]!;
        if (sk > 0.55) {
          rHist[data[p]!]++;
          gHist[data[p + 1]!]++;
          bHist[data[p + 2]!]++;
          skinN++;
        }
        const cl = boxMasks.cloth[li + xi]!;
        if (cl > 0.55) {
          crHist[data[p]!]++;
          cgHist[data[p + 1]!]++;
          cbHist[data[p + 2]!]++;
          clothN++;
        }
      }
    }
  } else {
    const grid =
      sampleGrid ??
      (smallMasks
        ? maskSampleGrid(personBox, smallMasks.sw, smallMasks.sh, w, h)
        : null);
    const rowSy = grid?.rowSy ?? null;
    const colSx = grid?.colSx ?? null;
    for (let yi = 0; yi < pbh; yi++) {
      const y = personBox.y0 + yi;
      const row = y * w;
      const sy = rowSy ? rowSy[yi]! : 0;
      for (let xi = 0; xi < pbw; xi++) {
        const x = personBox.x0 + xi;
        const i = row + x;
        const a = alpha[i]!;
        if (a <= 0.5) continue;
        const p = i * 4;
        const sk = smallMasks
          ? sampleMaskBilinearFx(
              smallMasks.skin,
              smallMasks.sw,
              smallMasks.sh,
              colSx![xi]!,
              sy
            )
          : skin![i]!;
        if (sk > 0.55) {
          rHist[data[p]!]++;
          gHist[data[p + 1]!]++;
          bHist[data[p + 2]!]++;
          skinN++;
        }
        const cl = smallMasks
          ? sampleMaskBilinearFx(
              smallMasks.cloth,
              smallMasks.sw,
              smallMasks.sh,
              colSx![xi]!,
              sy
            )
          : cloth![i]!;
        if (cl > 0.55) {
          crHist[data[p]!]++;
          cgHist[data[p + 1]!]++;
          cbHist[data[p + 2]!]++;
          clothN++;
        }
      }
    }
  }
  let coral = [...palette.coral] as [number, number, number];
  if (skinN > 40) {
    coral = [
      0.45 * medianFromHist(rHist, skinN) + 0.55 * coral[0],
      0.45 * medianFromHist(gHist, skinN) + 0.55 * coral[1],
      0.45 * medianFromHist(bHist, skinN) + 0.55 * coral[2],
    ];
    coral[0] = Math.min(255, coral[0] * 1.06);
    coral[2] = coral[2] * 0.92;
  }
  let clothTgt = [...palette.cloth] as [number, number, number];
  if (clothN > 40) {
    clothTgt = [
      0.35 * medianFromHist(crHist, clothN) + 0.65 * clothTgt[0],
      0.35 * medianFromHist(cgHist, clothN) + 0.65 * clothTgt[1],
      0.35 * medianFromHist(cbHist, clothN) + 0.65 * clothTgt[2],
    ];
  }
  return { coral, clothTgt };
}

type ClassifyRegions = {
  skin: Float32Array;
  cloth: Float32Array;
  hair: Float32Array;
};

export type GradeBodyProfile = {
  snapshotMs: number;
  downsampleMs: number;
  classifySmallMs: number;
  classifyUpsampleMs: number;
  boxMasksMs: number;
  coralTargetsMs: number;
  hsvSmallMs: number;
  paintFalloffMs: number;
  paintBlendMs: number;
};

function profileTick(t0: number) {
  return typeof performance !== "undefined" ? performance.now() - t0 : 0;
}

export function gradeBodyImageData(
  data: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  palette: ScenePalette,
  profile?: GradeBodyProfile
): void {
  if (h > KYLEE_GRADE_MAX_H) {
    if (profile) profile.snapshotMs = 0;
    let t0 = performance.now();
    const personBool = boolFromAlpha(alpha, w, h, 0.28);
    const personBox = regionForMask(personBool, w, h, 22);
    t0 = performance.now();
    const small = downsampleForGrade(data, alpha, w, h, KYLEE_GRADE_MAX_H);
    if (profile) profile.downsampleMs = profileTick(t0);
    t0 = performance.now();
    const regionsSmall = classifyRegions(
      small.data,
      small.alpha,
      small.w,
      small.h
    );
    if (profile) profile.classifySmallMs = profileTick(t0);
    if (profile) profile.classifyUpsampleMs = 0;
    const sampleGrid = maskSampleGrid(
      personBox,
      small.w,
      small.h,
      w,
      h
    );
    t0 = performance.now();
    const boxMasks = regionMasksOnBox(
      regionsSmall.skin,
      regionsSmall.cloth,
      small.w,
      small.h,
      sampleGrid
    );
    if (profile) profile.boxMasksMs = profileTick(t0);
    t0 = performance.now();
    const { coral, clothTgt } = coralClothTargets(
      data,
      alpha,
      w,
      h,
      palette,
      null,
      null,
      personBox,
      undefined,
      undefined,
      boxMasks
    );
    if (profile) profile.coralTargetsMs = profileTick(t0);
    const pal2: ScenePalette = { ...palette, coral, cloth: clothTgt };
    t0 = performance.now();
    gradeBodyHsvPlate(
      small.data,
      small.alpha,
      small.w,
      small.h,
      pal2,
      regionsSmall,
      true,
      true
    );
    if (profile) profile.hsvSmallMs = profileTick(t0);
    t0 = performance.now();
    gradeBodyPaintBlendFromSmall(
      data,
      data,
      alpha,
      w,
      h,
      small.data,
      small.w,
      small.h,
      personBox,
      coral,
      clothTgt,
      sampleGrid,
      boxMasks,
      profile
    );
    return;
  }
  let t0 = performance.now();
  const orig = new Uint8ClampedArray(data);
  if (profile) profile.snapshotMs = profileTick(t0);
  const graded = gradeBodyHsvPlate(orig, alpha, w, h, palette);
  gradeBodyPaintBlend(
    data,
    orig,
    alpha,
    w,
    h,
    graded,
    undefined,
    undefined,
    undefined,
    palette
  );
}

function gradeBodyHsvPlate(
  source: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  palette: ScenePalette,
  regionsPre?: ClassifyRegions,
  targetsFromPalette = false,
  mutateSource = false
): Uint8ClampedArray {
  const personBool = boolFromAlpha(alpha, w, h, 0.28);
  const personBox = regionForMask(personBool, w, h, 22);
  const { skin, cloth, hair } =
    regionsPre ?? classifyRegions(source, alpha, w, h);
  const { fall, bw } = interiorFalloffBox(alpha, w, h, personBox);
  let coral: [number, number, number];
  let clothTgt: [number, number, number];
  if (targetsFromPalette) {
    coral = [...palette.coral] as [number, number, number];
    clothTgt = [...palette.cloth] as [number, number, number];
  } else {
    const t = coralClothTargets(
      source,
      alpha,
      w,
      h,
      palette,
      skin,
      cloth,
      personBox
    );
    coral = t.coral;
    clothTgt = t.clothTgt;
  }
  const coralHsv = rgbToHsv(coral[0], coral[1], coral[2]);
  const clothHsv = rgbToHsv(clothTgt[0], clothTgt[1], clothTgt[2]);
  const skinHue = coralHsv[1] > 40 ? coralHsv[0] : 8;
  const clothHue =
    clothHsv[0] >= 80 && clothHsv[0] <= 120 ? clothHsv[0] : 96;

  const paintIdx: number[] = [];
  const skinHsvIdx: number[] = [];
  const skinHsvAmt: number[] = [];
  const clothHsvIdx: number[] = [];
  const clothHsvAmt: number[] = [];
  const clothAmtAt: number[] = [];
  for (let y = personBox.y0; y <= personBox.y1; y++) {
    const row = y * w;
    for (let x = personBox.x0; x <= personBox.x1; x++) {
      const i = row + x;
      const f = fallBoxAt(fall, bw, personBox, x, y);
      const sk = skin[i]! * f;
      const cl = cloth[i]! * f;
      if (sk <= 0.01 && cl <= 0.01) continue;
      paintIdx.push(i);
      const ss = sk * 0.96;
      if (ss > 0.01) {
        skinHsvIdx.push(i);
        skinHsvAmt.push(ss);
      }
      const cs = cl * 0.94;
      if (cs > 0.01) {
        clothHsvIdx.push(i);
        clothHsvAmt.push(cs);
        clothAmtAt.push(cl);
      }
    }
  }
  const hairHsvIdx: number[] = [];
  const hairHsvAmt: number[] = [];

  const graded = mutateSource ? source : new Uint8ClampedArray(source);
  shiftHsvSparse(graded, skinHsvIdx, skinHsvAmt, skinHue, 1.68);
  shiftHsvSparse(graded, clothHsvIdx, clothHsvAmt, clothHue, 1.48);
  for (let k = 0; k < clothHsvIdx.length; k++) {
    const i = clothHsvIdx[k]!;
    const clothA = clamp(clothAmtAt[k]! * 0.96, 0, 1);
    if (clothA <= 0) continue;
    const p = i * 4;
    let [hh, ss, vv] = rgbToHsv(graded[p]!, graded[p + 1]!, graded[p + 2]!);
    hh = mod180(hh * (1 - clothA) + clothHue * clothA);
    ss = clamp(ss * (1 - clothA) + Math.max(ss, 108) * clothA, 0, 255);
    const [r, g, b] = hsvToRgb(hh, ss, vv);
    graded[p] = r;
    graded[p + 1] = g;
    graded[p + 2] = b;
  }
  for (const i of paintIdx) {
    const x = i % w;
    const y = (i / w) | 0;
    const hAmt = hair[i]! * fallBoxAt(fall, bw, personBox, x, y) * 0.34;
    if (hAmt <= 0.01) continue;
    hairHsvIdx.push(i);
    hairHsvAmt.push(hAmt);
  }
  shiftHsvSparse(graded, hairHsvIdx, hairHsvAmt, 110, 1.12);
  return graded;
}

function gradeBodyPaintBlendFromSmall(
  out: Uint8ClampedArray,
  orig: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  gradedSmall: Uint8ClampedArray,
  sw: number,
  sh: number,
  personBox: RegionBox,
  coral: [number, number, number],
  clothTgt: [number, number, number],
  sampleGrid: MaskSampleGrid,
  boxMasks: BoxRegionMasks,
  profile?: GradeBodyProfile
): void {
  let t0 = performance.now();
  const { fall } = interiorFalloffBox(alpha, w, h, personBox);
  if (profile) profile.paintFalloffMs = profileTick(t0);
  t0 = performance.now();
  const coralTgtY = Math.max(1, luminance(coral[0], coral[1], coral[2]));
  const clothTgtY = Math.max(
    1,
    luminance(clothTgt[0], clothTgt[1], clothTgt[2])
  );
  const { rowSy, colSx, pbw, pbh } = sampleGrid;
  for (let yi = 0; yi < pbh; yi++) {
    const y = personBox.y0 + yi;
    const sy = rowSy[yi]!;
    const row = y * w;
    const li = yi * boxMasks.bw;
    for (let xi = 0; xi < pbw; xi++) {
      const x = personBox.x0 + xi;
      const i = row + x;
      const f = fall[li + xi]!;
      const sk = boxMasks.skin[li + xi]! * f;
      const cl = boxMasks.cloth[li + xi]! * f;
      if (sk <= 0.01 && cl <= 0.01) continue;
      const person = clamp(alpha[i]!, 0, 1);
      if (person <= 0) continue;
      const sx = colSx[xi]!;
      const [gr, gg, gb] = sampleNearestRgb(gradedSmall, sw, sh, sx, sy);
      const mix = clamp(sk + cl, 0, 1) * 0.52;
      const p = i * 4;
      let [pr, pg, pb] = [
        orig[p]!,
        orig[p + 1]!,
        orig[p + 2]!,
      ] as [number, number, number];
      const skinA = sk * 0.78;
      if (skinA > 0) {
        [pr, pg, pb] = recolorKeepLumaAt(
          pr,
          pg,
          pb,
          coral,
          skinA,
          coralTgtY
        );
      }
      const clothA = cl * 0.68;
      if (clothA > 0) {
        [pr, pg, pb] = recolorKeepLumaAt(
          pr,
          pg,
          pb,
          clothTgt,
          clothA,
          clothTgtY
        );
      }
      const outR = gr * (1 - mix) + pr * mix;
      const outG = gg * (1 - mix) + pg * mix;
      const outB = gb * (1 - mix) + pb * mix;
      out[p] = clamp(out[p]! * (1 - person) + outR * person, 0, 255);
      out[p + 1] = clamp(out[p + 1]! * (1 - person) + outG * person, 0, 255);
      out[p + 2] = clamp(out[p + 2]! * (1 - person) + outB * person, 0, 255);
    }
  }
  if (profile) profile.paintBlendMs = profileTick(t0);
}

function gradeBodyPaintBlend(
  out: Uint8ClampedArray,
  orig: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  graded: Uint8ClampedArray,
  regionsPre?: ClassifyRegions,
  coralPre?: [number, number, number],
  clothPre?: [number, number, number],
  palette?: ScenePalette
): void {
  const personBool = boolFromAlpha(alpha, w, h, 0.28);
  const personBox = regionForMask(personBool, w, h, 22);
  const { skin, cloth } =
    regionsPre ?? classifyRegions(orig, alpha, w, h);
  const { fall, bw } = interiorFalloffBox(alpha, w, h, personBox);
  let coral: [number, number, number];
  let clothTgt: [number, number, number];
  if (coralPre && clothPre) {
    coral = coralPre;
    clothTgt = clothPre;
  } else {
    const t = coralClothTargets(
      orig,
      alpha,
      w,
      h,
      palette!,
      skin,
      cloth,
      personBox
    );
    coral = t.coral;
    clothTgt = t.clothTgt;
  }

  for (let y = personBox.y0; y <= personBox.y1; y++) {
    const row = y * w;
    for (let x = personBox.x0; x <= personBox.x1; x++) {
      const i = row + x;
      const f = fallBoxAt(fall, bw, personBox, x, y);
      const sk = skin[i]! * f;
      const cl = cloth[i]! * f;
      if (sk <= 0.01 && cl <= 0.01) continue;
      const mix = clamp(sk + cl, 0, 1) * 0.52;
      const person = clamp(alpha[i]!, 0, 1);
      if (person <= 0) continue;
      const p = i * 4;
      const gr = graded[p]!;
      const gg = graded[p + 1]!;
      const gb = graded[p + 2]!;
      let [pr, pg, pb] = [
        orig[p]!,
        orig[p + 1]!,
        orig[p + 2]!,
      ] as [number, number, number];
      const skinA = sk * 0.78;
      if (skinA > 0) [pr, pg, pb] = recolorKeepLumaAt(pr, pg, pb, coral, skinA);
      const clothA = cl * 0.68;
      if (clothA > 0) {
        [pr, pg, pb] = recolorKeepLumaAt(pr, pg, pb, clothTgt, clothA);
      }
      const outR = gr * (1 - mix) + pr * mix;
      const outG = gg * (1 - mix) + pg * mix;
      const outB = gb * (1 - mix) + pb * mix;
      out[p] = clamp(out[p]! * (1 - person) + outR * person, 0, 255);
      out[p + 1] = clamp(out[p + 1]! * (1 - person) + outG * person, 0, 255);
      out[p + 2] = clamp(out[p + 2]! * (1 - person) + outB * person, 0, 255);
    }
  }
}

function asciiGlyphRgb(
  cell: Uint8ClampedArray,
  cellW: number,
  cellH: number,
  lum: number
): [number, number, number] {
  let mr = 0,
    mg = 0,
    mb = 0,
    n = 0;
  for (let y = 0; y < cellH; y++) {
    for (let x = 0; x < cellW; x++) {
      const p = (y * cellW + x) * 4;
      mr += cell[p]!;
      mg += cell[p + 1]!;
      mb += cell[p + 2]!;
      n++;
    }
  }
  mr /= n;
  mg /= n;
  mb /= n;
  let [h, s, v] = rgbToHsv(mr, mg, mb);
  if (s < 16) s = Math.min(18, s * 1.08 + 1);
  else s = Math.min(230, s * 1.18 + 4);
  v = clamp(210 + 40 * lum, 210, 248);
  return hsvToRgb(h, s, v);
}

const ASCII_FONT_SIZE = ASCII_CELL - 1;
const glyphMaskCache = new Map<string, Uint8Array>();
let glyphScratchCtx: CanvasRenderingContext2D | null = null;

/** Solid glyph stamps from Menlo stroke+fill (avoids dim stacked canvas AA). */
function glyphMask(ch: string): Uint8Array {
  const cached = glyphMaskCache.get(ch);
  if (cached) return cached;
  if (!glyphScratchCtx) {
    const scratch = document.createElement("canvas");
    scratch.width = ASCII_CELL;
    scratch.height = ASCII_CELL;
    glyphScratchCtx = scratch.getContext("2d")!;
  }
  const ctx = glyphScratchCtx;
  ctx.clearRect(0, 0, ASCII_CELL, ASCII_CELL);
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, ASCII_CELL, ASCII_CELL);
  ctx.fillStyle = "#fff";
  ctx.font = `${ASCII_FONT_SIZE}px Menlo, "Menlo Regular", ui-monospace, monospace`;
  ctx.textBaseline = "top";
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#fff";
  ctx.strokeText(ch, 0, -1);
  ctx.fillText(ch, 0, -1);
  const d = ctx.getImageData(0, 0, ASCII_CELL, ASCII_CELL).data;
  const mask = new Uint8Array(ASCII_CELL * ASCII_CELL);
  for (let i = 0; i < mask.length; i++) {
    const p = i * 4;
    mask[i] = d[p]! + d[p + 1]! + d[p + 2]! > 72 ? 1 : 0;
  }
  glyphMaskCache.set(ch, mask);
  return mask;
}

export function renderAsciiBackground(
  clean: CanvasImageSource,
  w: number,
  h: number
): HTMLCanvasElement {
  const src = drawSourceToCanvas(clean, w, h);
  const full = src.getContext("2d")!.getImageData(0, 0, w, h).data;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const out = ctx.createImageData(w, h);
  const od = out.data;
  for (let i = 0; i < w * h; i++) {
    const p = i * 4;
    od[p] = 4;
    od[p + 1] = 5;
    od[p + 2] = 8;
    od[p + 3] = 255;
  }
  const ramp = ASCII_RAMP;
  const last = ramp.length - 1;
  for (let y0 = 0; y0 < h; y0 += ASCII_CELL) {
    for (let x0 = 0; x0 < w; x0 += ASCII_CELL) {
      const cw = Math.min(ASCII_CELL, w - x0);
      const ch = Math.min(ASCII_CELL, h - y0);
      let sum = 0;
      let cellPixels = 0;
      const cell = new Uint8ClampedArray(cw * ch * 4);
      for (let yy = 0; yy < ch; yy++) {
        const srcRow = (y0 + yy) * w + x0;
        const dstRow = yy * cw;
        for (let xx = 0; xx < cw; xx++) {
          const sp = (srcRow + xx) * 4;
          const dp = (dstRow + xx) * 4;
          cell[dp] = full[sp]!;
          cell[dp + 1] = full[sp + 1]!;
          cell[dp + 2] = full[sp + 2]!;
          cell[dp + 3] = full[sp + 3]!;
          sum +=
            (0.299 * full[sp]! +
              0.587 * full[sp + 1]! +
              0.114 * full[sp + 2]!) /
            255;
          cellPixels++;
        }
      }
      const lum = sum / cellPixels;
      const chIdx = ramp[Math.min(last, Math.floor(lum * last + 0.5))]!;
      if (chIdx === " ") continue;
      const [r, g, b] = asciiGlyphRgb(cell, cw, ch, lum);
      const mask = glyphMask(chIdx);
      for (let yy = 0; yy < ch; yy++) {
        const rowBase = (y0 + yy) * w + x0;
        const maskRow = yy * ASCII_CELL;
        for (let xx = 0; xx < cw; xx++) {
          if (!mask[maskRow + xx]) continue;
          const p = (rowBase + xx) * 4;
          od[p] = r;
          od[p + 1] = g;
          od[p + 2] = b;
        }
      }
    }
  }
  ctx.putImageData(out, 0, 0);
  return c;
}

export function renderColorBandBackground(
  palette: ScenePalette,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  const edges = [0, 0.38, 0.6, 0.8, 1];
  palette.bands.forEach((color, i) => {
    const y0 = Math.floor(h * edges[i]!);
    const y1 = Math.floor(h * edges[i + 1]!);
    ctx.fillStyle = `rgb(${Math.round(color[0])},${Math.round(color[1])},${Math.round(color[2])})`;
    ctx.fillRect(0, y0, w, y1 - y0);
  });
  return c;
}

function hipRow(alpha: Float32Array, w: number, h: number, yTop: number, yBot: number) {
  const bodyH = Math.max(1, yBot - yTop);
  const widths = new Float32Array(h);
  for (let y = yTop; y <= yBot; y++) {
    let c = 0;
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (alpha[row + x]! > 0.45) c++;
    }
    widths[y] = c;
  }
  const widthAt = (frac: number) => {
    const y = clamp(Math.floor(yTop + frac * bodyH), 0, h - 1);
    let s = 0;
    let n = 0;
    for (let yy = Math.max(0, y - 4); yy <= Math.min(h - 1, y + 5); yy++) {
      s += widths[yy]!;
      n++;
    }
    return n ? s / n : 0;
  };
  const inverted = widthAt(0.78) > widthAt(0.1) * 1.15;
  const lo = inverted
    ? yTop + Math.floor(0.34 * bodyH)
    : yTop + Math.floor(0.42 * bodyH);
  const hi = inverted
    ? yTop + Math.floor(0.58 * bodyH)
    : yTop + Math.floor(0.66 * bodyH);
  const fallback = inverted
    ? yTop + Math.floor(0.46 * bodyH)
    : yTop + Math.floor(0.54 * bodyH);
  let best = fallback;
  let bestW = -1;
  for (let y = lo; y < hi; y++) {
    if (widths[y]! > bestW) {
      bestW = widths[y]!;
      best = y;
    }
  }
  return best;
}

export function drawDottedGuidesOnCanvas(
  target: HTMLCanvasElement,
  alpha: Float32Array | null,
  w: number,
  h: number
) {
  if (!alpha) return;
  let xSum = 0;
  let n = 0;
  let yTop = h;
  let yBot = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x]! <= 0.45) continue;
      xSum += x;
      n++;
      if (y < yTop) yTop = y;
      if (y > yBot) yBot = y;
    }
  }
  if (!n) return;
  const cx = Math.round(xSum / n);
  const hipY = hipRow(alpha, w, h, yTop, yBot);
  const ctx = target.getContext("2d")!;
  ctx.fillStyle = "rgb(236,240,244)";
  for (let y = 8; y < h - 8; y += 7) {
    ctx.beginPath();
    ctx.arc(cx, y, 1, 0, Math.PI * 2);
    ctx.fill();
  }
  const span = Math.floor(w * 0.36);
  const x0 = Math.max(8, cx - span);
  const x1 = Math.min(w - 8, cx + span);
  for (let x = x0; x < x1; x += 7) {
    ctx.beginPath();
    ctx.arc(x, hipY, 1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  ctx.arc(cx, hipY, 5, 0, Math.PI * 2);
  ctx.fillStyle = "#fff";
  ctx.fill();
}

function compositeWithMatte(
  bg: HTMLCanvasElement,
  body: HTMLCanvasElement,
  alpha: Float32Array | null,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bg, 0, 0);
  if (!alpha) {
    ctx.drawImage(body, 0, 0);
    return c;
  }
  const comp = ctx.getImageData(0, 0, w, h);
  const bd = body.getContext("2d")!.getImageData(0, 0, w, h).data;
  const od = comp.data;
  for (let i = 0; i < w * h; i++) {
    const a = clamp(alpha[i]!, 0, 1);
    if (a <= 0) continue;
    const p = i * 4;
    const inv = 1 - a;
    od[p] = Math.round(od[p]! * inv + bd[p]! * a);
    od[p + 1] = Math.round(od[p + 1]! * inv + bd[p + 1]! * a);
    od[p + 2] = Math.round(od[p + 2]! * inv + bd[p + 2]! * a);
  }
  ctx.putImageData(comp, 0, 0);
  return c;
}

function sceneContext(
  clean: CanvasImageSource,
  matte: CanvasImageSource | null | undefined,
  w: number,
  h: number
) {
  const src = drawSourceToCanvas(clean, w, h);
  const img = src.getContext("2d")!.getImageData(0, 0, w, h);
  const alpha = alphaGridFromMatte(matte, w, h);
  const palette = scenePaletteFromImageData(img.data, alpha, w, h);
  return { src, img, alpha, palette };
}

export function buildKyleeBehindPlate(
  clean: CanvasImageSource,
  matte: CanvasImageSource | null | undefined,
  source: FrostSource,
  w = FROST_W,
  h = FROST_H
): HTMLCanvasElement {
  if (source === "ascii") {
    return renderAsciiBackground(clean, w, h);
  }
  const { src, alpha, palette } = sceneContext(clean, matte, w, h);
  if (source === "color_bands") {
    const bands = renderColorBandBackground(palette, w, h);
    drawDottedGuidesOnCanvas(bands, alpha, w, h);
    return bands;
  }
  return src;
}

export function buildKyleePeekPlate(
  clean: CanvasImageSource,
  matte: CanvasImageSource | null | undefined,
  source: FrostSource,
  w = FROST_W,
  h = FROST_H
): HTMLCanvasElement {
  const src = drawSourceToCanvas(clean, w, h);
  const ctx = src.getContext("2d")!;
  const img = ctx.getImageData(0, 0, w, h);
  const alpha = alphaGridFromMatte(matte, w, h);
  const palette = scenePaletteFromImageData(img.data, alpha, w, h);

  if (source === "scene" || source === "clean") return src;

  let bodyGraded: HTMLCanvasElement | null = null;
  const gradedBody = () => {
    if (bodyGraded) return bodyGraded;
    const gradedData = new Uint8ClampedArray(img.data);
    if (alpha) gradeBodyImageData(gradedData, alpha, w, h, palette);
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    c.getContext("2d")!.putImageData(
      new ImageData(gradedData, w, h),
      0,
      0
    );
    bodyGraded = c;
    return c;
  };

  if (source === "body_graded") {
    if (alpha) gradeBodyImageData(img.data, alpha, w, h, palette);
    ctx.putImageData(img, 0, 0);
    return src;
  }

  if (source === "ascii") {
    const bg = renderAsciiBackground(clean, w, h);
    return compositeWithMatte(bg, src, alpha, w, h);
  }
  if (source === "ascii_graded") {
    const bg = renderAsciiBackground(clean, w, h);
    return compositeWithMatte(bg, gradedBody(), alpha, w, h);
  }

  if (source === "color_bands" || source === "color_bands_graded") {
    const bg = renderColorBandBackground(palette, w, h);
    const body = source === "color_bands_graded" ? gradedBody() : src;
    const comp = compositeWithMatte(bg, body, alpha, w, h);
    drawDottedGuidesOnCanvas(comp, alpha, w, h);
    return comp;
  }

  return src;
}

/** UI labels for Mova frost-lab source pickers. */
export const MOVA_BEHIND_SOURCE_OPTIONS: { value: FrostSource; label: string }[] =
  [
    { value: "clean", label: "scene (natural)" },
    { value: "ghost", label: "ghost (frame lag / trails)" },
    { value: "ascii", label: "ASCII (scene-sampled)" },
    { value: "color_bands", label: "color bands (scene palette)" },
    { value: "skeleton_anatomy", label: "skeleton (anatomical)" },
  ];

export const MOVA_PEEK_SOURCE_OPTIONS: { value: FrostSource; label: string }[] =
  [
    { value: "clean", label: "scene — natural body" },
    { value: "body_graded", label: "scene — body grade (Kylee)" },
    { value: "ghost", label: "ghost (frame lag / trails)" },
    { value: "ascii", label: "ASCII — natural body" },
    { value: "ascii_graded", label: "ASCII — body grade" },
    { value: "color_bands", label: "color bands — natural body" },
    { value: "color_bands_graded", label: "color bands — body grade" },
    { value: "skeleton_anatomy", label: "skeleton (anatomical)" },
  ];

export type KyleeBodyGradedPeekProfile = {
  totalMs: number;
  drawSourceMs: number;
  getImageDataMs: number;
  matteAlphaMs: number;
  scenePaletteMs: number;
  gradeTotalMs: number;
  putImageDataMs: number;
  grade: GradeBodyProfile;
};

/** QA: step timings for buildKyleePeekPlate(body_graded). */
export function profileKyleeBodyGradedPeekPlate(
  clean: CanvasImageSource,
  matte: CanvasImageSource | null | undefined,
  w = FROST_W,
  h = FROST_H
): KyleeBodyGradedPeekProfile {
  const grade: GradeBodyProfile = {
    snapshotMs: 0,
    downsampleMs: 0,
    classifySmallMs: 0,
    classifyUpsampleMs: 0,
    boxMasksMs: 0,
    coralTargetsMs: 0,
    hsvSmallMs: 0,
    paintFalloffMs: 0,
    paintBlendMs: 0,
  };
  const tAll = performance.now();
  let t0 = performance.now();
  const src = drawSourceToCanvas(clean, w, h);
  const drawSourceMs = profileTick(t0);
  t0 = performance.now();
  const ctx = src.getContext("2d")!;
  const img = ctx.getImageData(0, 0, w, h);
  const getImageDataMs = profileTick(t0);
  t0 = performance.now();
  const alpha = alphaGridFromMatte(matte, w, h);
  const matteAlphaMs = profileTick(t0);
  t0 = performance.now();
  const palette = scenePaletteFromImageData(img.data, alpha, w, h);
  const scenePaletteMs = profileTick(t0);
  t0 = performance.now();
  if (alpha) gradeBodyImageData(img.data, alpha, w, h, palette, grade);
  const gradeTotalMs = profileTick(t0);
  t0 = performance.now();
  ctx.putImageData(img, 0, 0);
  const putImageDataMs = profileTick(t0);
  return {
    totalMs: profileTick(tAll),
    drawSourceMs,
    getImageDataMs,
    matteAlphaMs,
    scenePaletteMs,
    gradeTotalMs,
    putImageDataMs,
    grade,
  };
}

export function kyleeFrostKnobsPatch(): Partial<import("./types").FrostKnobs> {
  const off = defaultOverlayLayer({ enabled: false });
  return {
    behind: { source: "clean", invert: false, color: true },
    peek: {
      source: "body_graded",
      grade: "none",
      gradeStrength: 0,
      enabled: true,
      blur: 0,
      grain: 4,
      bleed: ["bottom"],
      bleedPx: 220,
      xFrac: 0.48,
      yFrac: 0.1,
      wFrac: 0.3,
      hFrac: 0.4,
    },
    surface: { blur: 26, grain: 8, desat: 0, mono: false },
    ghost: {
      lags: [-12, -8, -4, 0],
      spreadPx: 4,
      tintStrength: 0,
      streak: true,
    },
    overlays: {
      behindGlass: off,
      peek: off,
      overGlass: off,
    },
  };
}