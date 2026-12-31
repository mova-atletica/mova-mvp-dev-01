# Scan → Truth offline matte / ghost / Vitruvian

Python CLI for the Nico shoulder reel pack. **No web app integration.**

Spec: `docs/superpowers/specs/2026-11-15-scan-truth-offline-matte-design.md`

## Setup

Requires **Python 3.10+** (3.11 recommended). Do **not** use `backend/venv`.

```bash
cd scripts/scan-truth
/opt/homebrew/bin/python3.11 -m venv .venv
source .venv/bin/activate
pip install -U pip
pip install -r requirements.txt
```

System `ffmpeg` is required for ghost **video** output.

## DualStack plank duo (offline poses + mattes)

```bash
# MediaPipe Tasks model (once):
# scripts/scan-truth/models/pose_landmarker_full.task

python bake_dual_stack_poses.py --manifest-windows
# → .tmp/plank-duo-2026-11/02-poses/{gf,trey}-poses.json

python bake_dual_stack_mattes.py --manifest-windows
# → .tmp/plank-duo-2026-11/03-mattes/{gf,trey}/
```

Lab: `/partner/dual-stack` hydrates those JSONs and trims continuous `00-source` videos.

## Fetch poses from your Mova account

Uses `SUPABASE_SERVICE_ROLE_KEY` in repo-root `.env.local` (do not commit).

```bash
python fetch_activity_poses.py --query shoulder
# writes .tmp/scan-truth/poses/*-poses.json
```

Map video frame → pose index: `pose_index ≈ round((video_frame / fps) / frameIntervalSec)`  
(side cut is ~30fps, `frameIntervalSec=0.1` → video frame **60** → pose index **20**).

Pose JSON is often **1080×1920** while export stills are **2160×3840** — `vitruvian_geometry.py` / `composite.py` scale keypoints by `plate / videoWidth|Height` automatically.

## Commands

### Matte (still)

```bash
python matte_frames.py \
  -i ~/Downloads/nico-shoulderMobility-side-cut.mp4 \
  --frame 60 \
  -o ~/Downloads/mova-scan-truth/07-matte-side.png \
  --mask .tmp/scan-truth/07-matte-side-mask.png
```

Or from an existing still:

```bash
python matte_frames.py -i ~/Downloads/mova-scan-truth/00-source-side.png \
  -o ~/Downloads/mova-scan-truth/07-matte-side.png
```

### Ghost still

```bash
python ghost_stack.py \
  -v ~/Downloads/nico-shoulderMobility-side-cut.mp4 \
  --frame 60 \
  --lags=-18,-12,-6 \
  --cache-dir ../../.tmp/scan-truth/mattes/side \
  -o ~/Downloads/mova-scan-truth/08-echo-ghost-side.png
```

### Ghost video

```bash
python ghost_stack.py \
  -v ~/Downloads/nico-shoulderMobility-side-cut.mp4 \
  --start 40 --end 90 \
  --lags=-18,-12,-6 \
  --cache-dir ../../.tmp/scan-truth/mattes/side \
  -o ~/Downloads/mova-scan-truth/08-echo-ghost-side.mp4
```

### Vitruvian geometry

With pose JSON (preferred):

```bash
python vitruvian_geometry.py \
  -p ~/Downloads/mova-scan-truth/00-source-front.png \
  --pose /path/to/poses.json --pose-frame 60 \
  -o ~/Downloads/mova-scan-truth/09-vitruvian-geo-front.png
```

Mask fallback (no pose yet):

```bash
python vitruvian_geometry.py \
  -p ~/Downloads/mova-scan-truth/00-source-side.png \
  --mask ~/Downloads/mova-scan-truth/07-matte-side.png \
  --no-degrees \
  -o ~/Downloads/mova-scan-truth/09-vitruvian-geo-side.png
```

### Composite

```bash
python composite.py \
  --plate ~/Downloads/mova-scan-truth/00-source-side.png \
  --ghost ~/Downloads/mova-scan-truth/08-echo-ghost-side.png \
  --matte ~/Downloads/mova-scan-truth/07-matte-side.png \
  --vitruvian --mask ~/Downloads/mova-scan-truth/07-matte-side.png \
  -o ~/Downloads/mova-scan-truth/10-composite-side.png
```

### Frost lab (recipe → stills / MP4 + sound)

WYSIWYG Partner UI: `/partner/frost-lab` (sticky preview, per-beat overrides, Play).

