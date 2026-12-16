import {
  droneControlValue,
  midiFromControl,
  midiToFreq,
  poseControlValue,
  type PoseKeypoint,
} from "./poseMusic";
import { mergeKnobs } from "./defaults";
import type {
  DrumTrackId,
  FrostBeat,
  FrostKnobs,
  SoundDesign,
} from "./types";
import {
  DRUM_TRACKS,
  drumStepDurationSec,
  totalDrumSteps,
} from "./types";

export type BeatPose = {
  angle: string;
  hub: number;
  keypoints: PoseKeypoint[];
};

export { defaultSoundDesign, resizeDrumSteps, resizeDrumGrid } from "./defaults";

export function stepsPerCut(sound: SoundDesign): number {
  return Math.max(
    1,
    sound.drums.stepsPerCut ||
      sound.beatsPerCut ||
      Math.max(1, sound.drums.stepsPerBar / 4)
  );
}

export function holdForBeat(
  defaults: FrostKnobs,
  beat: FrostBeat,
  sound: SoundDesign
): number {
  const knobs = mergeKnobs(defaults, beat);
  if (sound.syncHoldToBpm) {
    const step = drumStepDurationSec(sound.bpm, sound.drums.stepsPerBar);
    return step * stepsPerCut(sound);
  }
  return knobs.hold_s;
}

function playProceduralDrum(
  ctx: BaseAudioContext,
  dest: AudioNode,
  kind: DrumTrackId,
  t: number,
  gain: number
) {
  const g = ctx.createGain();
  g.gain.value = gain;
  g.connect(dest);

  if (kind === "kick") {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    const eg = ctx.createGain();
    eg.gain.setValueAtTime(1, t);
    eg.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    o.connect(eg);
    eg.connect(g);
    o.start(t);
    o.stop(t + 0.2);
  } else if (kind === "snare") {
    const bufSize = Math.floor(ctx.sampleRate * 0.12);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 1800;
    const eg = ctx.createGain();
    eg.gain.setValueAtTime(1, t);
    eg.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    noise.connect(bp);
    bp.connect(eg);
    eg.connect(g);
    noise.start(t);
    noise.stop(t + 0.13);
    const o = ctx.createOscillator();
    o.frequency.value = 180;
    const eg2 = ctx.createGain();
    eg2.gain.setValueAtTime(0.4, t);
    eg2.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(eg2);
    eg2.connect(g);
    o.start(t);
    o.stop(t + 0.09);
  } else if (kind === "hat") {
    const bufSize = Math.floor(ctx.sampleRate * 0.04);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 7000;
    const eg = ctx.createGain();
    eg.gain.setValueAtTime(0.6, t);
    eg.gain.exponentialRampToValueAtTime(0.001, t + 0.04);
    noise.connect(hp);
    hp.connect(eg);
    eg.connect(g);
    noise.start(t);
    noise.stop(t + 0.05);
  } else {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(680, t);
    o.frequency.exponentialRampToValueAtTime(220, t + 0.06);
    const eg = ctx.createGain();
    eg.gain.setValueAtTime(0.5, t);
    eg.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    o.connect(eg);
    eg.connect(g);
    o.start(t);
    o.stop(t + 0.09);
  }
}

function playSample(
  ctx: BaseAudioContext,
  dest: AudioNode,
  buffer: AudioBuffer,
  t: number,
  gain: number
) {
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const g = ctx.createGain();
  g.gain.value = gain;
  src.connect(g);
  g.connect(dest);
  src.start(t);
}

function playDrumHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  kind: DrumTrackId,
  t: number,
  gain: number,
  samples?: Partial<Record<DrumTrackId, AudioBuffer>>
) {
  const buf = samples?.[kind];
  if (buf) playSample(ctx, dest, buf, t, gain);
  else playProceduralDrum(ctx, dest, kind, t, gain);
}

