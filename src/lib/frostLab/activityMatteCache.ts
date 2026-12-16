/** Local full-fps activity matte cache — bake status + in-memory MatteReel. */

import { FROST_H, FROST_W } from "./types";

export type MatteBatchProgress = {
  status: "idle" | "running" | "done" | "error" | "missing";
  done: number;
  total: number;
  fps: number;
  width?: number;
  height?: number;
  activityId?: string;
  error?: string;
  outDir?: string;
};

/**
 * Map playhead → baked frame using the bake's fps (OpenCV CAP_PROP_FPS).
 * Do NOT use HTMLVideoElement.duration × frameCount — browser duration often
 * disagrees with bake timeline and makes the matte race ahead of the plate.
 */
export function matteFrameIndexAtTime(
  tSec: number,
  fps: number,
  frameCount: number
): number {
  const t = Math.max(0, tSec);
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  const idx = Math.floor(t * fps + 1e-6);
  if (frameCount > 0) return Math.min(frameCount - 1, Math.max(0, idx));
  return Math.max(0, idx);
}

export async function fetchMatteBatchStatus(
  activityId: string
): Promise<MatteBatchProgress> {
  const res = await fetch(
    `/api/partner/frost-lab/matte-batch?activityId=${encodeURIComponent(activityId)}`
  );
  if (!res.ok) {
    return { status: "error", done: 0, total: 0, fps: 0, error: res.statusText };
  }
  return (await res.json()) as MatteBatchProgress;
}

/** Start (or no-op if already done/running) a full-fps rembg bake for this activity. */
export async function startMatteBatch(opts: {
  activityId: string;
  videoUrl: string;
}): Promise<MatteBatchProgress> {
  const res = await fetch("/api/partner/frost-lab/matte-batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      activityId: opts.activityId,
      videoUrl: opts.videoUrl,
    }),
  });
  const body = (await res.json()) as MatteBatchProgress & { error?: string };
  if (!res.ok) {
    return {
      status: "error",
      done: 0,
      total: 0,
      fps: 0,
      error: body.error || res.statusText,
    };
  }
  return body;
}

/**
 * Browser: Next API route.
 * Offline Remotion CLI: pass httpBase (HTTP origin serving activity-* PNGs).
 */
export function matteFrameUrl(
  activityId: string,
  frame: number,
  httpBase?: string | null
): string {
  const base =
    httpBase?.trim() ||
    (typeof process !== "undefined"
      ? process.env.REMOTION_MOVA_MATTE_HTTP_BASE?.trim()
      : undefined);
  if (base?.startsWith("next-api:")) {
    const origin = base.slice("next-api:".length).replace(/\/$/, "");
    return `${origin}/api/partner/frost-lab/matte-frame?activityId=${encodeURIComponent(activityId)}&frame=${Math.max(0, Math.floor(frame))}`;
  }
  // Same-origin Remotion publicDir: reels/public/mattes/activity-*/NNNNNN.png
  if (base === "remotion-public") {
    const safe = activityId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    const f = Math.max(0, Math.floor(frame)).toString().padStart(6, "0");
    return `/mattes/activity-${safe}/${f}.png`;
  }
  // CLI offline with --disable-web-security: file-root:/abs/path/to/mattes
  if (base?.startsWith("file-root:")) {
    const root = base.slice("file-root:".length).replace(/\/$/, "");
    const safe = activityId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    const f = Math.max(0, Math.floor(frame)).toString().padStart(6, "0");
    const filePath = `${root}/activity-${safe}/${f}.png`;
    return filePath.startsWith("/") ? `file://${filePath}` : `file:///${filePath}`;
  }
  if (base) {
    const safe = activityId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
    const f = Math.max(0, Math.floor(frame)).toString().padStart(6, "0");
    return `${base.replace(/\/$/, "")}/activity-${safe}/${f}.png`;
  }
  return `/api/partner/frost-lab/matte-frame?activityId=${encodeURIComponent(activityId)}&frame=${frame}`;
}

/**
 * In-memory matte timeline: decode baked PNGs once (downscaled to frost
 * preview size), then scrub/play is a sync frame-index lookup.
 */
export class MatteReel {
  readonly activityId: string;
  /** Decoded frames by index; null = not warm yet / missing. */
  frames: (ImageBitmap | null)[] = [];
  warmCount = 0;
  private cancelled = false;
  private inFlight = new Set<number>();
  private gen = 0;

