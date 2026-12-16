import { readFile, stat } from "fs/promises";
import type { PoseFrame } from "../../../reels/src/types";
import { normalizePoseTimestamps } from "../poseIndexAtTime";
import { dualStackPosesPath } from "./packPaths";

export type DualStackPoseDoc = {
  who: "gf" | "trey";
  poses: PoseFrame[];
  frameIntervalSec: number | null;
  timestamps: number[] | null;
  videoWidth: number | null;
  videoHeight: number | null;
  source: string | null;
  path: string;
  exists: boolean;
  poseCount: number;
  bytes: number;
};

export async function loadDualStackPoseDoc(
  who: "gf" | "trey"
): Promise<DualStackPoseDoc> {
  const filePath = dualStackPosesPath(who);
  const empty: DualStackPoseDoc = {
    who,
    poses: [],
    frameIntervalSec: null,
    timestamps: null,
    videoWidth: null,
    videoHeight: null,
    source: null,
    path: filePath,
    exists: false,
    poseCount: 0,
    bytes: 0,
  };
  try {
    const st = await stat(filePath);
    const raw = JSON.parse(await readFile(filePath, "utf8")) as {
      poses?: PoseFrame[];
      frameIntervalSec?: number;
      timestamps?: unknown;
      videoWidth?: number;
      videoHeight?: number;
      source?: string;
    };
    const poses = Array.isArray(raw.poses) ? raw.poses : [];
    return {
      who,
      poses,
      frameIntervalSec:
        typeof raw.frameIntervalSec === "number" ? raw.frameIntervalSec : null,
      timestamps: normalizePoseTimestamps(raw.timestamps, poses.length),
      videoWidth: typeof raw.videoWidth === "number" ? raw.videoWidth : null,
      videoHeight: typeof raw.videoHeight === "number" ? raw.videoHeight : null,
      source: typeof raw.source === "string" ? raw.source : null,
      path: filePath,
      exists: true,
      poseCount: poses.length,
      bytes: st.size,
    };
  } catch {
    return empty;
  }
}

export async function loadDualStackPoseStatus(): Promise<{
  gf: DualStackPoseDoc;
  trey: DualStackPoseDoc;
}> {
  const [gf, trey] = await Promise.all([
    loadDualStackPoseDoc("gf"),
    loadDualStackPoseDoc("trey"),
  ]);
  return { gf, trey };
}
