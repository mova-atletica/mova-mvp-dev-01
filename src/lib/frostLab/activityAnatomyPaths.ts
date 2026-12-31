import path from "path";
import { activityVideoCachePath, repoRoot, scanTruthPython } from "./activityMattePaths";

export { activityVideoCachePath, scanTruthPython };

export function activityAnatomyDir(activityId: string): string {
  const safe = activityId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return path.join(repoRoot(), ".tmp", "scan-truth", "anatomy", `activity-${safe}`);
}

export function anatomyProgressPath(activityId: string): string {
  return path.join(activityAnatomyDir(activityId), "progress.json");
}

export function anatomyBakePidPath(activityId: string): string {
  return path.join(activityAnatomyDir(activityId), "bake.pid");
}

export function anatomyManifestPath(activityId: string): string {
  return path.join(activityAnatomyDir(activityId), "manifest.json");
}

export function anatomySkipPath(activityId: string, frame: number): string {
  const f = Math.max(0, Math.floor(frame));
  return path.join(
    activityAnatomyDir(activityId),
    "skip",
    `${f.toString().padStart(6, "0")}.json`
  );
}

export function anatomyPlatePath(
  activityId: string,
  frame: number,
  style: string
): string {
  const f = Math.max(0, Math.floor(frame));
  return path.join(
    activityAnatomyDir(activityId),
    style,
    `${f.toString().padStart(6, "0")}.png`
  );
}

export function anatomyBakeScript(): string {
  return path.join(repoRoot(), "scripts", "scan-truth", "bake_activity_anatomy.py");
}
