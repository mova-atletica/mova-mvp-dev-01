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

function drawSourceToCanvas(
  source: CanvasImageSource,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(source, 0, 0, w, h);
  return c;
}

function alphaGridFromMatte(
  matte: CanvasImageSource | null | undefined,
  w: number,
  h: number
): Float32Array | null {
  if (!matte) return null;
  const c = drawSourceToCanvas(matte, w, h);
  const img = c.getContext("2d")!.getImageData(0, 0, w, h);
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
    for (let y = y0; y < y1; y++) {
      for (let x = 0; x < w; x++) {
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
    const pick = (arr: number[]) => {
      if (!arr.length) return 0;
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)]!;
    };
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

function dilate3(mask: Uint8Array, w: number, h: number, iters: number): Uint8Array {
  let cur = mask;
  for (let t = 0; t < iters; t++) {
    const nxt = new Uint8Array(cur.length);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let on = 0;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const yy = y + dy;
            const xx = x + dx;
            if (yy >= 0 && yy < h && xx >= 0 && xx < w && cur[yy * w + xx]) on = 1;
          }
        }
        nxt[y * w + x] = on;
      }
    }
    cur = nxt;
  }
  return cur;
}

function morphClose5(mask: Uint8Array, w: number, h: number): Uint8Array {
  return dilate3(dilate3(mask, w, h, 2), w, h, 2);
}

function classifyRegions(
  data: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number
): { skin: Float32Array; cloth: Float32Array; hair: Float32Array } {
  const skin = new Float32Array(w * h);
  const cloth = new Float32Array(w * h);
  const hair = new Float32Array(w * h);
  const person = new Uint8Array(w * h);
  let yMin = h,
    yMax = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (alpha[i]! > 0.28) {
        person[i] = 1;
        yMin = Math.min(yMin, y);
        yMax = Math.max(yMax, y);
      }
    }
  }
  const bodyH = Math.max(1, yMax - yMin);
  const blueSeed = new Uint8Array(w * h);
  const paleSeed = new Uint8Array(w * h);
  const darkMass = new Uint8Array(w * h);
  const headZone = new Uint8Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!person[i]) continue;
      const p = i * 4;
      const r = data[p]!;
      const g = data[p + 1]!;
      const bch = data[p + 2]!;
      const [, ss, vv] = rgbToHsv(r, g, bch);
      const cr = 128 + (r - bch) * 0.5;
      if (bch > r + 16 && cr < 130 && ss > 36) blueSeed[i] = 1;
      if (vv > 146 && ss < 50 && cr < 141) paleSeed[i] = 1;
      if (vv < 58) darkMass[i] = 1;
    }
  }

  const lowerStart = yMin + Math.floor(0.62 * bodyH);
  const upperEnd = yMin + Math.floor(0.38 * bodyH);
  let darkLower = 0;
  let darkUpper = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!darkMass[i]) continue;
      if (y >= lowerStart) darkLower++;
      if (y <= upperEnd) darkUpper++;
    }
  }
  const inverted = darkLower >= darkUpper;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (inverted ? y >= lowerStart : y <= upperEnd) headZone[i] = 1;
    }
  }

  const blueKit = new Uint8Array(w * h);
  const paleKit = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!person[i]) continue;
    const p = i * 4;
    const r = data[p]!;
    const g = data[p + 1]!;
    const bch = data[p + 2]!;
    const [, ss, vv] = rgbToHsv(r, g, bch);
    const cr = 128 + (r - bch) * 0.5;
    if (blueSeed[i] || (bch > r + 10 && cr < 132 && ss > 28)) blueKit[i] = 1;
    if (paleSeed[i] || (vv > 112 && ss < 68 && cr < 144)) paleKit[i] = 1;
  }
  const blueG = dilate3(blueKit, w, h, 10);
  const paleG = dilate3(paleKit, w, h, 20);
  const hairSeed = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (darkMass[i] && headZone[i] && person[i]) hairSeed[i] = 1;
  }
  const hairAllow = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (!person[i] || !headZone[i]) continue;
    const p = i * 4;
    const [, , vv] = rgbToHsv(data[p]!, data[p + 1]!, data[p + 2]!);
    const cr = 128 + (data[p]! - data[p + 2]!) * 0.5;
    if (vv < 64 && cr < 131) hairAllow[i] = 1;
  }
  let hairG = dilate3(hairSeed, w, h, 12);
  for (let i = 0; i < w * h; i++) {
    if (hairG[i] && !hairAllow[i]) hairG[i] = 0;
  }

  const extremity = new Uint8Array(w * h);
  const topExt = yMin + Math.floor(0.16 * bodyH);
  const botExt = yMin + Math.floor(0.78 * bodyH);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (y <= topExt || y >= botExt) extremity[i] = 1;
    }
  }

  const darkKit = dilate3(
    new Uint8Array(
      darkMass.map((v, i) => (v && !hairG[i] && !extremity[i] ? 1 : 0))
    ),
    w,
    h,
    8
  );

  const kit = morphClose5(
    new Uint8Array(
      person.map((p, i) =>
        p &&
        (blueG[i] || paleG[i] || darkKit[i]) &&
        !hairG[i] &&
        !extremity[i]
          ? 1
          : 0
      )
    ),
    w,
    h
  );

  let skinU8: Uint8Array = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (person[i] && !kit[i] && !hairG[i]) skinU8[i] = 1;
  }
  skinU8 = morphClose5(skinU8, w, h);

  for (let i = 0; i < w * h; i++) {
    if (person[i] && !hairG[i] && kit[i]) cloth[i] = 1;
    if (skinU8[i] && person[i] && !hairG[i] && !kit[i]) skin[i] = 1;
    if (hairG[i]) hair[i] = 1;
  }

  const soften = (m: Float32Array) => {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let s = 0;
        let n = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const yy = y + dy;
            const xx = x + dx;
            if (yy < 0 || yy >= h || xx < 0 || xx >= w) continue;
            s += m[yy * w + xx]!;
            n++;
          }
        }
        out[y * w + x] = clamp(s / n, 0, 1);
      }
    }
    return out;
  };
  return { skin: soften(skin), cloth: soften(cloth), hair: soften(hair) };
}

