import { readFile } from "fs/promises";
import { NextResponse } from "next/server";
import { dualStackManifestPath } from "../../../../../lib/dualStack/packPaths";
import type { DualStackManifestRow } from "../../../../../../reels/src/plankDuo/types";
import { dualStackDevOnly } from "../../../../../lib/dualStack/devOnly";

export const runtime = "nodejs";

/** Split CSV line; last column (notes) may contain commas. */
function splitRow(line: string, columnCount: number): string[] {
  const raw = line.split(",");
  if (raw.length <= columnCount) return raw.map((c) => c.trim());
  const head = raw.slice(0, columnCount - 1).map((c) => c.trim());
  const notes = raw.slice(columnCount - 1).join(",").trim();
  return [...head, notes];
}

function parseCsv(text: string): DualStackManifestRow[] {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = lines[0]!.split(",").map((h) => h.trim());
  const n = headers.length;
  return lines.slice(1).map((line) => {
    const cols = splitRow(line, n);
    const get = (name: string) => {
      const i = headers.indexOf(name);
      return i >= 0 ? (cols[i] ?? "").trim() : "";
    };
    return {
      slug: get("slug"),
      exercise: get("exercise"),
      carousel: get("carousel") === "yes",
      viral: get("viral") === "yes",
      gf_file: get("gf_file"),
      gf_start: Number(get("gf_start")) || 0,
      gf_end: Number(get("gf_end")) || 0,
      trey_file: get("trey_file"),
      trey_start: Number(get("trey_start")) || 0,
      trey_end: Number(get("trey_end")) || 0,
      notes: get("notes"),
    };
  });
}

/** GET — carousel rows from plank-duo MANIFEST.csv */
export async function GET() {
  const blocked = dualStackDevOnly();
  if (blocked) return blocked;
  try {
    const raw = await readFile(dualStackManifestPath(), "utf8");
    const rows = parseCsv(raw).filter((r) => r.slug && r.carousel);
    return NextResponse.json({ rows });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { error: "manifest missing", detail: msg, rows: [] },
      { status: 404 }
    );
  }
}