Sound design (Nico-scoped):
- Drum machine grid = sequence beats (procedural kick/snare/hat/perc)
- Pose synth: joint angle/height → pitch in chosen key/scale
- Drone: hip–shoulder / shoulder width / body Y
- Clock: BPM + beats-per-cut (or free `hold_s`)

Export from UI: PNG, recipe JSON, WAV stem. Then:

```bash
python render_recipe.py recipes/frost-01-peek-clean.json
python mux_frost_audio.py --video ~/Downloads/mova-scan-truth/_frost-lab/.../out.mp4 \
  --audio ~/Downloads/frost-lab-nico.wav -o ~/Downloads/frost-final.mp4
```

Optional: `MOVA_SCAN_TRUTH_PACK` for the Next asset API.

Starter recipes: `recipes/frost-01-peek-clean.json`, `frost-02-skeleton-peek.json`, `frost-03-wide-soft.json`.

### Draw overlays from poses + visualConfig

No video keying — paints skeleton / mobility from the activity preset:

```bash
python draw_overlays.py \
  --pose ../../.tmp/scan-truth/poses/nico-shoulder-side-poses.json \
  --visual-config ../../.tmp/scan-truth/visual-configs/Nico_shoulder_side-visual_config.json \
  --video-frame 60 \
  --plate ~/Downloads/mova-scan-truth/_v7.3/hubs/clean-side-f060.png \
  -o /tmp/truth-live.png
```

### Frost glass cutout

```bash
python frost_glass.py cutout \
  -i ~/Downloads/mova-scan-truth/_v7.3/hubs/clean-side-f060.png \
  -o /tmp/frost-cutout.png
```

### Anatomical skeleton plates (BodyParts3D)

Local x-ray plates fitted to MediaPipe pose. This is one adult BodyParts3D
skeleton registered to the tracked body, not a scan of the subject.

Credit: BodyParts3D, © The Database Center for Life Science licensed under
CC Attribution 4.0 International

```bash
python fetch_bodyparts3d_skeleton.py
python bake_mp33_poses.py --hubs 10-260:10
python render_anatomy_plates.py --hubs 10-260:10 \
  --styles gray,xray,metallic,bone \
  --proof-dir ../../.tmp/scan-truth/anatomy-proof
# gray (fit proof): ~/Downloads/mova-scan-truth/_v7.5/anatomy/skeleton-{angle}-f{hub}.png
# x-ray:            ~/Downloads/mova-scan-truth/_v7.5/anatomy/xray/skeleton-{angle}-f{hub}.png
# metallic:         ~/Downloads/mova-scan-truth/_v7.5/anatomy/metallic/skeleton-{angle}-f{hub}.png
# bone:             ~/Downloads/mova-scan-truth/_v7.5/anatomy/bone/skeleton-{angle}-f{hub}.png
```

Frost lab `/partner/frost-lab` can peek **skeleton (anatomical)** or keep
**skeleton (HF registered)** for comparison. When an anatomical source is
selected, choose **gray (fit proof)**, **x-ray**, **metallic**, or **bone**. HF plates in
`_v7.4/reg` are unchanged.

### Mova activity plates (`/partner/frost-lab-mova`)

Saved activity poses are 2D keypoints. Anatomical plates need MediaPipe 33
image + world landmarks from the activity video. The lab bakes those locally
(same BodyParts3D fit and shaders as the Nico plates) into
`.tmp/scan-truth/anatomy/activity-<id>/` and serves them as `skeletonAnatomy`.
Frames with no detectable pose are skipped; no skeleton is invented.

```bash
python bake_activity_anatomy.py \
  -i ../../.tmp/scan-truth/frost-lab-mova/videos/<activityId>.mp4 \
  --out-dir ../../.tmp/scan-truth/anatomy/activity-<activityId> \
  --styles gray,xray,metallic,bone
```

Credit: BodyParts3D, © The Database Center for Life Science licensed under
CC Attribution 4.0 International

### Register HF skeleton → source silhouette

White-field / rembg masks → uniform scale + translate onto a white canvas so source-space overlays can sit on top:

```bash
python register_skeleton.py \
  --source ~/Downloads/mova-scan-truth/_v7.3/hubs/clean-side-f050.png \
  --skeleton ~/Downloads/mova-scan-truth/_v7.3/hf/skeleton-side-f050.png \
  --mask ../../.tmp/scan-truth/mattes/side/000050.png \
  -o /tmp/skel-reg.png --meta /tmp/skel-reg.json
```
