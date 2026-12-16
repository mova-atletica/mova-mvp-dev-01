import { readFile } from "fs/promises";
import { NextResponse } from "next/server";
import { loadDualStackPoseStatus } from "../../../../../lib/dualStack/loadLocalPoses";
import {
  dualStackMatteProgressPath,
  dualStackPoseBakeProgressPath,
  dualStackSourceApiUrl,
} from "../../../../../lib/dualStack/packPaths";
import { dualStackDevOnly } from "../../../../../lib/dualStack/devOnly";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function readJsonSafe(path: string): Promise<unknown | null> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

/** GET — local pose/matte bake status + source URLs for continuous DualStack. */
export async function GET() {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  const poses = await loadDualStackPoseStatus();
  const poseProgress = await readJsonSafe(dualStackPoseBakeProgressPath());
  const gfMatteProgress = await readJsonSafe(dualStackMatteProgressPath("gf"));
  const treyMatteProgress = await readJsonSafe(
    dualStackMatteProgressPath("trey")
  );

  return NextResponse.json({
    sources: {
      gf: dualStackSourceApiUrl("IMG_5590_1_1_1.mp4"),
      trey: dualStackSourceApiUrl("IMG_5589.mov"),
      gfFile: "IMG_5590_1_1_1.mp4",
      treyFile: "IMG_5589.mov",
    },
    poses: {
      gf: {
        exists: poses.gf.exists,
        poseCount: poses.gf.poseCount,
        frameIntervalSec: poses.gf.frameIntervalSec,
        videoWidth: poses.gf.videoWidth,
        videoHeight: poses.gf.videoHeight,
        hasTimestamps: Boolean(poses.gf.timestamps?.length),
        bytes: poses.gf.bytes,
      },
      trey: {
        exists: poses.trey.exists,
        poseCount: poses.trey.poseCount,
        frameIntervalSec: poses.trey.frameIntervalSec,
        videoWidth: poses.trey.videoWidth,
        videoHeight: poses.trey.videoHeight,
        hasTimestamps: Boolean(poses.trey.timestamps?.length),
        bytes: poses.trey.bytes,
      },
    },
    bake: {
      poses: poseProgress,
      mattes: { gf: gfMatteProgress, trey: treyMatteProgress },
    },
  });
}
