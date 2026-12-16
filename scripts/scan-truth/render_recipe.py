#!/usr/bin/env python3
"""CLI: render a frost-lab recipe JSON → stills + MP4."""

from __future__ import annotations

import argparse
import json
import shutil
from pathlib import Path
from typing import Optional

from frost_recipe import load_recipe, render_recipe, render_still, pack_paths, default_knobs, _deep_merge


def main(argv: Optional[list[str]] = None) -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("recipe", type=Path, help="Recipe JSON path")
    p.add_argument("-o", type=Path, default=None, help="Output dir (default: pack/_frost-lab/<name>)")
    p.add_argument("--pack", type=Path, default=None, help="Override pack root")
    p.add_argument("--still-only", action="store_true", help="Render first beat still only")
    p.add_argument("--beat", type=int, default=0, help="Beat index for --still-only")
    args = p.parse_args(argv)

    recipe = load_recipe(args.recipe)
    pack = (args.pack or Path(recipe.get("pack") or Path.home() / "Downloads" / "mova-scan-truth")).expanduser()
    name = recipe.get("name") or args.recipe.stem
    out_dir = args.o or (pack / "_frost-lab" / name)
    if out_dir.exists() and not args.still_only:
        # keep prior exports; write into fresh subfolder timestamp-free overwrite of stills
        for child in out_dir.glob("*.png"):
            child.unlink()
        shutil.rmtree(out_dir / "_cut", ignore_errors=True)

    if args.still_only:
        paths = pack_paths(pack)
        defaults = _deep_merge(default_knobs(), recipe.get("defaults") or {})
        beat = (recipe.get("sequence") or [])[args.beat]
        knobs = _deep_merge(defaults, {k: v for k, v in beat.items() if k not in ("angle", "hub")})
        out_dir.mkdir(parents=True, exist_ok=True)
        frame = render_still(paths, beat["angle"], int(beat["hub"]), knobs)
        dest = out_dir / f"still-{beat['angle']}-f{int(beat['hub']):03d}.png"
        frame.save(dest)
        print(dest)
        return 0

    stills, mp4 = render_recipe(recipe, out_dir, pack=pack)
    meta = {
        "recipe": str(args.recipe),
        "stills": [str(s) for s in stills],
        "mp4": str(mp4) if mp4 else None,
    }
    (out_dir / "render_meta.json").write_text(json.dumps(meta, indent=2))
    print("stills", len(stills))
    print("mp4", mp4)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
