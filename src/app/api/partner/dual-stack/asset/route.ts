import { createReadStream, existsSync, statSync } from "fs";
import { readFile, stat } from "fs/promises";
import path from "path";
import { Readable } from "stream";
import { NextRequest, NextResponse } from "next/server";
import {
  dualStackMatteFramePath,
  dualStackPosesPath,
  dualStackSourcePath,
} from "../../../../../lib/dualStack/packPaths";
import { dualStackDevOnly } from "../../../../../lib/dualStack/devOnly";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MIME: Record<string, string> = {
  ".mp4": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".json": "application/json",
  ".png": "image/png",
};

function assertUnderPack(resolved: string, packRoot: string): boolean {
  const root = path.resolve(packRoot);
  const file = path.resolve(resolved);
  return file === root || file.startsWith(root + path.sep);
}

/** Stream / return pack assets: source video, poses JSON, matte frame. */
export async function GET(req: NextRequest) {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  const sp = req.nextUrl.searchParams;
  const kind = sp.get("kind") || "source";

  if (kind === "poses") {
    const who = sp.get("who") === "trey" ? "trey" : "gf";
    const filePath = dualStackPosesPath(who);
    try {
      const body = await readFile(filePath, "utf8");
      return new NextResponse(body, {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
        },
      });
    } catch {
      return NextResponse.json(
        { error: `poses not baked yet (${who})` },
        { status: 404 }
      );
    }
  }

  if (kind === "matte") {
    const who = sp.get("who") === "trey" ? "trey" : "gf";
    const frame = Number(sp.get("frame") || "0");
    if (!Number.isFinite(frame) || frame < 0) {
      return NextResponse.json({ error: "bad frame" }, { status: 400 });
    }
    const filePath = dualStackMatteFramePath(who, frame);
    try {
      const buf = await readFile(filePath);
      return new NextResponse(buf, {
        headers: {
          "Content-Type": "image/png",
          "Cache-Control": "public, max-age=3600",
        },
      });
    } catch {
      return NextResponse.json({ error: "matte frame missing" }, { status: 404 });
    }
  }

  if (kind !== "source") {
    return NextResponse.json(
      { error: "kind must be source|poses|matte" },
      { status: 400 }
    );
  }

  const fileName = path.basename(sp.get("file") || "");
  if (!fileName) {
    return NextResponse.json({ error: "file required" }, { status: 400 });
  }
  const filePath = dualStackSourcePath(fileName);
  const packRoot = path.join(process.cwd(), ".tmp", "plank-duo-2026-11");
  if (!assertUnderPack(filePath, packRoot) || !existsSync(filePath)) {
    return NextResponse.json({ error: "source not found" }, { status: 404 });
  }

  const st = statSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME[ext] || "application/octet-stream";
  const range = req.headers.get("range");
  const size = st.size;

  if (range) {
    const m = /bytes=(\d+)-(\d*)/.exec(range);
    if (!m) {
      return NextResponse.json({ error: "bad range" }, { status: 416 });
    }
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : Math.min(start + 1024 * 1024 - 1, size - 1);
    if (!Number.isFinite(start) || start < 0 || start >= size) {
      return NextResponse.json({ error: "bad range" }, { status: 416 });
    }
    const chunkEnd = Math.min(end, size - 1);
    const stream = createReadStream(filePath, { start, end: chunkEnd });
    return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
      status: 206,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(chunkEnd - start + 1),
        "Content-Range": `bytes ${start}-${chunkEnd}/${size}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
      },
    });
  }

  // Head-friendly: allow size probe without buffering whole MOV into memory.
  await stat(filePath);
  const stream = createReadStream(filePath);
  return new NextResponse(Readable.toWeb(stream) as ReadableStream, {
    headers: {
      "Content-Type": contentType,
      "Content-Length": String(size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    },
  });
}
