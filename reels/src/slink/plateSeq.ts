import { staticFile } from "remotion";

/** ffmpeg `%06d` is 1-based. */
export function plateFrameFile(dir: string, index0: number): string {
  const n = Math.max(0, Math.floor(index0)) + 1;
  const file = `${dir.replace(/\/$/, "")}/${String(n).padStart(6, "0")}.jpg`;
  if (dir.startsWith("http://") || dir.startsWith("https://")) {
    return `${dir.replace(/\/$/, "")}/${String(n).padStart(6, "0")}.jpg`;
  }
  return staticFile(file);
}

export function clampPlateIndex(
  index0: number,
  plateCount: number
): number {
  if (plateCount <= 0) return 0;
  return Math.max(0, Math.min(plateCount - 1, Math.floor(index0)));
}
