import { readFile } from "fs/promises";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "../../../../../lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function packRoot(): string {
  const env = process.env.MOVA_SCAN_TRUTH_PACK?.trim();
  if (env) return env.replace(/^~/, process.env.HOME || "");
  return path.join(process.env.HOME || "", "Downloads", "mova-scan-truth");
}

function repoRoot(): string {
  return path.join(process.cwd());
}

async function assertPartner(): Promise<boolean> {
  // PartnerGate guards the page; asset API is for authenticated local lab use.
  // In development, allow so canvas preview works while iterating.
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

export async function GET(req: NextRequest) {
  const ok = await assertPartner();
  if (!ok) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sp = req.nextUrl.searchParams;
  const angle = sp.get("angle");
  const hub = Number(sp.get("hub") || "0");
  const kind = sp.get("kind") || "clean"; // clean | skeleton | skeleton_anatomy | matte
  const frame = Number(sp.get("frame") || String(hub));

  if (angle !== "side" && angle !== "front") {
    return NextResponse.json({ error: "angle must be side|front" }, { status: 400 });
  }
  if (!Number.isFinite(hub) || hub < 0) {
    return NextResponse.json({ error: "bad hub" }, { status: 400 });
  }

  const pack = packRoot();
  const root = repoRoot();
  let file: string;
  if (kind === "clean") {
    file = path.join(pack, "_v7.3", "hubs", `clean-${angle}-f${hub.toString().padStart(3, "0")}.png`);
  } else if (kind === "skeleton") {
    file = path.join(pack, "_v7.4", "reg", `skeleton-${angle}-f${hub.toString().padStart(3, "0")}.png`);
  } else if (kind === "skeleton_anatomy") {
    const style = sp.get("style") || "gray";
    if (style !== "gray" && style !== "xray" && style !== "metallic" && style !== "bone") {
      return NextResponse.json(
        { error: "style must be gray|xray|metallic|bone" },
        { status: 400 }
      );
    }
    const name = `skeleton-${angle}-f${hub.toString().padStart(3, "0")}.png`;
    file =
      style === "gray"
        ? path.join(pack, "_v7.5", "anatomy", name)
        : path.join(pack, "_v7.5", "anatomy", style, name);
  } else if (kind === "matte") {
    const f = Math.max(0, Math.floor(frame));
    file = path.join(
      root,
      ".tmp",
      "scan-truth",
      "mattes",
      angle,
      `${f.toString().padStart(6, "0")}.png`
    );
  } else {
    return NextResponse.json(
      { error: "kind must be clean|skeleton|skeleton_anatomy|matte" },
      { status: 400 }
    );
  }

  try {
    const buf = await readFile(file);
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=60",
      },
    });
  } catch {
    return NextResponse.json({ error: "not found", file }, { status: 404 });
  }
}
