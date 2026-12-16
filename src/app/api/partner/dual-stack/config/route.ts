import { mkdir, readFile, writeFile } from "fs/promises";
import { NextRequest, NextResponse } from "next/server";
import {
  dualStackConfigPath,
  dualStackConfigsDir,
} from "../../../../../lib/dualStack/packPaths";
import {
  defaultSlideConfig,
  normalizeSlideConfig,
  type DualStackSlideConfig,
} from "../../../../../../reels/src/plankDuo/types";
import { dualStackDevOnly } from "../../../../../lib/dualStack/devOnly";

export const runtime = "nodejs";

function isConfig(v: unknown): v is DualStackSlideConfig {
  return (
    !!v &&
    typeof v === "object" &&
    (v as DualStackSlideConfig).version === 1 &&
    typeof (v as DualStackSlideConfig).slug === "string"
  );
}

/** GET ?slug= — load slide config or return defaults */
export async function GET(req: NextRequest) {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  const slug = req.nextUrl.searchParams.get("slug")?.trim();
  if (!slug) {
    return NextResponse.json({ error: "slug required" }, { status: 400 });
  }
  const title = req.nextUrl.searchParams.get("title")?.trim() || slug;
  try {
    const raw = await readFile(dualStackConfigPath(slug), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (!isConfig(parsed)) {
      return NextResponse.json(
        { error: "invalid config on disk" },
        { status: 500 }
      );
    }
    return NextResponse.json({
      config: normalizeSlideConfig(parsed),
      source: "disk",
    });
  } catch {
    const dur = Number(req.nextUrl.searchParams.get("durationSec")) || 4;
    return NextResponse.json({
      config: defaultSlideConfig(slug, title, dur),
      source: "default",
    });
  }
}

/** PUT — save slide config JSON into pack slideConfigs/ */
export async function PUT(req: NextRequest) {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }
  const config = (body as { config?: unknown })?.config ?? body;
  if (!isConfig(config)) {
    return NextResponse.json(
      { error: "body must be DualStackSlideConfig (version 1)" },
      { status: 400 }
    );
  }
  try {
    await mkdir(dualStackConfigsDir(), { recursive: true });
    const dest = dualStackConfigPath(config.slug);
    const normalized = normalizeSlideConfig(config);
    // Strip live pose payloads before persist (re-hydrate from 02-poses/)
    const toSave: DualStackSlideConfig = {
      ...normalized,
      footer: undefined,
      gf: {
        ...normalized.gf,
        poses: null,
        poseTimestamps: null,
      },
      trey: {
        ...normalized.trey,
        poses: null,
        poseTimestamps: null,
      },
    };
    await writeFile(dest, JSON.stringify(toSave, null, 2), "utf8");
    return NextResponse.json({ ok: true, path: dest });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: "save failed", detail: msg }, { status: 500 });
  }
}
