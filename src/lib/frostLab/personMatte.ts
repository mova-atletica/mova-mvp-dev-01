/** Partner-lab rembg person matte (scan-truth u2net via /api/partner/frost-lab/matte). */

/** rembg is slow at 1080² — downscale for API, scale matte back for compose. */
const MATTE_MAX_WIDTH = 540;

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("matte image decode failed"));
    };
    img.src = url;
  });
}

export async function canvasToPngBlob(
  source: HTMLCanvasElement
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    source.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("toBlob failed"))),
      "image/png"
    );
  });
}

function downscaleForMatte(source: HTMLCanvasElement): {
  canvas: HTMLCanvasElement;
  scale: number;
} {
  if (source.width <= MATTE_MAX_WIDTH) {
    return { canvas: source, scale: 1 };
  }
  const scale = MATTE_MAX_WIDTH / source.width;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(source.width * scale));
  c.height = Math.max(1, Math.round(source.height * scale));
  c.getContext("2d")!.drawImage(source, 0, 0, c.width, c.height);
  return { canvas: c, scale };
}

function upscaleMatteToPlate(
  matte: HTMLImageElement,
  plateW: number,
  plateH: number
): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = plateW;
  c.height = plateH;
  c.getContext("2d")!.drawImage(matte, 0, 0, plateW, plateH);
  return c;
}

/** POST a plate PNG → RGBA person cutout from the partner rembg API. */
export async function fetchPersonMatte(
  source: HTMLCanvasElement
): Promise<HTMLCanvasElement | HTMLImageElement> {
  const { canvas: send, scale } = downscaleForMatte(source);
  const blob = await canvasToPngBlob(send);
  const fd = new FormData();
  fd.append("image", blob, "frame.png");
  const res = await fetch("/api/partner/frost-lab/matte", {
    method: "POST",
    body: fd,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const j = (await res.json()) as { error?: string; detail?: string };
      detail = j.detail || j.error || detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  const out = await res.blob();
  const img = await loadImageFromBlob(out);
  if (scale === 1 && img.width === source.width && img.height === source.height) {
    return img;
  }
  return upscaleMatteToPlate(img, source.width, source.height);
}

/**
 * Build lag → matte map for composeFrost (Nico-style bleed / ghost).
 * Prefer calling with only lag 0 for bleed; extra lags are for ghost trails.
 */
export async function fetchPersonMattesForLags(
  framesByLag: Map<number, HTMLCanvasElement>,
  cache: Map<string, HTMLCanvasElement | HTMLImageElement>,
  cacheKeyPrefix: string
): Promise<Map<number, HTMLCanvasElement | HTMLImageElement>> {
  const out = new Map<number, HTMLCanvasElement | HTMLImageElement>();

  // Sequential: rembg is CPU-heavy; parallel often stalls the first call.
  for (const [lag, frame] of framesByLag) {
    const key = `${cacheKeyPrefix}:${lag}`;
    const cached = cache.get(key);
    if (cached) {
      out.set(lag, cached);
      continue;
    }
    const img = await fetchPersonMatte(frame);
    cache.set(key, img);
    out.set(lag, img);
  }

  return out;
}
