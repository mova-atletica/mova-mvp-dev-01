# Geometry Score Implementation Plan

> **For agentic workers:** Feasibility slice — partner preview + Tone scrub + Remotion HUD. No Notion.

**Goal:** Prove content-ready Geometry Score: pick frame → geometry → hear L→R scrub → see glass HUD composition.

**Architecture:** Shared pure score math in `src/lib/geometryScore/*`; Tone scrub engine for preview; Remotion `GeometryScore` for HUD export look; partner page authors the recipe.

**Tech Stack:** Next.js partner page, Tone.js, Remotion 4, existing activity hydration + MoveNet upload.

## Global Constraints

- Partner lab must be allowlisted in `middleware.ts` (Phase A).
- Strokes store joint names, not pixels.
- Vertical policy: endpoints + mid → chord/arp transient.
- Do not modify Frost Lab sound engine.

---

### Task 1: Core types + sonify

**Files:** `src/lib/geometryScore/{types,joints,primitives,sonify,drawScore,defaults}.ts`

- [x] Recipe + primitive types
- [x] Resolve auto axes/arcs + strokes → primitives (norm space)
- [x] Intersections at scrub x; vertical detection; midi mapping
- [x] Canvas draw helpers (geometry + playhead dots)

### Task 2: Tone scrub

**Files:** `src/lib/geometryScore/toneScrub.ts`

- [x] `npm i tone`
- [x] Schedule events along Transport for scrub duration; report progress + active notes

### Task 3: Remotion composition

**Files:** `reels/src/geometryScore/GeometryScore.tsx`, `reels/src/Root.tsx`

- [x] Composition: plate, primitives, playhead, glass HUD
- [x] Register in Root

### Task 4: Partner page

**Files:** `src/app/partner/geometry-score/page.tsx`, `middleware.ts`

- [x] Activity hydrate + upload (image/video → pose)
- [x] Frame pick, geometry toggles + connect 2/3 joints
- [x] Play Tone + canvas/Remotion preview
