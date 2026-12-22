#!/usr/bin/env bash
# usage: run.sh <clip> [render args...]   (prep + render using movements.json)
set -euo pipefail
cd "$(dirname "$0")/../.."
clip="$1"; shift
read -r frame margin model extra < <(python3 -c "import json,sys;c=json.load(open('scripts/archive-thumbs/movements.json'))['clips']['$clip'];print(c['frame'],c.get('margin',1.5),c.get('matteModel','u2net_human_seg'), ('--crop '+c['crop']+' --w %d --h %d'%tuple(c['comp'])) if 'crop' in c else '')")
scripts/scan-truth/.venv/bin/python scripts/archive-thumbs/prep.py frame "$clip" "$frame" --margin "$margin" --model "$model" $extra 2>&1 | tail -1
npx tsx scripts/archive-thumbs/render.mts "$clip" "$@" 2>&1 | tail -2
