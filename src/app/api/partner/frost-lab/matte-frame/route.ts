import { readFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "../../../../../lib/supabase/server";
import { matteFramePath } from "../../../../../lib/frostLab/activityMattePaths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

/** GET — one baked RGBA matte PNG for activityId + frame index. */
export async function GET(req: NextRequest) {
  if (!(await assertPartner())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const activityId = req.nextUrl.searchParams.get("activityId")?.trim();
  const frame = Number(req.nextUrl.searchParams.get("frame") || "0");
  if (!activityId || !Number.isFinite(frame) || frame < 0) {
    return NextResponse.json({ error: "activityId + frame required" }, { status: 400 });
  }

  try {
    const buf = await readFile(matteFramePath(activityId, frame));
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
}
