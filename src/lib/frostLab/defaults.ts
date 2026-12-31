import type {
  FrostKnobs,
  FrostOverlayLayer,
  FrostRecipe,
  FrostText,
  FrostTypeface,
  SoundDesign,
  StepsPerBar,
} from "./types";
import {
  DRUM_TRACKS,
  FROST_TYPEFACES,
  NICO_SKELETON_HUBS,
  normalizeAnatomyStyle,
  normalizePeekBleed,
  peekIsOn,
  totalDrumSteps,
} from "./types";

const DEFAULT_SELECTED_BONES = [
  "5-7",
  "7-9",
  "6-8",
  "8-10",
  "11-13",
  "13-15",
  "12-14",
  "14-16",
  "5-6",
  "11-12",
  "5-11",
  "6-12",
];

const DEFAULT_SELECTED_JOINTS = [
  5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
];

export function defaultOverlayLayer(
  over: Partial<FrostOverlayLayer> = {}
): FrostOverlayLayer {
  const {
    selectedBones: bonesOver,
    selectedJoints: jointsOver,
    ...rest
  } = over;
  return {
    enabled: false,
    opacity: 0.95,
    skeleton: true,
    mobility: false,
    showBones: true,
    showJoints: true,
    boneColor: "#00ff00",
    jointColor: "#00ff00",
    axisColor: "#ffffff",
    boneWeight: 2,
    jointSize: 4,
    boneLineStyle: "solid",
    ...rest,
    selectedBones:
      bonesOver !== undefined ? bonesOver : [...DEFAULT_SELECTED_BONES],
    selectedJoints:
      jointsOver !== undefined ? jointsOver : [...DEFAULT_SELECTED_JOINTS],
  };
}

const ROBOTO_IDS = new Set(FROST_TYPEFACES.map((f) => f.id));

export function defaultFrostText(
  text = "scan",
  over: Partial<FrostText> = {}
): FrostText {
  const typeface = (
    over.typeface && ROBOTO_IDS.has(over.typeface as FrostTypeface)
      ? over.typeface
      : "roboto"
  ) as FrostTypeface;
  return {
    text,
    xFrac: 0.04,
    yFrac: 0.06,
    sizePx: 22,
    ...over,
    typeface,
    color: over.color?.trim() ? over.color : "#ffffff",
  };
}

function emptySteps(n: number): boolean[] {
  return Array.from({ length: n }, () => false);
}

function patternFor(
  n: number,
  stepsPerBar: StepsPerBar
): SoundDesign["drums"]["tracks"] {
  // Classic 4/4: kick 1+3, snare 2+4, hats on every step (or 8ths when subdivided)
  const beat = (i: number) => i % stepsPerBar;
  return {
    kick: emptySteps(n).map((_, i) => {
      const b = beat(i);
      return b === 0 || b === stepsPerBar / 2;
    }),
    snare: emptySteps(n).map((_, i) => {
      const b = beat(i);
      return b === stepsPerBar / 4 || b === (3 * stepsPerBar) / 4;
    }),
    hat: emptySteps(n).map((_, i) =>
      stepsPerBar >= 8 ? i % Math.max(1, stepsPerBar / 8) === 0 : true
    ),
    perc: emptySteps(n).map((_, i) => beat(i) === stepsPerBar - 1),
  };
}

export function defaultSoundDesign(_sequenceHint = 8): SoundDesign {
  // 2 bars of 4/4 in quarter notes = 8 beats; one peek per beat
  const bars = 2;
  const stepsPerBar: StepsPerBar = 4;
  const n = bars * stepsPerBar;
  return {
    enabled: true,
    bpm: 96,
    syncHoldToBpm: true,
    snapVisualToKick: true,
    drums: {
      bars,
      stepsPerBar,
      stepsPerCut: 1,
      tracks: patternFor(n, stepsPerBar),
      gains: { kick: 0.9, snare: 0.7, hat: 0.35, perc: 0.5 },
      sampleNames: {},
    },
    synth: {
      enabled: true,
      joint: "left_shoulder",
      keyRoot: 9,
      scale: "minor",
      octave: 3,
      gain: 0.18,
    },
    drone: {
      enabled: true,
      source: "hip_shoulder",
      keyRoot: 9,
      scale: "minor",
      gain: 0.08,
    },
    masterGain: 0.85,
  };
}