function playSynthNote(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  t: number,
  dur: number,
  gain: number
) {
  const o = ctx.createOscillator();
  o.type = "sawtooth";
  o.frequency.value = freq;
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.setValueAtTime(900, t);
  f.frequency.exponentialRampToValueAtTime(400, t + Math.max(0.05, dur * 0.8));
  const eg = ctx.createGain();
  eg.gain.setValueAtTime(0.0001, t);
  eg.gain.exponentialRampToValueAtTime(Math.max(0.001, gain), t + 0.02);
  eg.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(f);
  f.connect(eg);
  eg.connect(dest);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function hardStopContext(ctx: AudioContext, master?: GainNode) {
  try {
    if (master) {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(0, ctx.currentTime);
    }
  } catch {
    /* ignore */
  }
  try {
    void ctx.close();
  } catch {
    /* ignore */
  }
}

/** Shared kit for live audition + pattern loop while editing. */
export class LiveDrumKit {
  ctx: AudioContext | null = null;
  master: GainNode | null = null;
  samples: Partial<Record<DrumTrackId, AudioBuffer>> = {};
  /** Raw bytes so Play can re-decode into its AudioContext (buffers aren't portable). */
  sampleRaw: Partial<Record<DrumTrackId, ArrayBuffer>> = {};
  private gen = 0;
  private timer: number | null = null;
  playingLive = false;

  private ensureCtx() {
    if (this.ctx && this.ctx.state !== "closed") return;
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.ctx.destination);
  }

  async resume() {
    this.ensureCtx();
    if (this.ctx!.state === "suspended") await this.ctx!.resume();
  }

  async loadSample(track: DrumTrackId, file: File): Promise<string> {
    await this.resume();
    const ab = await file.arrayBuffer();
    const copy = ab.slice(0);
    this.sampleRaw[track] = copy;
    this.samples[track] = await this.ctx!.decodeAudioData(copy.slice(0));
    return file.name;
  }

  /** Decode stored samples into another AudioContext (e.g. Play transport). */
  async samplesForContext(
    ctx: BaseAudioContext
  ): Promise<Partial<Record<DrumTrackId, AudioBuffer>>> {
    const out: Partial<Record<DrumTrackId, AudioBuffer>> = {};
    await Promise.all(
      DRUM_TRACKS.map(async (track) => {
        const raw = this.sampleRaw[track];
        if (!raw) return;
        out[track] = await ctx.decodeAudioData(raw.slice(0));
      })
    );
    return out;
  }

  clearSample(track: DrumTrackId) {
    delete this.samples[track];
    delete this.sampleRaw[track];
  }

  async audition(track: DrumTrackId, gain = 0.8) {
    await this.resume();
    const t = this.ctx!.currentTime;
    playDrumHit(this.ctx!, this.master!, track, t, gain, this.samples);
  }

  async startLivePattern(
    sound: SoundDesign,
    onStep?: (step: number) => void
  ) {
    this.stopLivePattern();
    await this.resume();
    const my = ++this.gen;
    this.playingLive = true;
    const n = totalDrumSteps(sound.drums);
    const stepDur = drumStepDurationSec(sound.bpm, sound.drums.stepsPerBar);
    let step = 0;

    const tick = () => {
      if (my !== this.gen) return;
      const ctx = this.ctx;
      const master = this.master;
      if (!ctx || ctx.state === "closed" || !master) return;

      const when = ctx.currentTime;
      for (const track of DRUM_TRACKS) {
        if (sound.drums.tracks[track]?.[step]) {
          playDrumHit(
            ctx,
            master,
            track,
            when,
            (sound.drums.gains[track] ?? 0.5) * sound.masterGain,
            this.samples
          );
        }
      }
      onStep?.(step);
      step = (step + 1) % n;

      if (my !== this.gen) return;
      this.timer = window.setTimeout(tick, stepDur * 1000);
    };
    tick();
  }

  stopLivePattern() {
    this.gen += 1;
    if (this.timer != null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.playingLive = false;
    // mute residual tails without closing (keep decoded samples)
    if (this.ctx && this.ctx.state !== "closed" && this.master) {
      try {
        this.master.gain.cancelScheduledValues(this.ctx.currentTime);
        this.master.gain.setValueAtTime(0, this.ctx.currentTime);
        this.master.gain.setValueAtTime(0.9, this.ctx.currentTime + 0.05);
      } catch {
        /* ignore */
      }
    }
  }

  dispose() {
    this.stopLivePattern();
    if (this.ctx && this.ctx.state !== "closed") {
      hardStopContext(this.ctx, this.master ?? undefined);
    }
    this.ctx = null;
    this.master = null;
  }
}

export type TransportCallbacks = {
  onBeat: (frostIndex: number) => void;
  onDrumStep?: (step: number) => void;
  onStop?: () => void;
};

type PendingUi = {
  when: number;
  step: number;
  /** frost peek index, or null if step has no visual cut */
  frostIndex: number | null;
};

/**
 * Look-ahead audio scheduler. Visual cuts fire from rAF against AudioContext
 * time (not setTimeout), so they stay locked to the kick even under load.
 */
export function playSequence(opts: {
  sound: SoundDesign;
  defaults: FrostKnobs;
  sequence: FrostBeat[];
  poses: BeatPose[];
  loop?: boolean;
  samples?: Partial<Record<DrumTrackId, AudioBuffer>>;
  /** Prefer a context that already decoded `samples` (buffers aren't portable). */
  audioContext?: AudioContext;
  /** Close `audioContext` on stop (default true when one is passed). */
  closeContextOnStop?: boolean;
  callbacks: TransportCallbacks;
}): { stop: () => void; ctx: AudioContext } {
  const { sound, sequence, poses, loop, samples, callbacks } = opts;
  const ctx = opts.audioContext ?? new AudioContext();
  const closeOnStop = opts.closeContextOnStop !== false;
  const master = ctx.createGain();
  master.gain.value = sound.masterGain;
  master.connect(ctx.destination);

  let stopped = false;
  let droneOsc: OscillatorNode | null = null;
  let droneGain: GainNode | null = null;
  let rafId: number | null = null;

  if (sound.drone.enabled) {
    droneOsc = ctx.createOscillator();
    droneOsc.type = "sine";
    droneGain = ctx.createGain();
    droneGain.gain.value = 0.0001;
    const f = ctx.createBiquadFilter();
    f.type = "lowpass";
    f.frequency.value = 500;
    droneOsc.connect(f);
    f.connect(droneGain);
    droneGain.connect(master);
    droneOsc.frequency.value = 110;
    droneOsc.start();
  }

  const nSteps = totalDrumSteps(sound.drums);
  const stepDur = drumStepDurationSec(sound.bpm, sound.drums.stepsPerBar);
  const cut = stepsPerCut(sound);
  const horizon = 0.2;
  const snapKick = sound.snapVisualToKick !== false;
  /** Paint slightly early to hide blit/vsync latency vs heard kick */
  const visualLeadSec = 0.012;

  let nextStep = 0;
  let nextTime = 0;
  const pendingUi: PendingUi[] = [];

  const scheduleStep = (stepIndex: number, when: number) => {
    if (stopped) return;
    const step = ((stepIndex % nSteps) + nSteps) % nSteps;
    const frostIndex = Math.floor(step / cut) % Math.max(1, sequence.length);
    const isCut = step % cut === 0;
    const kickHit = !!sound.drums.tracks.kick?.[step];
    const wantVisual = isCut || (snapKick && kickHit);

    if (sound.enabled) {
      for (const track of DRUM_TRACKS) {
        if (sound.drums.tracks[track]?.[step]) {
          playDrumHit(
            ctx,
            master,
            track,
            when,
            sound.drums.gains[track] ?? 0.5,
            samples
          );
        }
      }
      if (isCut) {
        const pose = poses[frostIndex]?.keypoints;
        const hold = cut * stepDur;
        if (sound.synth.enabled && pose?.length) {
          const ctrl = poseControlValue(pose, sound.synth.joint);
          const midi = midiFromControl(
            ctrl,
            sound.synth.keyRoot,
            sound.synth.scale,
            sound.synth.octave
          );
          playSynthNote(
            ctx,
            master,
            midiToFreq(midi),
            when,
            Math.min(hold * 0.85, 0.4),
            sound.synth.gain
          );
        }
        if (sound.drone.enabled && droneOsc && droneGain && pose?.length) {
          const dctrl = droneControlValue(pose, sound.drone.source);
          const midi = midiFromControl(
            dctrl,
            sound.drone.keyRoot,
            sound.drone.scale,
            2
          );
          droneOsc.frequency.setTargetAtTime(midiToFreq(midi), when, 0.05);
          droneGain.gain.setTargetAtTime(
            Math.max(0.0001, sound.drone.gain * (0.5 + 0.5 * dctrl)),
            when,
            0.08
          );
        }
      }
    }

    pendingUi.push({
      when,
      step,
      frostIndex: wantVisual ? frostIndex : null,
    });
  };

  const flushUi = (now: number) => {
    while (pendingUi.length && pendingUi[0].when <= now + visualLeadSec) {
      const ev = pendingUi.shift()!;
      if (stopped) return;
      callbacks.onDrumStep?.(ev.step);
      if (ev.frostIndex != null) callbacks.onBeat(ev.frostIndex);
    }
  };

  const pumpAudio = () => {
    if (stopped) return;
    const now = ctx.currentTime;
    while (nextTime < now + horizon) {
      if (stopped) return;
      if (!loop && nextStep >= nSteps) {
        // let remaining UI flush, then stop after last event
        if (pendingUi.length === 0) {
          stop();
        }
        return;
      }
      scheduleStep(nextStep, nextTime);
      nextStep += 1;
      nextTime += stepDur;
    }
  };

  const tick = () => {
    if (stopped) return;
    pumpAudio();
    flushUi(ctx.currentTime);
    if (!loop && nextStep >= nSteps && pendingUi.length === 0) {
      stop();
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (rafId != null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    pendingUi.length = 0;
    try {
      droneOsc?.stop();
    } catch {
      /* ignore */
    }
    if (closeOnStop) {
      hardStopContext(ctx, master);
    } else {
      try {
        master.gain.cancelScheduledValues(ctx.currentTime);
        master.gain.setValueAtTime(0, ctx.currentTime);
        master.disconnect();
      } catch {
        /* ignore */
      }
    }
    callbacks.onStop?.();
  };

  void ctx.resume().then(() => {
    if (stopped) return;
    // lead-in so first kick isn't clipped by resume
    nextTime = ctx.currentTime + 0.08;
    nextStep = 0;
    tick();
  });

  return { stop, ctx };
}

export async function renderSoundWav(opts: {
  sound: SoundDesign;
  defaults: FrostKnobs;
  sequence: FrostBeat[];
  poses: BeatPose[];
  samples?: Partial<Record<DrumTrackId, AudioBuffer>>;
  sampleRaw?: Partial<Record<DrumTrackId, ArrayBuffer>>;
}): Promise<Blob> {
  const { sound, sequence, poses } = opts;
  const nSteps = totalDrumSteps(sound.drums);
  const stepDur = drumStepDurationSec(sound.bpm, sound.drums.stepsPerBar);
  const cut = stepsPerCut(sound);
  const duration = nSteps * stepDur + 0.3;
  const sampleRate = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
  const master = ctx.createGain();
  master.gain.value = sound.masterGain;
  master.connect(ctx.destination);

  let samples = opts.samples;
  if (opts.sampleRaw) {
    samples = {};
    await Promise.all(
      DRUM_TRACKS.map(async (track) => {
        const raw = opts.sampleRaw?.[track];
        if (!raw) return;
        samples![track] = await ctx.decodeAudioData(raw.slice(0));
      })
    );
  }

  let droneOsc: OscillatorNode | null = null;
  let droneGain: GainNode | null = null;
  if (sound.drone.enabled) {
    droneOsc = ctx.createOscillator();
    droneOsc.type = "sine";
    droneGain = ctx.createGain();
    droneGain.gain.value = sound.drone.gain;
    droneOsc.connect(droneGain);
    droneGain.connect(master);
    droneOsc.start(0);
  }

  for (let step = 0; step < nSteps; step++) {
    const t = 0.05 + step * stepDur;
    const frostIndex = Math.floor(step / cut) % Math.max(1, sequence.length);
    const isCut = step % cut === 0;
    if (sound.enabled) {
      for (const track of DRUM_TRACKS) {
        if (sound.drums.tracks[track]?.[step]) {
          playDrumHit(
            ctx,
            master,
            track,
            t,
            sound.drums.gains[track] ?? 0.5,
            samples
          );
        }
      }
      if (isCut) {
        const pose = poses[frostIndex]?.keypoints;
        const hold = cut * stepDur;
        if (sound.synth.enabled && pose?.length) {
          const ctrl = poseControlValue(pose, sound.synth.joint);
          const midi = midiFromControl(
            ctrl,
            sound.synth.keyRoot,
            sound.synth.scale,
            sound.synth.octave
          );
          playSynthNote(
            ctx,
            master,
            midiToFreq(midi),
            t,
            Math.min(hold * 0.9, 0.45),
            sound.synth.gain
          );
        }
        if (sound.drone.enabled && droneOsc && droneGain && pose?.length) {
          const dctrl = droneControlValue(pose, sound.drone.source);
          const midi = midiFromControl(
            dctrl,
            sound.drone.keyRoot,
            sound.drone.scale,
            2
          );
          droneOsc.frequency.setValueAtTime(midiToFreq(midi), t);
          droneGain.gain.setValueAtTime(
            sound.drone.gain * (0.5 + 0.5 * dctrl),
            t
          );
        }
      }
    }
  }
  try {
    droneOsc?.stop(duration);
  } catch {
    /* ignore */
  }

  const rendered = await ctx.startRendering();
  return audioBufferToWav(rendered);
}

function audioBufferToWav(buffer: AudioBuffer): Blob {
  const numChan = buffer.numberOfChannels;
  const sr = buffer.sampleRate;
  const len = buffer.length;
  const dataLength = len * numChan * 2;
  const ab = new ArrayBuffer(44 + dataLength);
  const view = new DataView(ab);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChan, true);
  view.setUint32(24, sr, true);
  view.setUint32(28, sr * numChan * 2, true);
  view.setUint16(32, numChan * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataLength, true);
  let offset = 44;
  const channels: Float32Array[] = [];
  for (let c = 0; c < numChan; c++) channels.push(buffer.getChannelData(c));
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numChan; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: "audio/wav" });
}
