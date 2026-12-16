import * as Tone from "tone";
import {
  buildNoteSchedule,
  midiToFreq,
  scrubFrameAt,
  type ScheduledNote,
} from "./sonify";
import type { GeometryScoreSound, ScorePrimitive, ScrubFrame } from "./types";

export type ToneScrubHandle = {
  stop: () => void;
  getProgress: () => number;
};

export async function playGeometryScrub(opts: {
  primitives: ScorePrimitive[];
  sound: GeometryScoreSound;
  onFrame?: (frame: ScrubFrame) => void;
  onDone?: () => void;
}): Promise<ToneScrubHandle> {
  await Tone.start();
  Tone.Transport.stop();
  Tone.Transport.cancel(0);
  Tone.Transport.seconds = 0;

  const { primitives, sound } = opts;
  const dur = Math.max(0.5, sound.scrubDurationSec);
  const schedule = buildNoteSchedule(primitives, sound);

  const synth = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "triangle" },
    envelope: { attack: 0.01, decay: 0.15, sustain: 0.15, release: 0.35 },
  }).toDestination();
  synth.volume.value = -8;

  const part = new Tone.Part((time, note) => {
    const n = note as ScheduledNote;
    const freq = midiToFreq(n.midi);
    synth.triggerAttackRelease(
      freq,
      n.durationSec,
      time,
      n.transient ? 0.7 : 0.45
    );
  }, schedule.map((n) => [n.timeSec, n] as [number, ScheduledNote]));

  part.start(0);

  let stopped = false;
  let raf = 0;

  const tick = () => {
    if (stopped) return;
    const t = Math.min(1, Tone.Transport.seconds / dur);
    opts.onFrame?.(scrubFrameAt(primitives, t, sound));
    if (t >= 1) {
      stop();
      opts.onDone?.();
      return;
    }
    raf = requestAnimationFrame(tick);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(raf);
    part.dispose();
    synth.dispose();
    Tone.Transport.stop();
    Tone.Transport.cancel(0);
  };

  Tone.Transport.start();
  raf = requestAnimationFrame(tick);

  return {
    stop,
    getProgress: () => Math.min(1, Tone.Transport.seconds / dur),
  };
}
