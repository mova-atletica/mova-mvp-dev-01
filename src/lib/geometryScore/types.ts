/** Geometry Score recipe — partner preview + Remotion. */

export type GeometryScaleName =
  | "major"
  | "minor"
  | "dorian"
  | "pentatonic";

export type JointName =
  | "nose"
  | "left_eye"
  | "right_eye"
  | "left_ear"
  | "right_ear"
  | "left_shoulder"
  | "right_shoulder"
  | "left_elbow"
  | "right_elbow"
  | "left_wrist"
  | "right_wrist"
  | "left_hip"
  | "right_hip"
  | "left_knee"
  | "right_knee"
  | "left_ankle"
  | "right_ankle"
  | "shoulder_mid"
  | "hip_mid"
  | "body_center";

export type StrokeStyle = {
  color?: string;
  lineWidth?: number;
  opacity?: number;
};

export type GeometryStroke =
  | {
      id: string;
      type: "segment";
      joints: [JointName, JointName];
      style?: StrokeStyle;
    }
  | {
      id: string;
      type: "triangle";
      joints: [JointName, JointName, JointName];
      style?: StrokeStyle;
    }
  | {
      id: string;
      type: "axis";
      joint: JointName;
      orient: "h" | "v";
      lengthPx?: number;
      style?: StrokeStyle;
    };

export type GeometryScoreSource =
  | { kind: "activity"; activityId: string }
  | { kind: "upload"; mediaId: string };

export type GeometryScoreSound = {
  keyRoot: number;
  scale: GeometryScaleName;
  octave: number;
  scrubDurationSec: number;
};

export type GeometryScoreHud = {
  showNotes: boolean;
  showKey: boolean;
  showScrubReadout: boolean;
};

export type GeometryScoreRecipe = {
  version: 1;
  name: string;
  source: GeometryScoreSource | null;
  frameIndex: number;
  geometry: {
    auto: {
      mobilityAxes: boolean;
      mobilityArcs: boolean;
    };
    strokes: GeometryStroke[];
  };
  sound: GeometryScoreSound;
  hud: GeometryScoreHud;
};

/** Normalized [0,1] plate space (x right, y down). */
export type NormPoint = { x: number; y: number };

export type ScorePrimitive =
  | {
      id: string;
      kind: "segment";
      a: NormPoint;
      b: NormPoint;
      color: string;
      vertical?: boolean;
    }
  | {
      id: string;
      kind: "polyline";
      points: NormPoint[];
      color: string;
    };

export type SonifyHit = {
  primitiveId: string;
  /** Normalized y (0 top … 1 bottom) */
  y: number;
  midi: number;
  noteName: string;
  /** Vertical edge → chord members share same time */
  transient?: boolean;
};

export type ScrubFrame = {
  t: number;
  hits: SonifyHit[];
  noteLabels: string[];
};

export const KEY_ROOT_LABELS = [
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
] as const;

export const CONNECTABLE_JOINTS: JointName[] = [
  "left_shoulder",
  "right_shoulder",
  "left_elbow",
  "right_elbow",
  "left_wrist",
  "right_wrist",
  "left_hip",
  "right_hip",
  "left_knee",
  "right_knee",
  "left_ankle",
  "right_ankle",
  "nose",
  "shoulder_mid",
  "hip_mid",
  "body_center",
];
