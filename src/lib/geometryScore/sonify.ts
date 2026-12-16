import type {
  GeometryScaleName,
  GeometryScoreSound,
  NormPoint,
  ScorePrimitive,
  ScrubFrame,
  SonifyHit,
} from "./types";
import { KEY_ROOT_LABELS } from "./types";

const SCALE_INTERVALS: Record<GeometryScaleName, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  pentatonic: [0, 3, 5, 7, 10],
};

const NOTE_NAMES = [
  "C",
  "C#",
  "D",
  "D#",
  "E",
  "F",
  "F#",
  "G",
  "G#",
  "A",
  "A#",
  "B",
];

/** Invert y (top = high pitch) → 0–1 control. */
export function yToControl(y: number): number {
  return Math.min(1, Math.max(0, 1 - y));
}

export function midiFromControl(
  t: number,
  keyRoot: number,
  scale: GeometryScaleName,
  octave: number
): number {
  const intervals = SCALE_INTERVALS[scale] || SCALE_INTERVALS.minor;
  const deg = Math.floor(Math.min(0.999, Math.max(0, t)) * intervals.length);
  const oct = octave + Math.floor(t * 2);
  return 12 * oct + (keyRoot % 12) + intervals[deg];
}

export function midiToNoteName(midi: number): string {
  const n = ((Math.round(midi) % 12) + 12) % 12;
  const oct = Math.floor(Math.round(midi) / 12) - 1;
  return `${NOTE_NAMES[n]}${oct}`;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function hitFromY(
  primitiveId: string,
  y: number,
  sound: GeometryScoreSound,
  transient?: boolean
): SonifyHit {
  const ctrl = yToControl(y);
  const midi = midiFromControl(
    ctrl,
    sound.keyRoot,
    sound.scale,
    sound.octave
  );
  return {
    primitiveId,
    y,
    midi,
    noteName: midiToNoteName(midi),
    transient,
  };
}

/** Segment ∩ vertical line x = scrubX → points (3 for vertical chord). */
function intersectSegment(
  a: NormPoint,
  b: NormPoint,
  scrubX: number,
  vertical: boolean | undefined
): { pts: NormPoint[]; verticalHit: boolean } {
  if (vertical || Math.abs(a.x - b.x) < 0.008) {
    const x = (a.x + b.x) / 2;
    if (Math.abs(x - scrubX) > 0.012) return { pts: [], verticalHit: true };
    return {
      pts: [a, { x, y: (a.y + b.y) / 2 }, b],
      verticalHit: true,
    };
  }
  const minX = Math.min(a.x, b.x);
  const maxX = Math.max(a.x, b.x);
  if (scrubX < minX - 1e-6 || scrubX > maxX + 1e-6) {
    return { pts: [], verticalHit: false };
  }
  const t = (scrubX - a.x) / (b.x - a.x);
  if (t < -1e-6 || t > 1 + 1e-6) return { pts: [], verticalHit: false };
  return {
    pts: [{ x: scrubX, y: a.y + t * (b.y - a.y) }],
    verticalHit: false,
  };
}

function intersectPolyline(
  points: NormPoint[],
  scrubX: number
): NormPoint[] {
  const hits: NormPoint[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    if (scrubX < minX - 1e-6 || scrubX > maxX + 1e-6) continue;
    if (Math.abs(b.x - a.x) < 1e-8) {
      if (Math.abs(a.x - scrubX) < 0.01) {
        hits.push({ x: scrubX, y: (a.y + b.y) / 2 });
      }
      continue;
    }
    const t = (scrubX - a.x) / (b.x - a.x);
    if (t < -1e-6 || t > 1 + 1e-6) continue;
    hits.push({ x: scrubX, y: a.y + t * (b.y - a.y) });
  }
  const out: NormPoint[] = [];
  for (const h of hits) {
    if (out.some((o) => Math.abs(o.y - h.y) < 0.01)) continue;
    out.push(h);
  }
  return out.slice(0, 2);
}

export function hitsAtScrub(
  primitives: ScorePrimitive[],
  scrubX: number,
  sound: GeometryScoreSound
): SonifyHit[] {
  const hits: SonifyHit[] = [];
  for (const p of primitives) {
    if (p.kind === "segment") {
      const { pts, verticalHit } = intersectSegment(
        p.a,
        p.b,
        scrubX,
        p.vertical
      );
      for (const pt of pts) {
        hits.push(hitFromY(p.id, pt.y, sound, verticalHit));
      }
    } else {
      for (const pt of intersectPolyline(p.points, scrubX)) {
        hits.push(hitFromY(p.id, pt.y, sound, false));
      }
    }
  }
  return hits;
}

export type ScheduledNote = {
  timeSec: number;
  midi: number;
  noteName: string;
  durationSec: number;
  transient: boolean;
};

/**
 * Edge-trigger notes when the playhead first touches each primitive
 * (verticals → up to 3 simultaneous; arcs → each distinct crossing).
 */
export function buildNoteSchedule(
  primitives: ScorePrimitive[],
  sound: GeometryScoreSound,
  samples = 320
): ScheduledNote[] {
  const dur = Math.max(0.5, sound.scrubDurationSec);
  const events: ScheduledNote[] = [];
  const activeKeys = new Set<string>();

  for (let i = 0; i <= samples; i++) {
    const scrubX = i / samples;
    const hits = hitsAtScrub(primitives, scrubX, sound);
    const nowKeys = new Set<string>();

    for (const h of hits) {
      const key = h.transient
        ? `${h.primitiveId}:vert:${Math.round(h.y * 100)}`
        : `${h.primitiveId}:${Math.round(h.y * 50)}`;
      nowKeys.add(key);
      if (activeKeys.has(key)) continue;
      events.push({
        timeSec: scrubX * dur,
        midi: h.midi,
        noteName: h.noteName,
        durationSec: h.transient ? 0.14 : 0.22,
        transient: Boolean(h.transient),
      });
    }
    activeKeys.clear();
    for (const k of nowKeys) activeKeys.add(k);
  }

  return events.sort((a, b) => a.timeSec - b.timeSec);
}

export function scrubFrameAt(
  primitives: ScorePrimitive[],
  t: number,
  sound: GeometryScoreSound
): ScrubFrame {
  const hits = hitsAtScrub(primitives, Math.min(1, Math.max(0, t)), sound);
  const noteLabels = [...new Set(hits.map((h) => h.noteName))];
  return { t, hits, noteLabels };
}

export function keyLabel(sound: GeometryScoreSound): string {
  const root = KEY_ROOT_LABELS[((sound.keyRoot % 12) + 12) % 12] ?? "C";
  return `${root} ${sound.scale}`;
}
