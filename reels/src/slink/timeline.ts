/**
 * Alix Perez — Slink from ~1:06 @ 172 BPM.
 *
 * Chin (elbows closed) → every snare. At this BPM that tracks as
 * one hit per quarter (interval 1); prior interval-2 felt like every other snare
 * when counting the break / half-time feel.
 *
 * 4×4 tiles → every eighth: 1 & 2 & 3 & 4 &  (16 cells = 2 bars).
 */
export const SLINK_BPM = 172;
export const SLINK_FPS = 30;

/** Quarters between chin/snare hits (1 = every quarter = every snare). */
export const SNARE_INTERVAL_BEATS = 1;
/** First snare as 0-indexed quarter (0 = downbeat of the loop). */
export const FIRST_SNARE_BEAT = 0;
/** Chin period in quarters (= snare interval). */
export const BEATS_PER_REP = SNARE_INTERVAL_BEATS;

/** Tile reveal subdivision: 0.5 = eighth notes (1 & 2 & 3 & 4 &). */
export const GRID_INTERVAL_BEATS = 0.5;

export const GRID_COLS = 4;
export const GRID_ROWS = 4;
export const GRID_CELLS = GRID_COLS * GRID_ROWS; // 16

/**
 * Cut list in *snare index* (0 = first snare / chin).
 * With interval 1, snare index ≈ quarter index.
 *   0–3   continuous sped reps (1 bar, chin every quarter)
 *   4–7   continuous (2nd bar)
 *   8–11  ghosts
 *   12–13 shrink
 *   14    grid starts (tiles on 8ths from here)
 *   hold after 16 eighths
 *   sting / end
 */
export const SNARE_CUTS = {
  hudIn: 0,
  eighthBarStart: 0,
  eighthBarEnd: 4,
  quarterBarStart: 4,
  quarterBarEnd: 8,
  ghostBarStart: 8,
  ghostBarEnd: 12,
  shrinkStart: 12,
  shrinkEnd: 14,
  /** Grid origin as quarter-beat (snare index with interval 1). */
  gridStart: 14,
  sting: 14 + 8 + 4, // 2 bars fill + 1 bar hold ≈
  end: 14 + 8 + 4 + 1,
} as const;

/** Eighths from grid start until all 16 cells are on. */
export const GRID_FILL_EIGHTHS = GRID_CELLS; // 16 eighths = 8 quarters = 2 bars

export const SLINK_BEATS = SNARE_CUTS.end; // snare interval 1 → beats == end index
export const SLINK_BARS = SLINK_BEATS / 4;
export const SLINK_DURATION_SEC = (SLINK_BEATS * 60) / SLINK_BPM;
export const SLINK_DURATION_FRAMES = Math.round(SLINK_DURATION_SEC * SLINK_FPS);

export function beatToFrame(beat: number): number {
  return Math.round(((beat * 60) / SLINK_BPM) * SLINK_FPS);
}

export function frameToBeat(frame: number): number {
  return (frame / SLINK_FPS) * (SLINK_BPM / 60);
}

export function snareBeat(snareIndex: number): number {
  return FIRST_SNARE_BEAT + snareIndex * SNARE_INTERVAL_BEATS;
}

export function snareFrame(snareIndex: number): number {
  return beatToFrame(snareBeat(snareIndex));
}

export function snareIndexAtFrame(frame: number): number {
  const beat = frameToBeat(frame);
  if (beat < FIRST_SNARE_BEAT) return -1;
  return Math.floor((beat - FIRST_SNARE_BEAT) / SNARE_INTERVAL_BEATS);
}

export function framesPerSnare(): number {
  return Math.max(1, beatToFrame(SNARE_INTERVAL_BEATS));
}

export function platePlaybackRate(naturalRepFrames: number): number {
  const target = framesPerSnare();
  if (target <= 0 || naturalRepFrames <= 0) return 1;
  return naturalRepFrames / target;
}

export function firstSnareFrame(): number {
  return snareFrame(0);
}

export const CUTS = SNARE_CUTS;

export function beatFrame(cut: keyof typeof CUTS): number {
  return snareFrame(CUTS[cut]);
}

/** Composition frame where grid eighth `eighthIndex` (0..15) appears. */
export function gridCellAppearFrame(cellIndex: number): number {
  const originBeat = snareBeat(CUTS.gridStart);
  return beatToFrame(originBeat + cellIndex * GRID_INTERVAL_BEATS);
}

export function gridFullFrame(): number {
  return gridCellAppearFrame(GRID_CELLS - 1);
}

/**
 * Plate index: chin on every snare.
 * Uses beat-space (not rounded frames) so snare_k → exact chin + k*rep.
 * Wraps inside available plate after chin so long timelines stay valid.
 */
export function syncedPlateIndex(opts: {
  frame: number;
  chinPlateFrame: number;
  naturalRepFrames: number;
  plateCount: number;
}): number {
  const { frame, chinPlateFrame, naturalRepFrames, plateCount } = opts;
  const count = Math.max(1, plateCount);
  const beat = frameToBeat(frame);
  const snareFloat =
    (beat - FIRST_SNARE_BEAT) / Math.max(1e-6, SNARE_INTERVAL_BEATS);
  const raw = chinPlateFrame + snareFloat * naturalRepFrames;
  const span = Math.max(
    naturalRepFrames,
    count - chinPlateFrame - 1
  );
  const rel = raw - chinPlateFrame;
  const wrapped = ((rel % span) + span) % span;
  return Math.max(0, Math.min(count - 1, Math.floor(chinPlateFrame + wrapped)));
}

/** How many grid cells visible — one per eighth since gridStart. */
export function gridCellsVisible(frame: number): number {
  if (frame < gridCellAppearFrame(0)) return 0;
  if (frame >= gridFullFrame()) return GRID_CELLS;
  // Find largest cellIndex whose appear frame <= frame
  let n = 0;
  for (let i = 0; i < GRID_CELLS; i++) {
    if (frame >= gridCellAppearFrame(i)) n = i + 1;
    else break;
  }
  return n;
}

export type Phase =
  | "eighths"
  | "quarters"
  | "ghosts"
  | "shrink"
  | "grid"
  | "gridHold"
  | "sting";

export function phaseAt(frame: number): Phase {
  if (frame < beatFrame("quarterBarStart")) return "eighths";
  if (frame < beatFrame("ghostBarStart")) return "quarters";
  if (frame < beatFrame("shrinkStart")) return "ghosts";
  if (frame < beatFrame("gridStart")) return "shrink";
  if (frame < gridFullFrame()) return "grid";
  if (frame < beatFrame("sting")) return "gridHold";
  return "sting";
}

export function playingCellPlateIndex(opts: {
  frame: number;
  cellIndex: number;
  chinPlateFrame: number;
  plateCount: number;
  naturalRepFrames: number;
}): number {
  const {
    frame,
    cellIndex,
    chinPlateFrame,
    plateCount,
    naturalRepFrames,
  } = opts;
  const count = Math.max(1, plateCount);
  const beat = frameToBeat(frame);
  const snareFloat =
    (beat - FIRST_SNARE_BEAT) / Math.max(1e-6, SNARE_INTERVAL_BEATS);
  const phase = (cellIndex / GRID_CELLS) * Math.max(1, naturalRepFrames);
  const raw = chinPlateFrame + phase + snareFloat * naturalRepFrames;
  const span = Math.max(naturalRepFrames, count - chinPlateFrame - 1);
  const rel = raw - chinPlateFrame;
  const wrapped = ((rel % span) + span) % span;
  return Math.max(0, Math.min(count - 1, Math.floor(chinPlateFrame + wrapped)));
}
