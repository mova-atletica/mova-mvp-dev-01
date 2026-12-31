/** Local full-fps activity anatomy plate cache — bake status + in-memory reel. */

import { matteFrameIndexAtTime } from "./activityMatteCache";
import type { AnatomyStyle } from "./types";
import { FROST_H, FROST_W } from "./types";

export type AnatomyBatchProgress = {
  status: "idle" | "running" | "done" | "error" | "missing";
  done: number;
  total: number;
  fps: number;
  width?: number;
  height?: number;
  posed?: number;
  skipped?: number;
  activityId?: string;
  error?: string;
  outDir?: string;
};

export { matteFrameIndexAtTime as anatomyFrameIndexAtTime };

export async function fetchAnatomyBatchStatus(
  activityId: string
): Promise<AnatomyBatchProgress> {
  const res = await fetch(
    `/api/partner/frost-lab/anatomy-batch?activityId=${encodeURIComponent(activityId)}`
  );
  if (!res.ok) {
    return { status: "error", done: 0, total: 0, fps: 0, error: res.statusText };
  }
  return (await res.json()) as AnatomyBatchProgress;
}

export async function startAnatomyBatch(opts: {
  activityId: string;
  videoUrl: string;
}): Promise<AnatomyBatchProgress> {
  const res = await fetch("/api/partner/frost-lab/anatomy-batch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      activityId: opts.activityId,
      videoUrl: opts.videoUrl,
    }),
  });
  const body = (await res.json()) as AnatomyBatchProgress & { error?: string };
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

export function anatomyFrameUrl(
  activityId: string,
  frame: number,
  style: AnatomyStyle
): string {
  return `/api/partner/frost-lab/anatomy-frame?activityId=${encodeURIComponent(
    activityId
  )}&frame=${Math.max(0, Math.floor(frame))}&style=${encodeURIComponent(style)}`;
}

export async function fetchAnatomyFrameSkip(
  activityId: string,
  frame: number
): Promise<{ skipped: boolean; reason?: string }> {
  const res = await fetch(
    `/api/partner/frost-lab/anatomy-frame?activityId=${encodeURIComponent(
      activityId
    )}&frame=${Math.max(0, Math.floor(frame))}&meta=1`
  );
  if (!res.ok) return { skipped: false };
  return (await res.json()) as { skipped: boolean; reason?: string };
}

/**
 * In-memory anatomy timeline for one style: decode baked PNGs once,
 * cover-fit into frost canvas space (same geometry as captureVideoFrame),
 * then scrub/play is a sync frame-index lookup.
 */
export class AnatomyReel {
  readonly activityId: string;
  readonly style: AnatomyStyle;
  frames: (ImageBitmap | null)[] = [];
  /** Frames the bake skipped (no pose / fit failed). */
  missing: boolean[] = [];
  warmCount = 0;
  private cancelled = false;
  private inFlight = new Set<number>();
  private gen = 0;

  constructor(activityId: string, style: AnatomyStyle, totalHint = 0) {
    this.activityId = activityId;
    this.style = style;
    if (totalHint > 0) this.ensureCapacity(totalHint);
  }

  ensureCapacity(total: number) {
    if (total <= this.frames.length) return;
    const next = this.frames.slice();
    const miss = this.missing.slice();
    while (next.length < total) {
      next.push(null);
      miss.push(false);
    }
    this.frames = next;
    this.missing = miss;
  }

  dispose() {
    this.cancelled = true;
    this.gen += 1;
    for (const bmp of this.frames) {
      bmp?.close();
    }
    this.frames = [];
    this.missing = [];
    this.warmCount = 0;
    this.inFlight.clear();
  }

  plateAtTime(tSec: number, fps: number, frameCount: number): ImageBitmap | null {
    const n = this.frames.length;
    if (n === 0) return null;
    const idx = matteFrameIndexAtTime(tSec, fps, frameCount > 0 ? frameCount : n);
    return this.frames[idx] ?? null;
  }

  skippedAtTime(tSec: number, fps: number, frameCount: number): boolean {
    const n = this.missing.length;
    if (n === 0) return false;
    const idx = matteFrameIndexAtTime(tSec, fps, frameCount > 0 ? frameCount : n);
    return !!this.missing[idx];
  }

  async warmAvailable(opts: {
    available: number;
    total?: number;
    preferAround?: number;
    concurrency?: number;
    bakeDone?: boolean;
    onProgress?: (warm: number, available: number) => void;
  }): Promise<void> {
    if (this.cancelled) return;
    const available = Math.max(0, Math.floor(opts.available));
    if (opts.total != null && opts.total > 0) this.ensureCapacity(opts.total);
    else this.ensureCapacity(available);
    if (available <= 0) return;

    const gen = this.gen;
    const concurrency = Math.max(1, opts.concurrency ?? 6);
    const prefer = Math.max(
      0,
      Math.min(available - 1, Math.floor(opts.preferAround ?? 0))
    );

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
      (i) => !this.frames[i] && !this.missing[i] && !this.inFlight.has(i)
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
          const bmp = await fetchAnatomyBitmap(
            anatomyFrameUrl(this.activityId, frame, this.style)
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
          if (opts.bakeDone) {
            this.missing[frame] = true;
          }
        } finally {
          this.inFlight.delete(frame);
        }
      }
    });
    await Promise.all(workers);
  }
}

async function fetchAnatomyBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`anatomy plate load failed: ${url}`);
  const blob = await res.blob();
  const raw = await createImageBitmap(blob);
  const vw = raw.width || FROST_W;
  const vh = raw.height || FROST_H;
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
  return createImageBitmap(c);
}
