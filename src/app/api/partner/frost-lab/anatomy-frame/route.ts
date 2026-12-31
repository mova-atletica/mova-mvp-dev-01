import { readFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import { createClient } from "../../../../../lib/supabase/server";
import {
  anatomyPlatePath,
  anatomySkipPath,
} from "../../../../../lib/frostLab/activityAnatomyPaths";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STYLES = new Set(["gray", "xray", "metallic", "bone"]);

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

/** GET — one baked anatomical plate PNG, or skip metadata when meta=1. */
export async function GET(req: NextRequest) {
  if (!(await assertPartner())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const activityId = req.nextUrl.searchParams.get("activityId")?.trim();
  const frame = Number(req.nextUrl.searchParams.get("frame") || "0");
  const style = req.nextUrl.searchParams.get("style") || "xray";
  const meta = req.nextUrl.searchParams.get("meta") === "1";
  if (!activityId || !Number.isFinite(frame) || frame < 0) {
    return NextResponse.json({ error: "activityId + frame required" }, { status: 400 });
  }

  if (meta) {
    try {
      const raw = await readFile(anatomySkipPath(activityId, frame), "utf8");
      const parsed = JSON.parse(raw) as { reason?: string };
      return NextResponse.json({
        skipped: true,
        reason: parsed.reason || "no pose",
        frame,
        activityId,
      });
    } catch {
      return NextResponse.json({ skipped: false, frame, activityId });
    }
  }

  if (!STYLES.has(style)) {
    return NextResponse.json(
      { error: "style must be gray|xray|metallic|bone" },
      { status: 400 }
    );
  }

  try {
    const buf = await readFile(anatomyPlatePath(activityId, frame, style));
    return new NextResponse(buf, {
      status: 200,
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    let reason = "not found";
    try {
      const raw = await readFile(anatomySkipPath(activityId, frame), "utf8");
      const parsed = JSON.parse(raw) as { reason?: string };
      reason = parsed.reason || "no pose";
    } catch {
      /* plate not baked yet */
    }
    return NextResponse.json({ error: "not found", reason }, { status: 404 });
  }
}
