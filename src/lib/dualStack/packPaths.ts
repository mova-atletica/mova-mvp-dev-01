import path from "path";

/** Content pack root (local lab — not committed binaries). */
export function dualStackPackRoot(): string {
  return path.join(process.cwd(), ".tmp", "plank-duo-2026-11");
}

export function dualStackManifestPath(): string {
  return path.join(dualStackPackRoot(), "MANIFEST.csv");
}

export function dualStackConfigsDir(): string {
  return path.join(dualStackPackRoot(), "slideConfigs");
}

export function dualStackConfigPath(slug: string): string {
  const safe = slug.replace(/[^a-z0-9-_]/gi, "");
  return path.join(dualStackConfigsDir(), `${safe}.json`);
}

export function dualStackClipsDir(slug: string): string {
  const safe = slug.replace(/[^a-z0-9-_]/gi, "");
  return path.join(dualStackPackRoot(), "01-clips", safe);
}

export function dualStackSourceDir(): string {
  return path.join(dualStackPackRoot(), "00-source");
}

export function dualStackSourcePath(fileName: string): string {
  const base = path.basename(fileName);
  return path.join(dualStackSourceDir(), base);
}

export function dualStackPosesDir(): string {
  return path.join(dualStackPackRoot(), "02-poses");
}

/** Offline bake: gf-poses.json / trey-poses.json */
export function dualStackPosesPath(who: "gf" | "trey"): string {
  return path.join(dualStackPosesDir(), `${who}-poses.json`);
}

export function dualStackMattesDir(who: "gf" | "trey"): string {
  return path.join(dualStackPackRoot(), "03-mattes", who);
}

export function dualStackMatteProgressPath(who: "gf" | "trey"): string {
  return path.join(dualStackMattesDir(who), "progress.json");
}

export function dualStackMatteFramePath(
  who: "gf" | "trey",
  frame: number
): string {
  const f = Math.max(0, Math.floor(frame));
  return path.join(dualStackMattesDir(who), `${f.toString().padStart(6, "0")}.png`);
}

export function dualStackPoseBakeProgressPath(): string {
  return path.join(dualStackPosesDir(), "progress.json");
}

export function scanTruthPython(): string {
  return path.join(
    process.cwd(),
    "scripts",
    "scan-truth",
    ".venv",
    "bin",
    "python"
  );
}

export function dualStackBakePosesScript(): string {
  return path.join(
    process.cwd(),
    "scripts",
    "scan-truth",
    "bake_dual_stack_poses.py"
  );
}

export function dualStackBakeMattesScript(): string {
  return path.join(
    process.cwd(),
    "scripts",
    "scan-truth",
    "bake_dual_stack_mattes.py"
  );
}

/** Public URL for continuous source via asset API. */
export function dualStackSourceApiUrl(fileName: string): string {
  const q = new URLSearchParams({ kind: "source", file: path.basename(fileName) });
  return `/api/partner/dual-stack/asset?${q}`;
}

export function dualStackPosesApiUrl(who: "gf" | "trey"): string {
  const q = new URLSearchParams({ kind: "poses", who });
  return `/api/partner/dual-stack/asset?${q}`;
}
