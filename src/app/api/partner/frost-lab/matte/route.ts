import { execFile } from "child_process";
import { mkdir, readFile, unlink, writeFile } from "fs/promises";
import path from "path";
import { promisify } from "util";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "../../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** rembg cold start can be slow on first call */
export const maxDuration = 120;

const execFileAsync = promisify(execFile);

function repoRoot(): string {
  return process.cwd();
}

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
    const tier = (data as { tier?: string } | null)?.tier;
    return tier === "partner";
  } catch {
    return false;
  }
}

/**
 * Partner lab: PNG plate → rembg person RGBA (scan-truth u2net_human_seg).
 * Used by frost-lab-mova for Nico-style peek bleed / ghost mattes.
 */
export async function POST(req: NextRequest) {
  const ok = await assertPartner();
  if (!ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData();
  const file = form.get("image");
  if (!(file instanceof File)) {
    return NextResponse.json({ error: "image file required" }, { status: 400 });
  }

  const root = repoRoot();
  const py = path.join(root, "scripts", "scan-truth", ".venv", "bin", "python");
  const script = path.join(root, "scripts", "scan-truth", "matte_frames.py");
  const tmpDir = path.join(root, ".tmp", "scan-truth", "frost-lab-mova");
  await mkdir(tmpDir, { recursive: true });

  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const inputPath = path.join(tmpDir, `${id}-in.png`);
  const outputPath = path.join(tmpDir, `${id}-matte.png`);

  try {
    const buf = Buffer.from(await file.arrayBuffer());
    if (buf.byteLength < 32 || buf.byteLength > 25_000_000) {
      return NextResponse.json({ error: "bad image size" }, { status: 400 });
    }
    await writeFile(inputPath, buf);

    const numbaCache = path.join(tmpDir, "numba-cache");
    await mkdir(numbaCache, { recursive: true });
    await execFileAsync(
      py,
      [script, "-i", inputPath, "-o", outputPath, "--model", "u2net_human_seg"],
      {
        cwd: path.join(root, "scripts", "scan-truth"),
        timeout: 90_000,
        env: {
          ...process.env,
          // rembg/pymatting numba needs a writable cache dir
          NUMBA_CACHE_DIR: numbaCache,
        },
      }
    );

    const out = await readFile(outputPath);
    return new NextResponse(out, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=30",
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      {
        error: "matte failed",
        detail: msg,
        hint: "Ensure scripts/scan-truth/.venv is set up (see scripts/scan-truth/README.md)",
      },
      { status: 500 }
    );
  } finally {
    await unlink(inputPath).catch(() => undefined);
    await unlink(outputPath).catch(() => undefined);
  }
}