function interiorFalloff(alpha: Float32Array, w: number, h: number): Float32Array {
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) mask[i] = alpha[i]! > 0.4 ? 1 : 0;
  const dist = new Float32Array(w * h);
  // multi-pass chamfer distance (approx)
  for (let i = 0; i < w * h; i++) dist[i] = mask[i] ? 9999 : 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let d = 0;
      if (x > 0) d = Math.min(d, dist[i - 1]! + 1);
      if (y > 0) d = Math.min(d, dist[i - w]! + 1);
      dist[i] = Math.min(dist[i]!, d);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (x + 1 < w) dist[i] = Math.min(dist[i]!, dist[i + 1]! + 1);
      if (y + 1 < h) dist[i] = Math.min(dist[i]!, dist[i + w]! + 1);
    }
  }
  const fall = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    fall[i] = clamp(dist[i]! / 12, 0.78, 1) * clamp(alpha[i]!, 0, 1);
  }
  return fall;
}

function shiftHsvRegion(
  data: Uint8ClampedArray,
  amount: Float32Array,
  hue: number,
  satBoost: number,
  w: number,
  h: number
) {
  for (let i = 0; i < w * h; i++) {
    const a = clamp(amount[i]!, 0, 1);
    if (a <= 0) continue;
    const p = i * 4;
    let [hh, ss, vv] = rgbToHsv(data[p]!, data[p + 1]!, data[p + 2]!);
    let dh = ((hue - hh + 90) % 180) - 90;
    hh = (hh + dh * a + 180) % 180;
    ss = clamp(ss * (1 - a) + clamp(ss * satBoost, 0, 255) * a, 0, 255);
    const [r, g, b] = hsvToRgb(hh, ss, vv);
    data[p] = r;
    data[p + 1] = g;
    data[p + 2] = b;
  }
}

function recolorKeepLuma(
  data: Uint8ClampedArray,
  target: [number, number, number],
  amount: Float32Array,
  w: number,
  h: number
) {
  let tgtY = luminance(target[0], target[1], target[2]);
  tgtY = Math.max(1, tgtY);
  for (let i = 0; i < w * h; i++) {
    const a = amount[i]!;
    if (a <= 0) continue;
    const p = i * 4;
    const sr = data[p]!;
    const sg = data[p + 1]!;
    const sb = data[p + 2]!;
    const y = luminance(sr, sg, sb);
    const paintedR = target[0] * (y / tgtY);
    const paintedG = target[1] * (y / tgtY);
    const paintedB = target[2] * (y / tgtY);
    const mixedR = 0.12 * sr + 0.88 * paintedR;
    const mixedG = 0.12 * sg + 0.88 * paintedG;
    const mixedB = 0.12 * sb + 0.88 * paintedB;
    data[p] = clamp(sr * (1 - a) + mixedR * a, 0, 255);
    data[p + 1] = clamp(sg * (1 - a) + mixedG * a, 0, 255);
    data[p + 2] = clamp(sb * (1 - a) + mixedB * a, 0, 255);
  }
}

