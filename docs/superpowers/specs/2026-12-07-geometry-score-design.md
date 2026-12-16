# Geometry Score — design

**Date:** 2026-12-07  
**Status:** Approved for feasibility build  
**Home:** `mova-mvp-dev-01` partner lab + Remotion export (Parque port later)

## Goal

Freeze a video/photo frame with pose geometry, scrub left→right as a visual score, play harmonic tones (Tone.js, keyed scale), export with in-frame glass HUD (notes, key, scrub readout).

## Decisions

| Topic | Choice |
|-------|--------|
| Surface | Partner lab `/partner/geometry-score` + Remotion `GeometryScore` |
| Export look | Plate + geometry + playhead dots + glass HUD |
| Geometry | Auto mobility axes/arcs + author strokes (2-joint segment, 3-joint triangle, H/V axis from joint) |
| Media | Upload **or** hydrate activity |
| Sound | Tone.js |
| Triangles | Sonify as three edges |
| Verticals | Transient chord/arp from endpoints + midpoint |
| Notion / content calendar | Deferred |

## Recipe

`GeometryScoreRecipe` JSON drives preview and Remotion (see `src/lib/geometryScore/types.ts`). Geometry strokes store joint names; always re-resolve from pose at `frameIndex`.

## Sonify

1. Pose + recipe → normalized `ScorePrimitive[]` (segments, sampled arcs).  
2. Scrub `t ∈ [0,1]` → vertical playhead at `x = t`.  
3. Intersections → `y` inverted → scale degree → MIDI.  
4. Near-vertical (`|Δx| < ε`) → one-shot top/mid/bottom chord.  
5. Arcs → 0–2 intersections at `x`.

## Non-goals (v1)

Freehand draw, multi-frame scores, Parque shell, Frost Web Audio engine, consumer Atlética UI, Notion brief.