  constructor(activityId: string, totalHint = 0) {
    this.activityId = activityId;
    if (totalHint > 0) this.ensureCapacity(totalHint);
  }

  ensureCapacity(total: number) {
    if (total <= this.frames.length) return;
    const next = this.frames.slice();
    while (next.length < total) next.push(null);
    this.frames = next;
  }

  dispose() {
    this.cancelled = true;
    this.gen += 1;
    for (const bmp of this.frames) {
      bmp?.close();
    }
    this.frames = [];
    this.warmCount = 0;
    this.inFlight.clear();
  }

  /** Sync playhead → lag→bitmap map (no fetch). */
  mattesForPlayhead(
    tSec: number,
    fps: number,
    lags: number[]
  ): Map<number, ImageBitmap> {
    const n = this.frames.length;
    const out = new Map<number, ImageBitmap>();
    if (n === 0) return out;
    const base = matteFrameIndexAtTime(tSec, fps, n);
    for (const lag of new Set([0, ...lags])) {
      const frame = Math.max(0, Math.min(n - 1, base + Math.trunc(lag)));
      const bmp = this.frames[frame];
      if (bmp) out.set(lag, bmp);
    }
    return out;
  }

  /**
   * Decode frames in [0, available) that aren't warm yet.
   * Prefers a window around `preferAround` first, then fills the rest.
   */
  async warmAvailable(opts: {
    available: number;
    total?: number;
    preferAround?: number;
    concurrency?: number;
    onProgress?: (warm: number, available: number) => void;
  }): Promise<void> {
    if (this.cancelled) return;
    const available = Math.max(0, Math.floor(opts.available));
    if (opts.total != null && opts.total > 0) this.ensureCapacity(opts.total);
    else this.ensureCapacity(available);
    if (available <= 0) return;

    const gen = this.gen;
    const concurrency = Math.max(1, opts.concurrency ?? 8);
    const prefer = Math.max(
      0,
      Math.min(available - 1, Math.floor(opts.preferAround ?? 0))
    );

    // Order: near playhead (±48), then forward fill, then backward fill.
    const order: number[] = [];
    const seen = new Set<number>();
    const push = (i: number) => {
      if (i < 0 || i >= available || seen.has(i)) return;
      seen.add(i);
      order.push(i);
    };
    const window = 48;
    for (let d = 0; d <= window; d++) {
      push(prefer + d);
      if (d > 0) push(prefer - d);
    }
    for (let i = 0; i < available; i++) push(i);

    const pending = order.filter(
      (i) => !this.frames[i] && !this.inFlight.has(i)
    );
    if (pending.length === 0) {
      opts.onProgress?.(this.warmCount, available);
      return;
    }

    let cursor = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (!this.cancelled && this.gen === gen) {
        const idx = cursor++;
        if (idx >= pending.length) return;
        const frame = pending[idx]!;
        this.inFlight.add(frame);
        try {
          const bmp = await fetchMatteBitmap(
            matteFrameUrl(this.activityId, frame)
          );
          if (this.cancelled || this.gen !== gen) {
            bmp.close();
            return;
          }
          const prev = this.frames[frame];
          this.frames[frame] = bmp;
          if (!prev) this.warmCount += 1;
          else prev.close();
          opts.onProgress?.(this.warmCount, available);
        } catch {
          /* frame not on disk yet */
        } finally {
          this.inFlight.delete(frame);
        }
      }
    });
    await Promise.all(workers);
  }
}

/**
 * Decode a baked matte and cover-fit into frost canvas space — same geometry
 * as `captureVideoFrame` — so alpha lines up with the sharp plate.
 */
async function fetchMatteBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`matte load failed: ${url}`);
  const blob = await res.blob();
  const raw = await createImageBitmap(blob);
  const vw = raw.width || FROST_W;
  const vh = raw.height || FROST_H;
  // Already frost-sized (and matching aspect): keep as-is.
  if (vw === FROST_W && vh === FROST_H) {
    return raw;
  }
  const scale = Math.max(FROST_W / vw, FROST_H / vh);
  const dw = vw * scale;
  const dh = vh * scale;
  const dx = (FROST_W - dw) / 2;
  const dy = (FROST_H - dh) / 2;
  const c = document.createElement("canvas");
  c.width = FROST_W;
  c.height = FROST_H;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, FROST_W, FROST_H);
  ctx.drawImage(raw, dx, dy, dw, dh);
  raw.close();
  const fitted = await createImageBitmap(c);
  return fitted;
}