export function gradeBodyImageData(
  data: Uint8ClampedArray,
  alpha: Float32Array,
  w: number,
  h: number,
  palette: ScenePalette
): void {
  const { skin, cloth, hair } = classifyRegions(data, alpha, w, h);
  const fall = interiorFalloff(alpha, w, h);
  const skinPix: number[] = [];
  const clothPix: number[] = [];
  for (let i = 0; i < w * h; i++) {
    if (skin[i]! > 0.55 && alpha[i]! > 0.5) skinPix.push(i);
    if (cloth[i]! > 0.55 && alpha[i]! > 0.5) clothPix.push(i);
  }
  let coral = [...palette.coral] as [number, number, number];
  if (skinPix.length > 40) {
    const rs: number[] = [],
      gs: number[] = [],
      bs: number[] = [];
    for (const idx of skinPix) {
      const p = idx * 4;
      rs.push(data[p]!);
      gs.push(data[p + 1]!);
      bs.push(data[p + 2]!);
    }
    const med = (arr: number[]) => {
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)]!;
    };
    coral = [
      0.45 * med(rs) + 0.55 * coral[0],
      0.45 * med(gs) + 0.55 * coral[1],
      0.45 * med(bs) + 0.55 * coral[2],
    ];
    coral[0] = Math.min(255, coral[0] * 1.06);
    coral[2] = coral[2] * 0.92;
  }
  let clothTgt = [...palette.cloth] as [number, number, number];
  if (clothPix.length > 40) {
    const rs: number[] = [],
      gs: number[] = [],
      bs: number[] = [];
    for (const idx of clothPix) {
      const p = idx * 4;
      rs.push(data[p]!);
      gs.push(data[p + 1]!);
      bs.push(data[p + 2]!);
    }
    const med = (arr: number[]) => {
      const s = [...arr].sort((a, b) => a - b);
      return s[Math.floor(s.length / 2)]!;
    };
    clothTgt = [
      0.35 * med(rs) + 0.65 * clothTgt[0],
      0.35 * med(gs) + 0.65 * clothTgt[1],
      0.35 * med(bs) + 0.65 * clothTgt[2],
    ];
  }
  const coralHsv = rgbToHsv(coral[0], coral[1], coral[2]);
  const clothHsv = rgbToHsv(clothTgt[0], clothTgt[1], clothTgt[2]);
  const skinHue = coralHsv[1] > 40 ? coralHsv[0] : 8;
  const clothHue =
    clothHsv[0] >= 80 && clothHsv[0] <= 120 ? clothHsv[0] : 96;

  const skinAmt = new Float32Array(w * h);
  const clothAmt = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    skinAmt[i] = skin[i]! * fall[i]!;
    clothAmt[i] = cloth[i]! * fall[i]!;
  }

  const graded = new Uint8ClampedArray(data);
  shiftHsvRegion(graded, skinAmt, skinHue, 1.68, w, h);
  shiftHsvRegion(graded, clothAmt, clothHue, 1.48, w, h);
  for (let i = 0; i < w * h; i++) {
    const clothA = clamp(clothAmt[i]! * 0.96, 0, 1);
    if (clothA <= 0) continue;
    const p = i * 4;
    let [hh, ss, vv] = rgbToHsv(graded[p]!, graded[p + 1]!, graded[p + 2]!);
    hh = (hh * (1 - clothA) + clothHue * clothA) % 180;
    ss = clamp(ss * (1 - clothA) + Math.max(ss, 108) * clothA, 0, 255);
    const [r, g, b] = hsvToRgb(hh, ss, vv);
    graded[p] = r;
    graded[p + 1] = g;
    graded[p + 2] = b;
  }
  const hairAmt = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) hairAmt[i] = hair[i]! * fall[i]! * 0.34;
  shiftHsvRegion(graded, hairAmt, 110, 1.12, w, h);

  const painted = new Uint8ClampedArray(data);
  recolorKeepLuma(painted, coral, skinAmt, w, h);
  recolorKeepLuma(painted, clothTgt, clothAmt, w, h);

  for (let i = 0; i < w * h; i++) {
    const mix = clamp(skinAmt[i]! + clothAmt[i]!, 0, 1) * 0.52;
    const person = clamp(alpha[i]!, 0, 1);
    if (person <= 0) continue;
    const p = i * 4;
    const gr = graded[p]!;
    const gg = graded[p + 1]!;
    const gb = graded[p + 2]!;
    const pr = painted[p]!;
    const pg = painted[p + 1]!;
    const pb = painted[p + 2]!;
    const outR = gr * (1 - mix) + pr * mix;
    const outG = gg * (1 - mix) + pg * mix;
    const outB = gb * (1 - mix) + pb * mix;
    data[p] = clamp(data[p]! * (1 - person) + outR * person, 0, 255);
    data[p + 1] = clamp(data[p + 1]! * (1 - person) + outG * person, 0, 255);
    data[p + 2] = clamp(data[p + 2]! * (1 - person) + outB * person, 0, 255);
  }
}

function asciiGlyphColor(
  cell: Uint8ClampedArray,
  cellW: number,
  cellH: number,
  lum: number
): string {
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
  const [r, g, b] = hsvToRgb(h, s, v);
  return `rgb(${r},${g},${b})`;
}

