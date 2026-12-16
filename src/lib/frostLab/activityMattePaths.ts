import path from "path";

export function repoRoot(): string {
  return process.cwd();
}

export function activityMatteDir(activityId: string): string {
  const safe = activityId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return path.join(repoRoot(), ".tmp", "scan-truth", "mattes", `activity-${safe}`);
}

export function activityVideoCachePath(activityId: string): string {
  const safe = activityId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 80);
  return path.join(
    repoRoot(),
    ".tmp",
    "scan-truth",
    "frost-lab-mova",
    "videos",
    `${safe}.mp4`
  );
}

export function matteProgressPath(activityId: string): string {
  return path.join(activityMatteDir(activityId), "progress.json");
}

export function matteBakePidPath(activityId: string): string {
  return path.join(activityMatteDir(activityId), "bake.pid");
}

export function matteManifestPath(activityId: string): string {
  return path.join(activityMatteDir(activityId), "manifest.json");
}

export function matteFramePath(activityId: string, frame: number): string {
  const f = Math.max(0, Math.floor(frame));
  return path.join(activityMatteDir(activityId), `${f.toString().padStart(6, "0")}.png`);
}

export function scanTruthPython(): string {
  return path.join(repoRoot(), "scripts", "scan-truth", ".venv", "bin", "python");
}

export function matteFramesScript(): string {
  return path.join(repoRoot(), "scripts", "scan-truth", "matte_frames.py");
}
