import { spawn } from "child_process";
import { mkdir } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import {
  dualStackClipsDir,
  dualStackPackRoot,
} from "../../../../../lib/dualStack/packPaths";
import { dualStackDevOnly } from "../../../../../lib/dualStack/devOnly";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function run(
  cmd: string,
  args: string[]
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("close", (code) => resolve({ code: code ?? 1, stderr }));
  });
}

/**
 * Re-cut gf/trey clips for a slide from pack 00-source (or Downloads via symlink).
 * Body: { slug, gfFile, treyFile, gfStart, gfEnd, treyStart, treyEnd }
 */
export async function POST(req: NextRequest) {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  let body: {
    slug?: string;
    gfFile?: string;
    treyFile?: string;
    gfStart?: number;
    gfEnd?: number;
    treyStart?: number;
    treyEnd?: number;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const slug = (body.slug || "").replace(/[^a-z0-9-_]/gi, "");
  if (!slug) {
    return NextResponse.json({ error: "slug required" }, { status: 400 });
  }

  const gfFile = body.gfFile?.trim();
  const treyFile = body.treyFile?.trim();
  const gfStart = Number(body.gfStart);
  const gfEnd = Number(body.gfEnd);
  const treyStart = Number(body.treyStart);
  const treyEnd = Number(body.treyEnd);
  if (
    !gfFile ||
    !treyFile ||
    ![gfStart, gfEnd, treyStart, treyEnd].every((n) => Number.isFinite(n)) ||
    gfEnd <= gfStart ||
    treyEnd <= treyStart
  ) {
    return NextResponse.json({ error: "bad cut params" }, { status: 400 });
  }

  const pack = dualStackPackRoot();
  const sourceDir = path.join(pack, "00-source");
  const outDir = dualStackClipsDir(slug);
  await mkdir(outDir, { recursive: true });

  const jobs = [
    {
      src: path.join(sourceDir, gfFile),
      dest: path.join(outDir, "gf.mp4"),
      start: gfStart,
      end: gfEnd,
    },
    {
      src: path.join(sourceDir, treyFile),
      dest: path.join(outDir, "trey.mp4"),
      start: treyStart,
      end: treyEnd,
    },
  ];

  for (const job of jobs) {
    const dur = job.end - job.start;
    const { code, stderr } = await run("ffmpeg", [
      "-y",
      "-ss",
      String(job.start),
      "-i",
      job.src,
      "-t",
      String(dur),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-an",
      job.dest,
    ]);
    if (code !== 0) {
      return NextResponse.json(
        {
          error: "ffmpeg failed",
          detail: stderr.slice(-800),
          src: job.src,
        },
        { status: 500 }
      );
    }
  }

  return NextResponse.json({
    ok: true,
    slug,
    clips: { gf: `plank-duo/clips/${slug}/gf.mp4`, trey: `plank-duo/clips/${slug}/trey.mp4` },
  });
}
