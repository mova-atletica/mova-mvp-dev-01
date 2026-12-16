import type { GeometryScoreRecipe } from "./types";

export function defaultGeometryScoreRecipe(
  name = "Geometry Score"
): GeometryScoreRecipe {
  return {
    version: 1,
    name,
    source: null,
    frameIndex: 0,
    geometry: {
      auto: {
        mobilityAxes: true,
        mobilityArcs: true,
      },
      strokes: [],
    },
    sound: {
      keyRoot: 0, // C
      scale: "minor",
      octave: 3,
      scrubDurationSec: 4,
    },
    hud: {
      showNotes: true,
      showKey: true,
      showScrubReadout: true,
    },
  };
}