let asciiFont = "11px ui-monospace, Menlo, Monaco, monospace";

export function renderAsciiBackground(
  clean: CanvasImageSource,
  w: number,
  h: number
): HTMLCanvasElement {
  const src = drawSourceToCanvas(clean, w, h);
  const sctx = src.getContext("2d")!;
  const full = sctx.getImageData(0, 0, w, h);
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "rgb(4,5,8)";
  ctx.fillRect(0, 0, w, h);
  ctx.font = asciiFont;
  ctx.textBaseline = "top";
  const ramp = ASCII_RAMP;
  const last = ramp.length - 1;
  for (let y0 = 0; y0 < h; y0 += ASCII_CELL) {
    for (let x0 = 0; x0 < w; x0 += ASCII_CELL) {
      const cw = Math.min(ASCII_CELL, w - x0);
      const ch = Math.min(ASCII_CELL, h - y0);
      const cell = sctx.getImageData(x0, y0, cw, ch).data;
      let sum = 0;
      for (let i = 0; i < cell.length; i += 4) {
        sum +=
          (0.299 * cell[i]! +
            0.587 * cell[i + 1]! +
            0.114 * cell[i + 2]!) /
          255;
      }
      const lum = sum / (cell.length / 4);
      const chIdx = ramp[Math.min(last, Math.round(lum * last))]!;
      if (chIdx === " ") continue;
      ctx.fillStyle = asciiGlyphColor(cell, cw, ch, lum);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.lineWidth = 1;
      ctx.strokeText(chIdx, x0, y0 - 1);
      ctx.fillText(chIdx, x0, y0 - 1);
    }
  }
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
  for (let y = 0; y < h; y++) {
    let c = 0;
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x]! > 0.45) c++;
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
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha[y * w + x]! > 0.45) {
        xs.push(x);
        ys.push(y);
      }
    }
  }
  if (!xs.length) return;
  xs.sort((a, b) => a - b);
  ys.sort((a, b) => a - b);
  const cx = xs[Math.floor(xs.length / 2)]!;
  const yTop = ys[0]!;
  const yBot = ys[ys.length - 1]!;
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
  const mask = document.createElement("canvas");
  mask.width = w;
  mask.height = h;
  const mctx = mask.getContext("2d")!;
  const id = mctx.createImageData(w, h);
  for (let i = 0; i < w * h; i++) {
    const a = Math.round(clamp(alpha[i]!, 0, 1) * 255);
    id.data[i * 4 + 3] = a;
  }
  mctx.putImageData(id, 0, 0);
  const bodyLayer = document.createElement("canvas");
  bodyLayer.width = w;
  bodyLayer.height = h;
  const bctx = bodyLayer.getContext("2d")!;
  bctx.drawImage(body, 0, 0);
  bctx.globalCompositeOperation = "destination-in";
  bctx.drawImage(mask, 0, 0);
  ctx.drawImage(bodyLayer, 0, 0);
  return c;
}

function gradedBodyPlate(
  clean: CanvasImageSource,
  alpha: Float32Array | null,
  w: number,
  h: number
): HTMLCanvasElement {
  const c = drawSourceToCanvas(clean, w, h);
  const ctx = c.getContext("2d")!;
  const img = ctx.getImageData(0, 0, w, h);
  if (!alpha) return c;
  const palette = scenePaletteFromImageData(img.data, alpha, w, h);
  gradeBodyImageData(img.data, alpha, w, h, palette);
  ctx.putImageData(img, 0, 0);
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
  const { src, alpha, palette } = sceneContext(clean, matte, w, h);
  if (source === "ascii") {
    return renderAsciiBackground(clean, w, h);
  }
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
  const { src, alpha, palette } = sceneContext(clean, matte, w, h);
  const bodyNatural = src;
  const bodyGraded = gradedBodyPlate(clean, alpha, w, h);

  if (source === "scene" || source === "clean") return bodyNatural;
  if (source === "body_graded") return bodyGraded;

  if (source === "ascii") {
    const bg = renderAsciiBackground(clean, w, h);
    return compositeWithMatte(bg, bodyNatural, alpha, w, h);
  }
  if (source === "ascii_graded") {
    const bg = renderAsciiBackground(clean, w, h);
    return compositeWithMatte(bg, bodyGraded, alpha, w, h);
  }

  if (source === "color_bands" || source === "color_bands_graded") {
    const bg = renderColorBandBackground(palette, w, h);
    const body =
      source === "color_bands_graded" ? bodyGraded : bodyNatural;
    const comp = compositeWithMatte(bg, body, alpha, w, h);
    drawDottedGuidesOnCanvas(comp, alpha, w, h);
    return comp;
  }

  return bodyNatural;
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