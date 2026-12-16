import { readFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function repoRoot(): string {
  return process.cwd();
}

/** Map video hub frame → pose index (30fps, frameIntervalSec 0.1). */
function poseIndexForHub(hub: number, fps = 30, intervalSec = 0.1): number {
  const t = hub / fps;
  return Math.max(0, Math.round(t / intervalSec));
}

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV !== "development") {
    // Keep lab local-first for now
  }
  const sp = req.nextUrl.searchParams;
  const angle = sp.get("angle");
  const hub = Number(sp.get("hub") || "0");
  if (angle !== "side" && angle !== "front") {
    return NextResponse.json({ error: "angle" }, { status: 400 });
  }
  const file = path.join(
    repoRoot(),
    ".tmp",
    "scan-truth",
    "poses",
    `nico-shoulder-${angle}-poses.json`
  );
  try {
    const raw = JSON.parse(await readFile(file, "utf8")) as {
      frameIntervalSec?: number;
      poses: { keypoints: unknown[] }[];
    };
    const interval = raw.frameIntervalSec ?? 0.1;
    let idx = poseIndexForHub(hub, 30, interval);
    idx = Math.min(idx, raw.poses.length - 1);
    return NextResponse.json({
      angle,
      hub,
      poseIndex: idx,
      keypoints: raw.poses[idx]?.keypoints ?? [],
      nPoses: raw.poses.length,
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "pose load failed", file },
      { status: 404 }
    );
  }
}