/** Resize / rebuild drum grid when bars or subdivision change. */
export function resizeDrumGrid(
  sound: SoundDesign,
  bars: number,
  stepsPerBar: StepsPerBar,
  fillDefaultPattern = false
): SoundDesign {
  const n = Math.max(1, bars) * stepsPerBar;
  const prev = sound.drums.tracks;
  const tracks = fillDefaultPattern
    ? patternFor(n, stepsPerBar)
    : (Object.fromEntries(
        DRUM_TRACKS.map((id) => {
          const row = prev[id] || [];
          return [id, Array.from({ length: n }, (_, i) => row[i] ?? false)];
        })
      ) as SoundDesign["drums"]["tracks"]);

  let stepsPerCut = sound.drums.stepsPerCut || stepsPerBar / 4 || 1;
  // keep cut on a musical boundary
  if (stepsPerCut > n) stepsPerCut = stepsPerBar;
  if (stepsPerBar % stepsPerCut !== 0) {
    // snap to nearest divisor
    const divisors = [1, 2, 4, 8, 16].filter((d) => d <= stepsPerBar && stepsPerBar % d === 0);
    stepsPerCut = divisors.reduce((best, d) =>
      Math.abs(d - stepsPerCut) < Math.abs(best - stepsPerCut) ? d : best
    );
  }

  return {
    ...sound,
    drums: {
      ...sound.drums,
      bars: Math.max(1, bars),
      stepsPerBar,
      stepsPerCut,
      tracks,
    },
  };
}

/** @deprecated — use resizeDrumGrid */
export function resizeDrumSteps(sound: SoundDesign, steps: number): SoundDesign {
  const spb = sound.drums.stepsPerBar || 8;
  const bars = Math.max(1, Math.ceil(steps / spb));
  return resizeDrumGrid(sound, bars, spb);
}

export const defaultFrostKnobs = (): FrostKnobs => ({
  surface: { blur: 34, grain: 14, desat: 0.92, mono: true },
  peek: {
    enabled: true,
    xFrac: 0.48,
    yFrac: 0.1,
    wFrac: 0.3,
    hFrac: 0.4,
    source: "clean",
    blur: 0,
    grain: 4,
    grade: "warm",
    gradeStrength: 0.35,
    bleed: ["right"],
    bleedPx: 220,
  },
  anatomyStyle: "gray",
  behind: { source: "ghost", invert: false, color: false },
  ghost: {
    lags: [-18, -12, -6, 0],
    spreadPx: 4,
    tintStrength: 0.7,
    streak: true,
  },
  overlays: {
    behindGlass: defaultOverlayLayer(),
    peek: defaultOverlayLayer({ enabled: false }),
    overGlass: defaultOverlayLayer(),
  },
  chrome: {
    border: 2,
    reticle: true,
    texts: [
      {
        text: "who\nare\nyou",
        xFrac: 0.04,
        yFrac: 0.06,
        sizePx: 22,
        typeface: "roboto",
        color: "#ffffff",
      },
    ],
  },
  invertFrame: false,
  hold_s: 0.4,
});

export const starterRecipe = (): FrostRecipe => {
  // 8 peeks = 8 beats (2 bars of 4/4)
  const sequence = [
    { angle: "side" as const, hub: 40 },
    { angle: "side" as const, hub: 80 },
    { angle: "side" as const, hub: 120 },
    { angle: "side" as const, hub: 160 },
    { angle: "front" as const, hub: 80 },
    { angle: "front" as const, hub: 120 },
    { angle: "front" as const, hub: 160 },
    { angle: "front" as const, hub: 200 },
  ];
  return {
    version: 1,
    name: "frost-lab-nico",
    pack: "~/Downloads/mova-scan-truth",
    defaults: defaultFrostKnobs(),
    sequence,
    sound: defaultSoundDesign(sequence.length),
  };
};

export function mergeKnobs(
  base: FrostKnobs,
  over?: Partial<FrostKnobs> | null
): FrostKnobs {
  if (!over) return base;
  return {
    surface: { ...base.surface, ...over.surface },
    peek: {
      ...base.peek,
      ...over.peek,
      enabled: peekIsOn({
        enabled: over.peek?.enabled ?? base.peek.enabled,
      }),
      bleedPx: over.peek?.bleedPx ?? base.peek.bleedPx ?? 180,
      bleed: normalizePeekBleed(over.peek?.bleed ?? base.peek.bleed),
    },
    anatomyStyle: normalizeAnatomyStyle(over.anatomyStyle ?? base.anatomyStyle),
    behind: {
      ...base.behind,
      ...over.behind,
      invert: over.behind?.invert ?? base.behind.invert ?? false,
      color: over.behind?.color ?? base.behind.color ?? false,
    },
    ghost: { ...base.ghost, ...over.ghost },
    overlays: {
      behindGlass: defaultOverlayLayer({
        ...base.overlays?.behindGlass,
        ...over.overlays?.behindGlass,
      }),
      peek: defaultOverlayLayer({
        ...base.overlays?.peek,
        ...over.overlays?.peek,
      }),
      overGlass: defaultOverlayLayer({
        ...base.overlays?.overGlass,
        ...over.overlays?.overGlass,
      }),
    },
    chrome: {
      ...base.chrome,
      ...over.chrome,
      texts: (over.chrome?.texts ?? base.chrome.texts).map((t) =>
        defaultFrostText(t.text, t)
      ),
    },
    invertFrame: over.invertFrame ?? base.invertFrame,
    hold_s: over.hold_s ?? base.hold_s,
  };
}

export { NICO_SKELETON_HUBS, totalDrumSteps };
