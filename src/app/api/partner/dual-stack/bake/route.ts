import { spawn } from "child_process";
import { mkdir, writeFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import {
  dualStackBakeMattesScript,
  dualStackBakePosesScript,
  dualStackPackRoot,
  dualStackPoseBakeProgressPath,
  dualStackPosesDir,
  scanTruthPython,
} from "../../../../../lib/dualStack/packPaths";
import { dualStackDevOnly } from "../../../../../lib/dualStack/devOnly";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST — start offline pose and/or matte bake into the DualStack pack.
 * Body: { target: "poses"|"mattes"|"both", mode?: "manifest"|"full", who?: "gf"|"trey"|"both" }
 */
export async function POST(req: NextRequest) {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  let body: {
    target?: string;
    mode?: string;
    who?: string;
    interval?: number;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  const target = body.target === "mattes" || body.target === "both" ? body.target : "poses";
  const mode = body.mode === "full" ? "full" : "manifest";
  const who =
    body.who === "gf" || body.who === "trey" || body.who === "both"
      ? body.who
      : "both";
  const interval =
    typeof body.interval === "number" && body.interval > 0.05
      ? body.interval
      : 0.1;

  const py = scanTruthPython();
  const pack = dualStackPackRoot();
  await mkdir(dualStackPosesDir(), { recursive: true });

  const kids: Array<{ name: string; args: string[] }> = [];
  if (target === "poses" || target === "both") {
    const args = [
      dualStackBakePosesScript(),
      "--pack",
      pack,
      "--who",
      who,
      "--interval",
      String(interval),
    ];
    if (mode === "manifest") args.push("--manifest-windows");
    kids.push({ name: "poses", args });
  }
  if (target === "mattes" || target === "both") {
    const args = [
      dualStackBakeMattesScript(),
      "--pack",
      pack,
      "--who",
      who,
    ];
    if (mode === "manifest") args.push("--manifest-windows");
    kids.push({ name: "mattes", args });
  }

  await writeFile(
    dualStackPoseBakeProgressPath(),
    JSON.stringify({
      status: "running",
      target,
      mode,
      who,
      startedAt: new Date().toISOString(),
    })
  );

  for (const job of kids) {
    const child = spawn(py, job.args, {
      cwd: `${process.cwd()}/scripts/scan-truth`,
      env: {
        ...process.env,
        NUMBA_CACHE_DIR: `${process.cwd()}/.tmp/scan-truth/frost-lab-mova/numba-cache`,
      },
      detached: true,
      stdio: "ignore",
    });
    child.unref();
  }

  return NextResponse.json({
    ok: true,
    started: kids.map((k) => k.name),
    mode,
    who,
    interval,
  });
}
