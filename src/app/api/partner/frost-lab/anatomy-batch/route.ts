import { spawn } from "child_process";
import { access, mkdir, readFile, stat, writeFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "../../../../../lib/supabase/server";
import {
  activityAnatomyDir,
  activityVideoCachePath,
  anatomyBakePidPath,
  anatomyBakeScript,
  anatomyManifestPath,
  anatomyProgressPath,
  scanTruthPython,
} from "../../../../../lib/frostLab/activityAnatomyPaths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

async function assertPartner(): Promise<boolean> {
  if (process.env.NODE_ENV === "development") return true;
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return false;
    const { data } = await supabase
      .from("profiles")
      .select("tier")
      .eq("id", user.id)
      .maybeSingle();
    return (data as { tier?: string } | null)?.tier === "partner";
  } catch {
    return false;
  }
}

type Progress = {
  status: string;
  done: number;
  total: number;
  fps: number;
  width?: number;
  height?: number;
  posed?: number;
  skipped?: number;
  activityId?: string;
  error?: string;
};

async function readProgress(activityId: string): Promise<Progress | null> {
  try {
    const raw = await readFile(anatomyProgressPath(activityId), "utf8");
    return JSON.parse(raw) as Progress;
  } catch {
    return null;
  }
}

async function readBakePid(activityId: string): Promise<number | null> {
  try {
    const raw = (await readFile(anatomyBakePidPath(activityId), "utf8")).trim();
    const pid = Number(raw);
    return Number.isFinite(pid) ? pid : null;
  } catch {
    return null;
  }
}

async function readManifest(activityId: string): Promise<{
  fps: number;
  frameCount: number;
  width?: number;
  height?: number;
  posed?: number;
  skipped?: number;
} | null> {
  try {
    const raw = await readFile(anatomyManifestPath(activityId), "utf8");
    return JSON.parse(raw) as {
      fps: number;
      frameCount: number;
      width?: number;
      height?: number;
      posed?: number;
      skipped?: number;
    };
  } catch {
    return null;
  }
}

async function ensureVideoCached(
  activityId: string,
  videoUrl: string
): Promise<string> {
  const dest = activityVideoCachePath(activityId);
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    await access(dest);
    return dest;
  } catch {
    /* download */
  }
  const res = await fetch(videoUrl);
  if (!res.ok) {
    throw new Error(`video download failed: ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  await writeFile(dest, buf);
  return dest;
}

function isPidAlive(pid: number | null | undefined): boolean {
  if (pid == null || !Number.isFinite(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** CLI bakes may omit bake.pid; treat a freshly written progress file as alive. */
async function bakeLooksAlive(
  activityId: string,
  pid: number | null
): Promise<boolean> {
  if (isPidAlive(pid)) return true;
  try {
    const st = await stat(anatomyProgressPath(activityId));
    return Date.now() - st.mtimeMs < 20000;
  } catch {
    return false;
  }
}

/** GET — bake status for an activity anatomy plate cache. */
export async function GET(req: NextRequest) {
  if (!(await assertPartner())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const activityId = req.nextUrl.searchParams.get("activityId")?.trim();
  if (!activityId) {
    return NextResponse.json({ error: "activityId required" }, { status: 400 });
  }

  const progress = await readProgress(activityId);
  const manifest = await readManifest(activityId);

  if (progress?.status === "done" || manifest) {
    return NextResponse.json({
      status: "done",
      done: progress?.done ?? manifest?.frameCount ?? 0,
      total: progress?.total ?? manifest?.frameCount ?? 0,
      fps: progress?.fps ?? manifest?.fps ?? 0,
      width: progress?.width ?? manifest?.width,
      height: progress?.height ?? manifest?.height,
      posed: progress?.posed ?? manifest?.posed ?? 0,
      skipped: progress?.skipped ?? manifest?.skipped ?? 0,
      activityId,
    });
  }

  if (progress?.status === "running") {
    const pid = await readBakePid(activityId);
    if (!(await bakeLooksAlive(activityId, pid))) {
      return NextResponse.json({
        status: "idle",
        done: progress.done ?? 0,
        total: progress.total ?? 0,
        fps: progress.fps ?? 0,
        width: progress.width,
        height: progress.height,
        posed: progress.posed ?? 0,
        skipped: progress.skipped ?? 0,
        activityId,
        error: "bake process exited; POST again to resume",
      });
    }
    return NextResponse.json({ ...progress, activityId });
  }

  if (progress?.status === "error") {
    return NextResponse.json({ ...progress, activityId });
  }

  return NextResponse.json({
    status: "missing",
    done: 0,
    total: 0,
    fps: 0,
    posed: 0,
    skipped: 0,
    activityId,
  });
}

/**
 * POST — start (or resume) MediaPipe + BodyParts3D plate bake for activity video.
 * Body: { activityId, videoUrl }
 */
export async function POST(req: NextRequest) {
  if (!(await assertPartner())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { activityId?: string; videoUrl?: string };
  try {
    body = (await req.json()) as { activityId?: string; videoUrl?: string };
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const activityId = body.activityId?.trim();
  const videoUrl = body.videoUrl?.trim();
  if (!activityId || !videoUrl) {
    return NextResponse.json(
      { error: "activityId and videoUrl required" },
      { status: 400 }
    );
  }

  const existing = await readProgress(activityId);
  const existingPid = await readBakePid(activityId);
  if (existing?.status === "done") {
    return NextResponse.json({ ...existing, activityId });
  }
  if (
    existing?.status === "running" &&
    (await bakeLooksAlive(activityId, existingPid))
  ) {
    return NextResponse.json({ ...existing, activityId });
  }

  const outDir = activityAnatomyDir(activityId);
  await mkdir(outDir, { recursive: true });

  let videoPath: string;
  try {
    videoPath = await ensureVideoCached(activityId, videoUrl);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await writeFile(
      anatomyProgressPath(activityId),
      JSON.stringify({
        status: "error",
        done: 0,
        total: 0,
        fps: 0,
        activityId,
        error: msg,
      })
    );
    return NextResponse.json(
      { status: "error", done: 0, total: 0, fps: 0, error: msg },
      { status: 500 }
    );
  }

  const py = scanTruthPython();
  const script = anatomyBakeScript();
  const progressFile = anatomyProgressPath(activityId);

  await writeFile(
    progressFile,
    JSON.stringify({
      status: "running",
      done: existing?.done ?? 0,
      total: existing?.total ?? 0,
      fps: existing?.fps ?? 0,
      posed: existing?.posed ?? 0,
      skipped: existing?.skipped ?? 0,
      activityId,
    })
  );

  const child = spawn(
    py,
    [
      script,
      "-i",
      videoPath,
      "--out-dir",
      outDir,
      "--activity-id",
      activityId,
      "--progress",
      progressFile,
      "--styles",
      "gray,xray,metallic,bone",
    ],
    {
      cwd: path.join(process.cwd(), "scripts", "scan-truth"),
      env: { ...process.env },
      detached: true,
      stdio: "ignore",
    }
  );
  if (child.pid) {
    await writeFile(anatomyBakePidPath(activityId), String(child.pid));
  }
  child.unref();

  return NextResponse.json({
    status: "running" as const,
    done: existing?.done ?? 0,
    total: existing?.total ?? 0,
    fps: existing?.fps ?? 0,
    posed: existing?.posed ?? 0,
    skipped: existing?.skipped ?? 0,
    activityId,
  });
}
