# Scan → Truth offline matte + Vitruvian geometry

**Date:** 2026-11-15  
**Status:** Implemented (stills + ghost video; dedicated venv)  
**Approach:** Python CLI under `scripts/scan-truth/` (reel pack only; no web product)

## Goal

Produce person-matte **ghost / echo** outputs and **pose-accurate Vitruvian geometry** for the Nico shoulder Scan → Truth reel, offline — as **stills and short ghost videos**.

Higgsfield stays optional for parchment / style wash only. Real circle, square, arcs, degrees, and translucent body copies come from mattes + pose data — not generative guesswork.

## Non-goals

- Port MediaPipe Selfie Segmentation / Parque ghosts into the web app or Remotion product path
- Consumer-facing effect UI or `availableEffects` catalog entry
- Replacing HF style flashes already in `~/Downloads/mova-scan-truth/` (thermal, x-ray, etc.)
- Full reel timeline editor / audio / captions (ghost clip is B-roll / overlay plate for the cut)
## Context (reuse)

| Source | What we take |
|--------|----------------|
| `Mova_Parque` `BodySegmentationLayer` | Ghost FIFO semantics: N lagged cutouts, opacity decay, capture skip — **logic to mimic**, not browser runtime |
| `src/lib/effects/stats.ts` + pose JSON | Joint midpoints, mobility arcs, joint angles — geometry math in Python mirrors these |
| `~/Downloads/mova-scan-truth/` | Working pack: `00-source-*`, HF plates, NOTES (side = frame 60) |
| `backend/` Python | Precedent only (FastAPI analysis). **Do not** hang matte tooling off `advanced_analysis.py` |

## Architecture

```
scripts/scan-truth/
├── requirements.txt          # rembg, pillow, numpy, opencv-python-headless; optional onnxruntime
├── README.md                 # how to venv + run on Nico clips
├── matte_frames.py           # still or video frame(s) → RGBA cutout (+ mask PNG)
├── ghost_stack.py            # lag N cutouts → still echo plate OR per-frame ghost video
├── vitruvian_geometry.py     # pose keypoints → circle / square / axes / arcs overlay
└── composite.py              # plate + ghosts + geometry → still and/or video

# Local / gitignored working data (not committed binaries by default)
.tmp/scan-truth/              # mattes, masks, frame caches, intermediates
scripts/scan-truth/.venv/     # dedicated env (see Dependencies)
```

Output targets land in the existing pack (or `.tmp` then copy):

```
~/Downloads/mova-scan-truth/
  07-matte-side.png / 07-matte-front.png     # RGBA cutouts
  08-echo-ghost-side.png                     # lagged person ghosts still
  08-echo-ghost-side.mp4                     # moving ghost trail over plate (same lag/decay)
  09-vitruvian-geo-side.png                  # parchment or source + true geometry
  09-vitruvian-geo-front.png
```
## Pipeline

1. **Matte** — `matte_frames.py`  
   - Input: source still or video + frame index (side default **60**).  
   - Model: `rembg` with `u2net_human_seg` (first choice). Escalate to stronger rembg model / SAM2 only if edges fail hair/band.  
   - Output: RGBA cutout + optional binary/soft mask PNG, same pixel size as source.

2. **Ghost stack** — `ghost_stack.py`  
   - Inputs: video, lag offsets e.g. `[-18, -12, -6]` (tunable), decay, optional frame range.  
   - Matte lag frames (cache RGBA under `.tmp/scan-truth/mattes/`); composite oldest→newest under current cutout with decaying alpha (Parque-like `ghostDecay`).  
   - Plate: original frame or HF parchment still behind.  
   - **Still mode:** one echo plate at frame `T` (default side **60**) → PNG.  
   - **Video mode:** for each frame in `[start, end]` (or full clip), rebuild the FIFO stack and write frames → H.264 MP4 via OpenCV or ffmpeg. Cache mattes so video isn’t re-segmenting every pass.

3. **Vitruvian geometry** — `vitruvian_geometry.py`  
   - Input: pose keypoints for the same frame (from session export / MoveNet JSON already used by Remotion).  
   - Center: `body_center` = midpoint of shoulder_mid and hip_mid (confidence-gated).  
   - Radius: max of (approx stature nose→ankle mid, wrist–wrist half-span) in 2D — document that side view underestimates classical Vitruvian; front is preferred for circle/square.  
   - Draw: thin circle, axis-aligned square, optional cross axes, shoulder mobility arc; **no AI text**.  
   - Degrees: only from real joint triples (same formulas as `stats.ts`), labeled sparsely.  
   - v1: stills; per-frame video overlay is a fast follow if poses are dense.

4. **Composite** — `composite.py`  
   - Layer order (bottom→top): plate → ghost stack → Vitruvian geometry → optional Mova annotation/skeleton export still.  
   - CLI flags for which layers on/off so we can A/B vs HF `04-echo` / `05-vitruvian-*`.  
   - Same still vs video modes as ghost stack.

## Dependencies

**Use a new venv — do not reuse `backend/venv`.**

| | `backend/venv` | `scripts/scan-truth/.venv` |
|--|----------------|----------------------------|
| Python | **3.8.0** | Prefer **3.10+** (install via pyenv if needed; machine currently only has 3.8) |
| Role | FastAPI angle/DTW analysis | rembg + Pillow + OpenCV + video encode |
| Risk if shared | rembg/onnxruntime pins fight analysis stack; bloated analysis env | Isolated; gitignored |

- Pin packages in `scripts/scan-truth/requirements.txt`.  
- Prefer CPU rembg for reproducibility; GPU optional.  
- System **ffmpeg** recommended for final MP4 mux if OpenCV encode is weak.

## Success criteria

- Side frame 60: soft person matte with usable band/hand edges (visual QA).  
- Echo **still** shows ≥3 translucent body copies at correct lag positions (not skeleton-only).  
- Echo **video** shows moving ghost trail over a short shoulder ROM window (same lag/decay).  
- Vitruvian circle/square stay locked to pose center; radius tracks athlete, not a fixed px guess.  
- Front + side geo plates (+ ghost mp4) drop into `mova-scan-truth` ready for the reel cut.  
- No changes to Next.js effect catalog or Remotion product compositor required for this milestone.
## Risks / notes

- COCO-17 lacks crown/toes — stature/armspan are approximations; bias for **front** Vitruvian.  
- rembg can chew hands/resistance band — keep mask QA step; feather lightly.  
- Pose JSON must be time-aligned with video frame index (`poseIndexAtTime` semantics).  
- HF parchment remains optional underlay; if pose lock on HF plate drifts, composite geometry on **source** plate instead.

## Implementation order

1. Dedicated `.venv` (3.10+ if available) + `requirements.txt` + README  
2. `matte_frames.py` on `00-source-side.png` / frame 60 from side video  
3. `ghost_stack.py` still mode → `08-echo-ghost-side.png`  
4. `ghost_stack.py` video mode → `08-echo-ghost-side.mp4` (short range first)  
5. `vitruvian_geometry.py` + `composite.py` → `09-*`; update `NOTES.txt`
## Out of scope follow-ups (later)

- Port Parque Selfie Seg into MVP when Echo/Vitruvian become consumer effects  
- Remotion live matte layer  
- Batch all Effect Recipes through this CLI
