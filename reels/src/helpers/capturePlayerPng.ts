/** Snapshot a Remotion Player composition to a PNG blob at native pixel size. */

import type { PlayerRef } from "@remotion/player";
import { domToCanvas } from "modern-screenshot";

function waitFrames(n: number): Promise<void> {
  return new Promise((resolve) => {
    let left = Math.max(1, n);
    const tick = () => {
      left -= 1;
      if (left <= 0) resolve();
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

function pickCompositionRoot(playerRoot: HTMLElement): HTMLElement {
  let target: HTMLElement = playerRoot;
  let bestArea = 0;
  for (const child of Array.from(playerRoot.children)) {
    if (!(child instanceof HTMLElement)) continue;
    const r = child.getBoundingClientRect();
    const area = r.width * r.height;
    if (area > bestArea) {
      bestArea = area;
      target = child;
    }
  }
  return target;
}

/**
 * Capture a Player that is already laid out at composition pixel size
 * (e.g. offscreen 1080×1920). Do not pass the tiny preview Player — that
 * upscales and looks soft.
 */
export async function capturePlayerPng(opts: {
  player: PlayerRef;
  width: number;
  height: number;
  settleFrames?: number;
}): Promise<Blob> {
  const { player, width, height, settleFrames = 6 } = opts;
  player.pause();
  await waitFrames(settleFrames);

  const root = player.getContainerNode();
  if (!root) {
    throw new Error("Player not ready — hydrate & preview first");
  }

  const target = pickCompositionRoot(root);
  const layoutW = Math.max(1, target.clientWidth);
  const layoutH = Math.max(1, target.clientHeight);

  // Prefer 1:1 capture when the player is already composition-sized.
  const scale =
    layoutW >= width * 0.9 && layoutH >= height * 0.9
      ? 1
      : Math.max(width / layoutW, height / layoutH);

  const captured = await domToCanvas(target, {
    backgroundColor: "#050506",
    scale,
    width: layoutW,
    height: layoutH,
    drawImageInterval: 50,
  });

  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("Could not create PNG canvas");
  ctx.fillStyle = "#050506";
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(captured, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    out.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("PNG encode failed"))),
      "image/png"
    );
  });

  if (blob.size < 2048) {
    throw new Error(
      `Player PNG looked empty (${blob.size} bytes) — scrub once and retry`
    );
  }
  return blob;
}
