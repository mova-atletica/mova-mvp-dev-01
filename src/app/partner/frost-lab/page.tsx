"use client";

import {
  startTransition,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import PartnerGate from "../../../components/partner/PartnerGate";
import ExportPanelSelect from "../../../components/ExportPanelSelect";
import {
  composeFrostFrame,
  loadImage,
  type FrostAssets,
} from "../../../lib/frostLab/composeFrost";
import {
  defaultFrostKnobs,
  defaultFrostText,
  defaultOverlayLayer,
  defaultSoundDesign,
  mergeKnobs,
  resizeDrumGrid,
  starterRecipe,
} from "../../../lib/frostLab/defaults";
import { KEY_ROOT_LABELS } from "../../../lib/frostLab/poseMusic";
import {
  holdForBeat,
  LiveDrumKit,
  playSequence,
  renderSoundWav,
  stepsPerCut,
  type BeatPose,
} from "../../../lib/frostLab/soundEngine";
import type {
  DrumTrackId,
  FrostBeat,
  FrostGrade,
  FrostKnobs,
  FrostRecipe,
  FrostOverlayLayer,
  AnatomyStyle,
  FrostSource,
  FrostTypeface,
  PeekBleedEdge,
  ScaleName,
  SoundDesign,
  StepsPerBar,
} from "../../../lib/frostLab/types";
import {
  ANATOMY_STYLES,
  DRUM_TRACKS,
  FROST_H,
  FROST_TYPEFACES,
  FROST_W,
  NICO_SKELETON_HUBS,
  PEEK_BLEED_EDGES,
  normalizePeekBleed,
  totalDrumSteps,
} from "../../../lib/frostLab/types";
import {
  SKELETON_BONE_OPTIONS,
  SKELETON_JOINT_OPTIONS,
  skeletonIndicesFromKeys,
  skeletonJointKeysFromIndices,
  optionKeysForSide,
} from "../../motion-explore/effect-config/jointOptions";

function assetUrl(
  angle: string,
  hub: number,
  kind: "clean" | "skeleton" | "skeleton_anatomy" | "matte",
  frame?: number,
  style?: AnatomyStyle
) {
  const u = new URL("/api/partner/frost-lab/asset", window.location.origin);
  u.searchParams.set("angle", angle);
  u.searchParams.set("hub", String(hub));
  u.searchParams.set("kind", kind);
  if (frame != null) u.searchParams.set("frame", String(frame));
  if (kind === "skeleton_anatomy" && style) u.searchParams.set("style", style);
  return u.toString();
}

function poseUrl(angle: string, hub: number) {
  const u = new URL("/api/partner/frost-lab/pose", window.location.origin);
  u.searchParams.set("angle", angle);
  u.searchParams.set("hub", String(hub));
  return u.toString();
}

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block text-xs text-[color:var(--muted-foreground)]">
      <span className="flex justify-between gap-2">
        <span>{props.label}</span>
        <span className="tabular-nums text-[color:var(--foreground)]">
          {Number.isInteger(props.step) || props.step === 1
            ? props.value
            : props.value.toFixed(2)}
        </span>
      </span>
      <input
        type="range"
        className="mt-1 w-full accent-[color:var(--primary)]"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
    </label>
  );
}

function toggleKey(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

function OverlayLayerEditor(props: {
  title: string;
  hint: string;
  layer: FrostOverlayLayer;
  onChange: (layer: FrostOverlayLayer) => void;
}) {
  const { layer, onChange } = props;
  const l = defaultOverlayLayer(layer);
  const boneKeys = l.selectedBones ?? SKELETON_BONE_OPTIONS.map((o) => o.key);
  const jointKeys = skeletonJointKeysFromIndices(
    l.selectedJoints ?? SKELETON_JOINT_OPTIONS.map((o) => Number(o.key))
  );
  return (
    <div className="space-y-2 rounded border border-[color:var(--border-secondary)] p-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-xs font-medium">{props.title}</div>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            {props.hint}
          </p>
        </div>
        <label className="flex items-center gap-1 text-[11px]">
          <input
            type="checkbox"
            checked={l.enabled}
            onChange={(e) => onChange({ ...l, enabled: e.target.checked })}
          />
          On
        </label>
      </div>
      {l.enabled && (
        <>
          <div className="flex flex-wrap gap-3 text-[11px]">
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.skeleton}
                onChange={(e) =>
                  onChange({ ...l, skeleton: e.target.checked })
                }
              />
              Skeleton
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.mobility}
                onChange={(e) =>
                  onChange({ ...l, mobility: e.target.checked })
                }
              />
              Mobility
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.showBones !== false}
                onChange={(e) =>
                  onChange({ ...l, showBones: e.target.checked })
                }
              />
              Bones
            </label>
            <label className="flex items-center gap-1">
              <input
                type="checkbox"
                checked={l.showJoints !== false}
                onChange={(e) =>
                  onChange({ ...l, showJoints: e.target.checked })
                }
              />
              Joints
            </label>
          </div>
          <Slider
            label="Opacity"
            value={l.opacity}
            min={0}
            max={1}
            step={0.05}
            onChange={(opacity) => onChange({ ...l, opacity })}
          />
          <Slider
            label="Bone weight"
            value={l.boneWeight}
            min={1}
            max={12}
            step={1}
            onChange={(boneWeight) => onChange({ ...l, boneWeight })}
          />
          <Slider
            label="Joint size"
            value={l.jointSize}
            min={1}
            max={16}
            step={1}
            onChange={(jointSize) => onChange({ ...l, jointSize })}
          />
          <label className="block text-[11px]">
            <span className="mb-1 block">Line</span>
            <ExportPanelSelect
              aria-label="Bone line style"
              value={l.boneLineStyle ?? "solid"}
              onSelect={(v) =>
                onChange({
                  ...l,
                  boneLineStyle: v as FrostOverlayLayer["boneLineStyle"],
                })
              }
              options={[
                { value: "solid", label: "Solid" },
                { value: "dashed", label: "Dashed" },
                { value: "dotted", label: "Dotted" },
              ]}
            />
          </label>
          <div className="flex flex-wrap gap-3 text-[11px]">
            <label className="flex items-center gap-1">
              Bones
              <input
                type="color"
                value={l.boneColor}
                onChange={(e) =>
                  onChange({ ...l, boneColor: e.target.value })
                }
              />
            </label>
            <label className="flex items-center gap-1">
              Joints
              <input
                type="color"
                value={l.jointColor}
                onChange={(e) =>
                  onChange({ ...l, jointColor: e.target.value })
                }
              />
            </label>
            <label className="flex items-center gap-1">
              Axes
              <input
                type="color"
                value={l.axisColor}
                onChange={(e) =>
                  onChange({ ...l, axisColor: e.target.value })
                }
              />
            </label>
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px]">
              <span className="font-medium">Bones</span>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedBones: SKELETON_BONE_OPTIONS.map((o) => o.key),
                  })
                }
              >
                All
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() => onChange({ ...l, selectedBones: [] })}
              >
                None
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedBones: optionKeysForSide(
                      SKELETON_BONE_OPTIONS,
                      "left"
                    ),
                  })
                }
              >
                L
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedBones: optionKeysForSide(
                      SKELETON_BONE_OPTIONS,
                      "right"
                    ),
                  })
                }
              >
                R
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {SKELETON_BONE_OPTIONS.map((o) => {
                const on = boneKeys.includes(o.key);
                return (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={on}
                    className={`rounded border px-1.5 py-0.5 text-[10px] ${
                      on
                        ? "border-[color:var(--foreground)] bg-[color:var(--foreground)] text-[color:var(--background)]"
                        : "border-[color:var(--border-secondary)] text-[color:var(--muted-foreground)]"
                    }`}
                    onClick={() =>
                      onChange({
                        ...l,
                        selectedBones: toggleKey(boneKeys, o.key),
                      })
                    }
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px]">
              <span className="font-medium">Joints</span>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedJoints: SKELETON_JOINT_OPTIONS.map((o) =>
                      Number(o.key)
                    ),
                  })
                }
              >
                All
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() => onChange({ ...l, selectedJoints: [] })}
              >
                None
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedJoints: skeletonIndicesFromKeys(
                      optionKeysForSide(SKELETON_JOINT_OPTIONS, "left")
                    ),
                  })
                }
              >
                L
              </button>
              <button
                type="button"
                className="underline opacity-70"
                onClick={() =>
                  onChange({
                    ...l,
                    selectedJoints: skeletonIndicesFromKeys(
                      optionKeysForSide(SKELETON_JOINT_OPTIONS, "right")
                    ),
                  })
                }
              >
                R
              </button>
            </div>
            <div className="flex flex-wrap gap-1">
              {SKELETON_JOINT_OPTIONS.map((o) => {
                const on = jointKeys.includes(o.key);
                return (
                  <button
                    key={o.key}
                    type="button"
                    aria-pressed={on}
                    className={`rounded border px-1.5 py-0.5 text-[10px] ${
                      on
                        ? "border-[color:var(--foreground)] bg-[color:var(--foreground)] text-[color:var(--background)]"
                        : "border-[color:var(--border-secondary)] text-[color:var(--muted-foreground)]"
                    }`}
                    onClick={() => {
                      const nextKeys = toggleKey(jointKeys, o.key);
                      onChange({
                        ...l,
                        selectedJoints: skeletonIndicesFromKeys(nextKeys),
                      });
                    }}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function FrostLabInner() {
  const [recipe, setRecipe] = useState<FrostRecipe>(() => starterRecipe());
  const [beatIndex, setBeatIndex] = useState(0);
  const [status, setStatus] = useState("");
  const [loadingAssets, setLoadingAssets] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [liveDrums, setLiveDrums] = useState(false);
  const [liveStep, setLiveStep] = useState(0);
  const [loop, setLoop] = useState(true);
  const [editScope, setEditScope] = useState<"defaults" | "beat">("defaults");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const assetsRef = useRef<FrostAssets | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  const kitRef = useRef<LiveDrumKit | null>(null);
  const playingRef = useRef(false);
  const playGenRef = useRef(0);
  const posesCache = useRef<Map<string, BeatPose>>(new Map());
  const assetCache = useRef<Map<string, FrostAssets>>(new Map());
  /** Precomposed frost frames for locked playback blits */
  const preparedRef = useRef<HTMLCanvasElement[]>([]);

  const getKit = () => {
    if (!kitRef.current) kitRef.current = new LiveDrumKit();
    return kitRef.current;
  };

  const sound: SoundDesign = recipe.sound ?? defaultSoundDesign(recipe.sequence.length);
  const beat = recipe.sequence[beatIndex] || recipe.sequence[0];
  const knobs = useMemo(
    () => mergeKnobs(recipe.defaults, beat),
    [recipe.defaults, beat]
  );
  const deferredKnobs = useDeferredValue(knobs);
  const deferredBeat = useDeferredValue(beat);

  const drumSteps = totalDrumSteps(sound.drums);
  const cut = stepsPerCut(sound);
  const totalDur = useMemo(() => {
    // duration = full drum pattern (master clock)
    const step =
      (60 / Math.max(40, sound.bpm)) * (4 / sound.drums.stepsPerBar);
    return drumSteps * step;
  }, [sound.bpm, sound.drums.stepsPerBar, drumSteps]);

  const setSound = (patch: Partial<SoundDesign> | ((s: SoundDesign) => SoundDesign)) => {
    startTransition(() => {
      setRecipe((r) => {
        const cur = r.sound ?? defaultSoundDesign(r.sequence.length);
        const next = typeof patch === "function" ? patch(cur) : { ...cur, ...patch };
        return { ...r, sound: next };
      });
    });
  };

  const updateDefaults = (patch: Partial<FrostKnobs>) => {
    startTransition(() => {
      setRecipe((r) => ({
        ...r,
        defaults: mergeKnobs(r.defaults, patch),
      }));
    });
  };

  const updateBeat = (patch: Partial<FrostBeat>) => {
    startTransition(() => {
      setRecipe((r) => {
        const sequence = r.sequence.map((b, i) =>
          i === beatIndex ? { ...b, ...patch } : b
        );
        return { ...r, sequence };
      });
    });
  };

  /** Apply visual patch to defaults or current beat override */
  const updateVisual = (patch: Partial<FrostKnobs>) => {
    if (editScope === "defaults") updateDefaults(patch);
    else updateBeat(patch);
  };

  const visual = editScope === "defaults" ? recipe.defaults : knobs;

  // Keep drum grid sized to bars × stepsPerBar
  useEffect(() => {
    if (!recipe.sound) return;
    const n = totalDrumSteps(recipe.sound.drums);
    if (recipe.sound.drums.tracks.kick.length === n) return;
    setRecipe((r) => ({
      ...r,
      sound: resizeDrumGrid(
        r.sound ?? defaultSoundDesign(),
        r.sound?.drums.bars ?? 2,
        r.sound?.drums.stepsPerBar ?? 8
      ),
    }));
  }, [recipe.sound?.drums.bars, recipe.sound?.drums.stepsPerBar]);

  useEffect(() => {
    return () => {
      kitRef.current?.dispose();
      kitRef.current = null;
    };
  }, []);

  // Load assets for current beat
  useEffect(() => {
    let cancelled = false;
    async function run() {
      if (!deferredBeat) return;
      setLoadingAssets(true);
      setStatus("Loading frames…");
      try {
        const { angle, hub } = deferredBeat;
        const lags = deferredKnobs.ghost.lags.length
          ? deferredKnobs.ghost.lags
          : [0];
        const [clean, skeleton, skeletonAnatomy, poseRes] = await Promise.all([
          loadImage(assetUrl(angle, hub, "clean")),
          loadImage(assetUrl(angle, hub, "skeleton")),
          loadImage(
            assetUrl(angle, hub, "skeleton_anatomy", undefined, deferredKnobs.anatomyStyle)
          ).catch(() => null),
          fetch(poseUrl(angle, hub)).then(async (r) => {
            if (!r.ok) return null;
            return r.json() as Promise<{ keypoints?: BeatPose["keypoints"] }>;
          }),
        ]);
        const mattes = new Map<number, HTMLImageElement>();
        await Promise.all(
          lags.map(async (lag) => {
            const frame = Math.max(0, hub + lag);
            mattes.set(lag, await loadImage(assetUrl(angle, hub, "matte", frame)));
          })
        );
        if (!mattes.has(0)) {
          mattes.set(0, await loadImage(assetUrl(angle, hub, "matte", hub)));
        }
        if (cancelled) return;
        const keypoints = poseRes?.keypoints ?? [];
        const poseKey = `${angle}-${hub}`;
        posesCache.current.set(poseKey, { angle, hub, keypoints });
        assetsRef.current = { clean, skeleton, skeletonAnatomy, mattes, keypoints };
        setStatus("");
        setLoadingAssets(false);
        const canvas = canvasRef.current;
        if (canvas) {
          composeFrostFrame(canvas, assetsRef.current, deferredKnobs);
        }
      } catch (e) {
        if (!cancelled) {
          setLoadingAssets(false);
          setStatus(e instanceof Error ? e.message : "Asset load failed");
        }
      }
    }
    void run();
    return () => {
      cancelled = true;
    };
  }, [
    deferredBeat?.angle,
    deferredBeat?.hub,
    deferredKnobs.ghost.lags.join(","),
    deferredKnobs.anatomyStyle,
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const assets = assetsRef.current;
    if (!canvas || !assets || !deferredBeat || playing) return;
    composeFrostFrame(canvas, assets, deferredKnobs);
  }, [deferredKnobs, deferredBeat, playing]);

  async function ensurePoses(): Promise<BeatPose[]> {
    const out: BeatPose[] = [];
    for (const b of recipe.sequence) {
      const key = `${b.angle}-${b.hub}`;
      let cached = posesCache.current.get(key);
      if (!cached) {
        const res = await fetch(poseUrl(b.angle, b.hub));
        if (!res.ok) throw new Error(`Pose ${key}: ${res.status}`);
        const data = await res.json();
        cached = {
          angle: b.angle,
          hub: b.hub,
          keypoints: data.keypoints ?? [],
        };
        posesCache.current.set(key, cached);
      }
      out.push(cached);
    }
    return out;
  }

  function assetCacheKey(b: FrostBeat, k: FrostKnobs) {
    const lags = (k.ghost.lags.length ? k.ghost.lags : [0]).join(",");
    const style = k.anatomyStyle || "gray";
    return `${b.angle}-${b.hub}|${lags}|${style}`;
  }

  async function ensureBeatAssets(b: FrostBeat, k: FrostKnobs) {
    const key = assetCacheKey(b, k);
    const hit = assetCache.current.get(key);
    if (hit?.keypoints?.length) return hit;
    const lags = k.ghost.lags.length ? k.ghost.lags : [0];
    const [clean, skeleton, skeletonAnatomy, poseRes] = await Promise.all([
      loadImage(assetUrl(b.angle, b.hub, "clean")),
      loadImage(assetUrl(b.angle, b.hub, "skeleton")),
      loadImage(
        assetUrl(b.angle, b.hub, "skeleton_anatomy", undefined, k.anatomyStyle)
      ).catch(() => null),
      fetch(poseUrl(b.angle, b.hub)).then(async (r) => {
        if (!r.ok) return null;
        return r.json() as Promise<{ keypoints?: BeatPose["keypoints"] }>;
      }),
    ]);
    const mattes = new Map<number, HTMLImageElement>();
    await Promise.all(
      lags.map(async (lag) => {
        mattes.set(
          lag,
          await loadImage(assetUrl(b.angle, b.hub, "matte", Math.max(0, b.hub + lag)))
        );
      })
    );
    if (!mattes.has(0)) {
      mattes.set(0, await loadImage(assetUrl(b.angle, b.hub, "matte", b.hub)));
    }
    const keypoints = poseRes?.keypoints ?? [];
    posesCache.current.set(`${b.angle}-${b.hub}`, {
      angle: b.angle,
      hub: b.hub,
      keypoints,
    });
    const assets = {
      clean,
      skeleton,
      skeletonAnatomy,
      mattes,
      keypoints,
    } satisfies FrostAssets;
    assetCache.current.set(key, assets);
    return assets;
  }

  function blitPrepared(i: number) {
    const src = preparedRef.current[i];
    const canvas = canvasRef.current;
    if (!src || !canvas) return;
    if (canvas.width !== FROST_W || canvas.height !== FROST_H) {
      canvas.width = FROST_W;
      canvas.height = FROST_H;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(src, 0, 0);
  }

  async function preloadSequence() {
    const frames: HTMLCanvasElement[] = [];
    const n = recipe.sequence.length;
    for (let i = 0; i < n; i++) {
      const b = recipe.sequence[i]!;
      setStatus(`Preloading ${i + 1}/${n}…`);
      const k = mergeKnobs(recipe.defaults, b);
      const assets = await ensureBeatAssets(b, k);
      const off = document.createElement("canvas");
      composeFrostFrame(off, assets, k);
      frames.push(off);
    }
    preparedRef.current = frames;
  }

  const stopAll = () => {
    playGenRef.current += 1;
    playingRef.current = false;
    stopRef.current?.();
    stopRef.current = null;
    getKit().stopLivePattern();
    setPlaying(false);
    setLiveDrums(false);
  };

  const startLiveDrums = async () => {
    stopAll();
    const kit = getKit();
    await kit.startLivePattern(sound, (step) => setLiveStep(step));
    setLiveDrums(true);
  };

  const startPlayback = async () => {
    stopAll();
    const my = ++playGenRef.current;
    setStatus("Preloading frames…");
    try {
      await preloadSequence();
      if (my !== playGenRef.current) return;
      const poses = await ensurePoses();
      if (my !== playGenRef.current) return;
      const kit = getKit();
      const playCtx = new AudioContext();
      await playCtx.resume();
      if (my !== playGenRef.current) {
        void playCtx.close();
        return;
      }
      const samples = await kit.samplesForContext(playCtx);
      if (my !== playGenRef.current) {
        void playCtx.close();
        return;
      }
      playingRef.current = true;
      setPlaying(true);
      setBeatIndex(0);
      setStatus("");
      // Show frame 0 now; transport will re-blit on the audio clock
      blitPrepared(0);
      const handle = playSequence({
        sound,
        defaults: recipe.defaults,
        sequence: recipe.sequence,
        poses,
        loop,
        audioContext: playCtx,
        samples,
        callbacks: {
          onDrumStep: (step) => {
            if (!playingRef.current) return;
            setLiveStep(step);
          },
          onBeat: (i) => {
            if (!playingRef.current) return;
            // Blit first (sync to audio clock), then update React chrome
            blitPrepared(i);
            setBeatIndex(i);
          },
          onStop: () => {
            playingRef.current = false;
            setPlaying(false);
            stopRef.current = null;
          },
        },
      });
      if (my !== playGenRef.current) {
        handle.stop();
        return;
      }
      stopRef.current = handle.stop;
    } catch (e) {
      playingRef.current = false;
      setPlaying(false);
      setStatus(e instanceof Error ? e.message : "Play failed");
    }
  };

  const downloadPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement("a");
    a.href = canvas.toDataURL("image/png");
    a.download = `${recipe.name}-${beat.angle}-f${beat.hub}.png`;
    a.click();
  };

  const downloadRecipe = () => {
    const blob = new Blob([JSON.stringify(recipe, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${recipe.name}.json`;
    a.click();
  };

  const loadRecipeFile = async (file: File | null | undefined) => {
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text()) as FrostRecipe;
      if (!raw?.defaults || !Array.isArray(raw.sequence)) {
        throw new Error("Not a frost recipe (need defaults + sequence)");
      }
      setRecipe({
        ...raw,
        defaults: mergeKnobs(defaultFrostKnobs(), raw.defaults),
      });
      setBeatIndex(0);
      if (raw.sound) setSound(raw.sound);
      setEditScope("defaults");
      setStatus(`Loaded ${raw.name || file.name}`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Recipe load failed");
    }
  };

  const downloadWav = async () => {
    setStatus("Rendering audio…");
    try {
      const poses = await ensurePoses();
      const wav = await renderSoundWav({
        sound,
        defaults: recipe.defaults,
        sequence: recipe.sequence,
        poses,
        sampleRaw: getKit().sampleRaw,
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(wav);
      a.download = `${recipe.name}.wav`;
      a.click();
      setStatus("WAV downloaded — mux with: python mux_frost_audio.py --video … --audio …");
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "WAV failed");
    }
  };

  const toggleDrum = (track: DrumTrackId, step: number) => {
    setSound((s) => {
      const row = [...(s.drums.tracks[track] || [])];
      const next = !row[step];
      row[step] = next;
      return {
        ...s,
        drums: {
          ...s.drums,
          tracks: { ...s.drums.tracks, [track]: row },
        },
      };
    });
    // live click audition
    void getKit().audition(track, sound.drums.gains[track] ?? 0.8);
  };

  const addBeat = () => {
    const hub =
      NICO_SKELETON_HUBS[Math.min(beatIndex, NICO_SKELETON_HUBS.length - 1)] ??
      60;
    setRecipe((r) => ({
      ...r,
      sequence: [...r.sequence, { angle: "side" as const, hub }],
    }));
    setBeatIndex(recipe.sequence.length);
  };

  const removeBeat = () => {
    if (recipe.sequence.length <= 1) return;
    setRecipe((r) => ({
      ...r,
      sequence: r.sequence.filter((_, i) => i !== beatIndex),
    }));
    setBeatIndex((i) => Math.max(0, Math.min(i, recipe.sequence.length - 2)));
  };

  const setBars = (bars: number) => {
    setSound((s) => resizeDrumGrid(s, bars, s.drums.stepsPerBar));
  };

  const setSubdivision = (stepsPerBar: StepsPerBar) => {
    setSound((s) => resizeDrumGrid(s, s.drums.bars, stepsPerBar, true));
  };

  const loadSample = async (
    track: DrumTrackId,
    file: File | undefined,
    input?: HTMLInputElement | null
  ) => {
    if (!file) return;
    setStatus(`Loading ${file.name}…`);
    try {
      const name = await getKit().loadSample(track, file);
      setSound((s) => ({
        ...s,
        drums: {
          ...s.drums,
          sampleNames: { ...s.drums.sampleNames, [track]: name },
        },
      }));
      setStatus(`Sample: ${name}`);
      void getKit().audition(track, sound.drums.gains[track] ?? 0.8);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "Sample load failed");
    } finally {
      if (input) input.value = "";
    }
  };

  return (
    <div className="min-h-screen bg-[color:var(--background)] text-[color:var(--foreground)]">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-4 p-4 lg:flex-row lg:items-start">
        {/* Sticky preview */}
        <div className="lg:sticky lg:top-4 lg:z-10 lg:w-[380px] lg:self-start">
          <div className="flex flex-col items-center gap-3 rounded-xl border border-[color:var(--border-secondary)] bg-[color:var(--card-bg)] p-3 shadow-sm">
            <div className="flex w-full items-center justify-between gap-2">
              <h1 className="text-lg font-semibold tracking-tight">Frost lab</h1>
              <span className="text-[10px] text-[color:var(--muted-foreground)]">
                Nico · {loadingAssets ? "loading…" : status || `${totalDur.toFixed(1)}s`}
              </span>
            </div>
            <div
              className="overflow-hidden rounded-lg border border-[color:var(--border-secondary)] bg-black"
              style={{ width: 320, height: 568 }}
            >
              <canvas
                ref={canvasRef}
                className="h-full w-full object-contain"
                style={{ width: 320, height: 568 }}
              />
            </div>

            {/* Transport */}
            <div className="flex w-full flex-wrap items-center justify-center gap-2">
              {!playing && !liveDrums ? (
                <button
                  type="button"
                  className="rounded-md bg-[color:var(--primary)] px-4 py-1.5 text-sm text-[color:var(--primary-foreground)]"
                  onClick={() => void startPlayback()}
                >
                  Play
                </button>
              ) : (
                <button
                  type="button"
                  className="rounded-md border border-[color:var(--border-secondary)] px-4 py-1.5 text-sm"
                  onClick={stopAll}
                >
                  Stop
                </button>
              )}
              <label className="flex items-center gap-1 text-[11px]">
                <input
                  type="checkbox"
                  checked={loop}
                  onChange={(e) => setLoop(e.target.checked)}
                />
                Loop
              </label>
            </div>

            <div className="flex w-full flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs"
                onClick={() => setBeatIndex((i) => Math.max(0, i - 1))}
              >
                ←
              </button>
              <span className="text-xs tabular-nums">
                beat {beatIndex + 1}/{recipe.sequence.length} · {beat.angle} f
                {beat.hub}
              </span>
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs"
                onClick={() =>
                  setBeatIndex((i) =>
                    Math.min(recipe.sequence.length - 1, i + 1)
                  )
                }
              >
                →
              </button>
            </div>

            {/* Sequence strip */}
            <div className="flex w-full gap-1 overflow-x-auto pb-1">
              {recipe.sequence.map((b, i) => (
                <button
                  key={`${b.angle}-${b.hub}-${i}`}
                  type="button"
                  onClick={() => setBeatIndex(i)}
                  className={`shrink-0 rounded px-2 py-1 text-[10px] tabular-nums ${
                    i === beatIndex
                      ? "bg-[color:var(--primary)] text-[color:var(--primary-foreground)]"
                      : "border border-[color:var(--border-secondary)]"
                  }`}
                >
                  {b.angle[0]}
                  {b.hub}
                </button>
              ))}
            </div>

            <div className="flex w-full flex-wrap justify-center gap-2">
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs"
                onClick={downloadPng}
              >
                PNG
              </button>
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs"
                onClick={downloadRecipe}
              >
                Recipe JSON
              </button>
              <label className="cursor-pointer rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs">
                Load recipe
                <input
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => {
                    void loadRecipeFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              <button
                type="button"
                className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-xs"
                onClick={() => void downloadWav()}
              >
                WAV stem
              </button>
            </div>
          </div>
        </div>

        {/* Knobs column */}
        <div className="min-w-0 flex-1 space-y-4">
          {/* Sequence / beat picker */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">Sequence (Nico hubs)</h2>
              <div className="flex gap-2">
                <button type="button" className="text-xs underline" onClick={addBeat}>
                  + beat
                </button>
                <button type="button" className="text-xs underline" onClick={removeBeat}>
                  − beat
                </button>
              </div>
            </div>
            <p className="text-[11px] text-[color:var(--muted-foreground)]">
              Skeleton peeks available on hubs {NICO_SKELETON_HUBS[0]}–
              {NICO_SKELETON_HUBS[NICO_SKELETON_HUBS.length - 1]} (step 10). Clean/ghost
              work on the same grid.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <label className="text-xs">
                Angle
                <ExportPanelSelect
                  aria-label="Beat angle"
                  triggerClassName="mt-1 w-full"
                  value={beat.angle}
                  onSelect={(v) =>
                    updateBeat({ angle: v as "side" | "front" })
                  }
                  options={[
                    { value: "side", label: "side" },
                    { value: "front", label: "front" },
                  ]}
                />
              </label>
              <label className="text-xs">
                Hub
                <ExportPanelSelect
                  aria-label="Beat hub"
                  triggerClassName="mt-1 w-full"
                  value={String(beat.hub)}
                  onSelect={(v) => updateBeat({ hub: Number(v) })}
                  options={NICO_SKELETON_HUBS.map((h) => ({
                    value: String(h),
                    label: `f${h}`,
                  }))}
                />
              </label>
              <label className="text-xs col-span-2">
                Edit visuals for
                <ExportPanelSelect
                  aria-label="Edit scope"
                  triggerClassName="mt-1 w-full"
                  value={editScope}
                  onSelect={(v) =>
                    setEditScope(v as "defaults" | "beat")
                  }
                  options={[
                    { value: "defaults", label: "All beats (defaults)" },
                    { value: "beat", label: "This beat only (overrides)" },
                  ]}
                />
              </label>
            </div>
            <label className="block text-xs">
              Recipe name
              <input
                className="mt-1 w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1"
                value={recipe.name}
                onChange={(e) =>
                  setRecipe((r) => ({ ...r, name: e.target.value }))
                }
              />
            </label>
          </section>

          {/* Clock / 4-4 grid */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Clock · 4/4 grid</h2>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={sound.syncHoldToBpm}
                onChange={(e) => setSound({ syncHoldToBpm: e.target.checked })}
              />
              Sync frost peeks to drum grid
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={sound.snapVisualToKick !== false}
                onChange={(e) =>
                  setSound({ snapVisualToKick: e.target.checked })
                }
              />
              Snap visual cuts to kick
            </label>
            <Slider
              label="BPM"
              value={sound.bpm}
              min={60}
              max={140}
              onChange={(bpm) => setSound({ bpm })}
            />
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs">
                Bars
                <div className="mt-1 flex items-center gap-1">
                  <button
                    type="button"
                    className="rounded border border-[color:var(--border-secondary)] px-2 py-1"
                    onClick={() => setBars(Math.max(1, sound.drums.bars - 1))}
                  >
                    −
                  </button>
                  <span className="min-w-[1.5rem] text-center tabular-nums">
                    {sound.drums.bars}
                  </span>
                  <button
                    type="button"
                    className="rounded border border-[color:var(--border-secondary)] px-2 py-1"
                    onClick={() => setBars(Math.min(16, sound.drums.bars + 1))}
                  >
                    +
                  </button>
                </div>
              </label>
              <label className="text-xs">
                Subdivision
                <ExportPanelSelect
                  aria-label="Steps per bar"
                  triggerClassName="mt-1 w-full"
                  value={String(sound.drums.stepsPerBar)}
                  onSelect={(v) =>
                    setSubdivision(Number(v) as StepsPerBar)
                  }
                  options={[
                    { value: "4", label: "1/4 (quarters)" },
                    { value: "8", label: "1/8 (eighths)" },
                    { value: "16", label: "1/16 (sixteenths)" },
                  ]}
                />
              </label>
              <label className="text-xs">
                Steps / peek
                <ExportPanelSelect
                  aria-label="Steps per cut"
                  triggerClassName="mt-1 w-full"
                  value={String(cut)}
                  onSelect={(v) =>
                    setSound({
                      drums: {
                        ...sound.drums,
                        stepsPerCut: Number(v),
                      },
                    })
                  }
                  options={[1, 2, 4, 8, 16]
                    .filter((d) => d <= sound.drums.stepsPerBar)
                    .map((d) => ({
                      value: String(d),
                      label: `${d} step${d > 1 ? "s" : ""}`,
                    }))}
                />
              </label>
            </div>
            {!sound.syncHoldToBpm && (
              <Slider
                label="Hold (s)"
                value={recipe.defaults.hold_s}
                min={0.1}
                max={1.5}
                step={0.05}
                onChange={(hold_s) => updateDefaults({ hold_s })}
              />
            )}
            <p className="text-[11px] text-[color:var(--muted-foreground)]">
              {sound.drums.bars} bars × {sound.drums.stepsPerBar} = {drumSteps}{" "}
              steps · peek every {cut} · hold ≈{" "}
              {holdForBeat(recipe.defaults, beat, sound).toFixed(3)}s · pattern{" "}
              {totalDur.toFixed(2)}s
            </p>
          </section>

          {/* Drum machine */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-medium">Drum machine</h2>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1 text-[11px]">
                  <input
                    type="checkbox"
                    checked={sound.enabled}
                    onChange={(e) => setSound({ enabled: e.target.checked })}
                  />
                  Armed
                </label>
                {!liveDrums ? (
                  <button
                    type="button"
                    className="rounded-md bg-[color:var(--primary)] px-2 py-1 text-[11px] text-[color:var(--primary-foreground)]"
                    onClick={() => void startLiveDrums()}
                  >
                    Live drums
                  </button>
                ) : (
                  <button
                    type="button"
                    className="rounded-md border border-[color:var(--border-secondary)] px-2 py-1 text-[11px]"
                    onClick={stopAll}
                  >
                    Stop live
                  </button>
                )}
              </div>
            </div>
            <p className="text-[11px] text-[color:var(--muted-foreground)]">
              Click a pad to toggle <em>and</em> hear it. Live drums loops the
              grid while you edit. Filled = on, empty = off. Bar lines every{" "}
              {sound.drums.stepsPerBar} steps.
            </p>
            <div className="overflow-x-auto">
              <table className="w-max border-collapse text-[10px]">
                <thead>
                  <tr>
                    <th className="p-1 text-left"> </th>
                    {Array.from({ length: drumSteps }, (_, i) => {
                      const barStart = i % sound.drums.stepsPerBar === 0;
                      return (
                        <th
                          key={i}
                          className={`p-1 font-normal ${
                            i === liveStep
                              ? "text-[color:var(--primary)]"
                              : barStart
                                ? "text-[color:var(--foreground)]"
                                : "text-[color:var(--muted-foreground)]"
                          }`}
                        >
                          {barStart ? Math.floor(i / sound.drums.stepsPerBar) + 1 : "·"}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {DRUM_TRACKS.map((track) => (
                    <tr key={track}>
                      <td className="pr-2 align-top text-[color:var(--muted-foreground)]">
                        <div className="capitalize">{track}</div>
                        <input
                          type="range"
                          className="mt-0.5 block w-14"
                          min={0}
                          max={1}
                          step={0.05}
                          value={sound.drums.gains[track]}
                          onChange={(e) =>
                            setSound({
                              drums: {
                                ...sound.drums,
                                gains: {
                                  ...sound.drums.gains,
                                  [track]: Number(e.target.value),
                                },
                              },
                            })
                          }
                        />
                        <label className="mt-1 block cursor-pointer text-[9px] underline">
                          {sound.drums.sampleNames?.[track]
                            ? sound.drums.sampleNames[track]
                            : "load sample"}
                          <input
                            type="file"
                            accept="audio/*,.wav,.mp3,.m4a,.ogg,.flac"
                            className="hidden"
                            onChange={(e) =>
                              void loadSample(
                                track,
                                e.target.files?.[0],
                                e.target
                              )
                            }
                          />
                        </label>
                        {sound.drums.sampleNames?.[track] && (
                          <button
                            type="button"
                            className="text-[9px] opacity-70"
                            onClick={() => {
                              getKit().clearSample(track);
                              setSound((s) => {
                                const names = { ...s.drums.sampleNames };
                                delete names[track];
                                return {
                                  ...s,
                                  drums: { ...s.drums, sampleNames: names },
                                };
                              });
                            }}
                          >
                            clear
                          </button>
                        )}
                      </td>
                      {Array.from({ length: drumSteps }, (_, i) => {
                        const on = !!sound.drums.tracks[track]?.[i];
                        const barStart = i % sound.drums.stepsPerBar === 0;
                        const playhead = i === liveStep && (liveDrums || playing);
                        return (
                          <td
                            key={i}
                            className={`p-0.5 ${barStart ? "border-l border-[color:var(--border-secondary)]" : ""}`}
                          >
                            <button
                              type="button"
                              onClick={() => toggleDrum(track, i)}
                              className={`h-7 w-7 rounded-sm transition-colors ${
                                on
                                  ? "border-2 border-[color:var(--foreground)] bg-[color:var(--foreground)]"
                                  : "border-0 bg-transparent hover:bg-white/10"
                              } ${playhead ? "ring-2 ring-[color:var(--primary)]" : ""}`}
                              aria-label={`${track} step ${i + 1} ${on ? "on" : "off"}`}
                              aria-pressed={on}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Slider
              label="Master gain"
              value={sound.masterGain}
              min={0}
              max={1}
              step={0.05}
              onChange={(masterGain) => setSound({ masterGain })}
            />
          </section>

          {/* Pose synth */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">Pose synth</h2>
              <label className="flex items-center gap-1 text-[11px]">
                <input
                  type="checkbox"
                  checked={sound.synth.enabled}
                  onChange={(e) =>
                    setSound({
                      synth: { ...sound.synth, enabled: e.target.checked },
                    })
                  }
                />
                On
              </label>
            </div>
            <label className="block text-xs">
              Joint → pitch
              <ExportPanelSelect
                aria-label="Synth joint"
                triggerClassName="mt-1 w-full"
                value={sound.synth.joint}
                onSelect={(v) =>
                  setSound({
                    synth: {
                      ...sound.synth,
                      joint: v as SoundDesign["synth"]["joint"],
                    },
                  })
                }
                options={[
                  { value: "left_shoulder", label: "left shoulder angle" },
                  { value: "right_shoulder", label: "right shoulder angle" },
                  { value: "left_elbow", label: "left elbow angle" },
                  { value: "right_elbow", label: "right elbow angle" },
                  { value: "left_wrist_y", label: "left wrist height" },
                  { value: "right_wrist_y", label: "right wrist height" },
                ]}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs">
                Key
                <ExportPanelSelect
                  aria-label="Synth key"
                  triggerClassName="mt-1 w-full"
                  value={String(sound.synth.keyRoot)}
                  onSelect={(v) =>
                    setSound({
                      synth: {
                        ...sound.synth,
                        keyRoot: Number(v),
                      },
                    })
                  }
                  options={KEY_ROOT_LABELS.map((lab, i) => ({
                    value: String(i),
                    label: lab,
                  }))}
                />
              </label>
              <label className="text-xs">
                Scale
                <ExportPanelSelect
                  aria-label="Synth scale"
                  triggerClassName="mt-1 w-full"
                  value={sound.synth.scale}
                  onSelect={(v) =>
                    setSound({
                      synth: {
                        ...sound.synth,
                        scale: v as ScaleName,
                      },
                    })
                  }
                  options={[
                    { value: "minor", label: "minor" },
                    { value: "major", label: "major" },
                    { value: "dorian", label: "dorian" },
                    { value: "pentatonic", label: "pentatonic" },
                  ]}
                />
              </label>
            </div>
            <Slider
              label="Octave"
              value={sound.synth.octave}
              min={2}
              max={5}
              onChange={(octave) =>
                setSound({ synth: { ...sound.synth, octave } })
              }
            />
            <Slider
              label="Synth gain"
              value={sound.synth.gain}
              min={0}
              max={0.5}
              step={0.01}
              onChange={(gain) =>
                setSound({ synth: { ...sound.synth, gain } })
              }
            />
          </section>

          {/* Drone */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-medium">Drone</h2>
              <label className="flex items-center gap-1 text-[11px]">
                <input
                  type="checkbox"
                  checked={sound.drone.enabled}
                  onChange={(e) =>
                    setSound({
                      drone: { ...sound.drone, enabled: e.target.checked },
                    })
                  }
                />
                On
              </label>
            </div>
            <label className="block text-xs">
              Control source
              <ExportPanelSelect
                aria-label="Drone source"
                triggerClassName="mt-1 w-full"
                value={sound.drone.source}
                onSelect={(v) =>
                  setSound({
                    drone: {
                      ...sound.drone,
                      source: v as SoundDesign["drone"]["source"],
                    },
                  })
                }
                options={[
                  {
                    value: "hip_shoulder",
                    label: "torso length (hip–shoulder)",
                  },
                  { value: "shoulder_width", label: "shoulder width" },
                  { value: "body_y", label: "body height in frame" },
                ]}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs">
                Key
                <ExportPanelSelect
                  aria-label="Drone key"
                  triggerClassName="mt-1 w-full"
                  value={String(sound.drone.keyRoot)}
                  onSelect={(v) =>
                    setSound({
                      drone: {
                        ...sound.drone,
                        keyRoot: Number(v),
                      },
                    })
                  }
                  options={KEY_ROOT_LABELS.map((lab, i) => ({
                    value: String(i),
                    label: lab,
                  }))}
                />
              </label>
              <label className="text-xs">
                Scale
                <ExportPanelSelect
                  aria-label="Drone scale"
                  triggerClassName="mt-1 w-full"
                  value={sound.drone.scale}
                  onSelect={(v) =>
                    setSound({
                      drone: {
                        ...sound.drone,
                        scale: v as ScaleName,
                      },
                    })
                  }
                  options={[
                    { value: "minor", label: "minor" },
                    { value: "major", label: "major" },
                    { value: "dorian", label: "dorian" },
                    { value: "pentatonic", label: "pentatonic" },
                  ]}
                />
              </label>
            </div>
            <Slider
              label="Drone gain"
              value={sound.drone.gain}
              min={0}
              max={0.3}
              step={0.01}
              onChange={(gain) =>
                setSound({ drone: { ...sound.drone, gain } })
              }
            />
          </section>

          {/* Frost surface */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">
              Frost surface{" "}
              <span className="font-normal text-[color:var(--muted-foreground)]">
                ({editScope})
              </span>
            </h2>
            <Slider
              label="Blur"
              value={visual.surface.blur}
              min={0}
              max={60}
              onChange={(blur) =>
                updateVisual({ surface: { ...visual.surface, blur } })
              }
            />
            <Slider
              label="Grain"
              value={visual.surface.grain}
              min={0}
              max={40}
              onChange={(grain) =>
                updateVisual({ surface: { ...visual.surface, grain } })
              }
            />
            <Slider
              label="Desat"
              value={visual.surface.desat}
              min={0}
              max={1}
              step={0.05}
              onChange={(desat) =>
                updateVisual({ surface: { ...visual.surface, desat } })
              }
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={visual.surface.mono}
                onChange={(e) =>
                  updateVisual({
                    surface: { ...visual.surface, mono: e.target.checked },
                  })
                }
              />
              Mono frost
            </label>
          </section>

          {/* Peek */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Peek hole ({editScope})</h2>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={visual.peek.enabled !== false}
                onChange={(e) =>
                  updateVisual({
                    peek: { ...visual.peek, enabled: e.target.checked },
                  })
                }
              />
              Peek on
            </label>
            <Slider
              label="X"
              value={visual.peek.xFrac}
              min={0}
              max={0.8}
              step={0.01}
              onChange={(xFrac) =>
                updateVisual({ peek: { ...visual.peek, xFrac } })
              }
            />
            <Slider
              label="Y"
              value={visual.peek.yFrac}
              min={0}
              max={0.6}
              step={0.01}
              onChange={(yFrac) =>
                updateVisual({ peek: { ...visual.peek, yFrac } })
              }
            />
            <Slider
              label="Width"
              value={visual.peek.wFrac}
              min={0.01}
              max={0.7}
              step={0.01}
              onChange={(wFrac) =>
                updateVisual({ peek: { ...visual.peek, wFrac } })
              }
            />
            <Slider
              label="Height"
              value={visual.peek.hFrac}
              min={0.01}
              max={0.8}
              step={0.01}
              onChange={(hFrac) =>
                updateVisual({ peek: { ...visual.peek, hFrac } })
              }
            />
            <label className="block text-xs">
              Peek source
              <ExportPanelSelect
                aria-label="Peek source"
                triggerClassName="mt-1 w-full"
                value={visual.peek.source}
                onSelect={(v) =>
                  updateVisual({
                    peek: {
                      ...visual.peek,
                      source: v as FrostSource,
                    },
                  })
                }
                options={[
                  { value: "clean", label: "clean (model)" },
                  { value: "skeleton_anatomy", label: "skeleton (anatomical)" },
                  { value: "skeleton", label: "skeleton (HF registered)" },
                  { value: "ghost", label: "ghost plate" },
                ]}
              />
            </label>
            {(visual.peek.source === "skeleton_anatomy" ||
              visual.behind.source === "skeleton_anatomy") && (
              <label className="block text-xs">
                Anatomical style
                <ExportPanelSelect
                  aria-label="Anatomical skeleton style"
                  triggerClassName="mt-1 w-full"
                  value={visual.anatomyStyle || "gray"}
                  onSelect={(v) =>
                    updateVisual({ anatomyStyle: v as AnatomyStyle })
                  }
                  options={ANATOMY_STYLES}
                />
              </label>
            )}
            <Slider
              label="Peek blur"
              value={visual.peek.blur}
              min={0}
              max={20}
              step={0.5}
              onChange={(blur) =>
                updateVisual({ peek: { ...visual.peek, blur } })
              }
            />
            <Slider
              label="Peek grain"
              value={visual.peek.grain}
              min={0}
              max={30}
              onChange={(grain) =>
                updateVisual({ peek: { ...visual.peek, grain } })
              }
            />
            <label className="block text-xs">
              Peek grade (incl. invert)
              <ExportPanelSelect
                aria-label="Peek grade"
                triggerClassName="mt-1 w-full"
                value={visual.peek.grade}
                onSelect={(v) =>
                  updateVisual({
                    peek: {
                      ...visual.peek,
                      grade: v as FrostGrade,
                    },
                  })
                }
                options={[
                  { value: "none", label: "none" },
                  { value: "warm", label: "warm" },
                  { value: "cool", label: "cool" },
                  { value: "cyan_orange", label: "cyan / orange" },
                  { value: "invert", label: "invert (B/W luminance)" },
                ]}
              />
            </label>
            <Slider
              label="Grade strength"
              value={visual.peek.gradeStrength}
              min={0}
              max={1}
              step={0.05}
              onChange={(gradeStrength) =>
                updateVisual({ peek: { ...visual.peek, gradeStrength } })
              }
            />
            <div className="text-xs">
              <div className="mb-1">Bleed (open sides)</div>
              <p className="mb-1.5 text-[10px] text-[color:var(--muted-foreground)]">
                Multi-select — any combo of left / right / top / bottom. Open
                sides (and their corners) spill past the frame up to Bleed px;
                body pops over the white border where they meet.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {PEEK_BLEED_EDGES.map((edge) => {
                  const selected = normalizePeekBleed(visual.peek.bleed);
                  const on = selected.includes(edge);
                  return (
                    <button
                      key={edge}
                      type="button"
                      aria-pressed={on}
                      className={`rounded border px-2 py-1 text-[11px] capitalize transition-colors ${
                        on
                          ? "border-[color:var(--foreground)] bg-[color:var(--foreground)] text-[color:var(--background)]"
                          : "border-[color:var(--border-secondary)] bg-transparent text-[color:var(--muted-foreground)]"
                      }`}
                      onClick={() => {
                        const cur = normalizePeekBleed(visual.peek.bleed);
                        const next: PeekBleedEdge[] = cur.includes(edge)
                          ? cur.filter((e) => e !== edge)
                          : [...cur, edge];
                        updateVisual({
                          peek: { ...visual.peek, bleed: next },
                        });
                      }}
                    >
                      {edge}
                    </button>
                  );
                })}
              </div>
            </div>
            <Slider
              label="Bleed px"
              value={visual.peek.bleedPx ?? 0}
              min={0}
              max={400}
              step={10}
              onChange={(bleedPx) =>
                updateVisual({ peek: { ...visual.peek, bleedPx } })
              }
            />
          </section>

          {/* Behind */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Behind / ghost ({editScope})</h2>
            <label className="block text-xs">
              Behind source
              <ExportPanelSelect
                aria-label="Behind source"
                triggerClassName="mt-1 w-full"
                value={visual.behind.source}
                onSelect={(v) =>
                  updateVisual({
                    behind: {
                      ...visual.behind,
                      source: v as FrostSource,
                    },
                  })
                }
                options={[
                  { value: "clean", label: "clean" },
                  { value: "skeleton_anatomy", label: "skeleton (anatomical)" },
                  { value: "skeleton", label: "skeleton (HF registered)" },
                  { value: "ghost", label: "color-split ghost" },
                ]}
              />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!!visual.behind.color}
                onChange={(e) =>
                  updateVisual({
                    behind: { ...visual.behind, color: e.target.checked },
                  })
                }
              />
              Color frost (keep hue — not B&amp;W)
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={!!visual.behind.invert}
                onChange={(e) =>
                  updateVisual({
                    behind: { ...visual.behind, invert: e.target.checked },
                  })
                }
              />
              Invert behind / ghost (B/W luminance)
            </label>
          </section>

          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Ghost</h2>
            <p className="text-[10px] text-[color:var(--muted-foreground)]">
              Lag trails. Tint = cyan↔orange color-split (0 = natural).
            </p>
            <Slider
              label="Spread (px)"
              value={visual.ghost.spreadPx}
              min={0}
              max={80}
              onChange={(spreadPx) =>
                updateVisual({ ghost: { ...visual.ghost, spreadPx } })
              }
            />
            <Slider
              label="Classic tint (cyan/orange)"
              value={visual.ghost.tintStrength}
              min={0}
              max={1}
              step={0.05}
              onChange={(tintStrength) =>
                updateVisual({ ghost: { ...visual.ghost, tintStrength } })
              }
            />
            <label className="block text-xs">
              Lags
              <input
                className="mt-1 w-full rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1"
                defaultValue={visual.ghost.lags.join(",")}
                key={visual.ghost.lags.join(",")}
                onBlur={(e) => {
                  const lags = e.target.value
                    .split(",")
                    .map((s) => Number(s.trim()))
                    .filter((n) => Number.isFinite(n));
                  if (lags.length)
                    updateVisual({ ghost: { ...visual.ghost, lags } });
                }}
              />
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={visual.ghost.streak}
                onChange={(e) =>
                  updateVisual({
                    ghost: { ...visual.ghost, streak: e.target.checked },
                  })
                }
              />
              Foot motion streak
            </label>
          </section>

          {/* Mova overlays — three independent stacks */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Mova overlays ({editScope})</h2>
            <p className="text-[10px] text-[color:var(--muted-foreground)]">
              Skeleton / mobility from pose. Behind = frosted with the glass;
              Peek = sharp in the window (bleeds out the open side); Over =
              on top of frost + peek.
            </p>
            <OverlayLayerEditor
              title="Behind glass"
              hint="Drawn on the behind plate, then frosted"
              layer={
                visual.overlays?.behindGlass ?? defaultOverlayLayer()
              }
              onChange={(behindGlass) =>
                updateVisual({
                  overlays: {
                    ...(visual.overlays ?? {
                      behindGlass: defaultOverlayLayer(),
                      peek: defaultOverlayLayer(),
                      overGlass: defaultOverlayLayer(),
                    }),
                    behindGlass,
                  },
                })
              }
            />
            <OverlayLayerEditor
              title="In peek"
              hint="Inside the peek window; also spills through bleed"
              layer={visual.overlays?.peek ?? defaultOverlayLayer()}
              onChange={(peek) =>
                updateVisual({
                  overlays: {
                    ...(visual.overlays ?? {
                      behindGlass: defaultOverlayLayer(),
                      peek: defaultOverlayLayer(),
                      overGlass: defaultOverlayLayer(),
                    }),
                    peek,
                  },
                })
              }
            />
            <OverlayLayerEditor
              title="Over glass"
              hint="Full-frame on top of frost + peek (under chrome text)"
              layer={visual.overlays?.overGlass ?? defaultOverlayLayer()}
              onChange={(overGlass) =>
                updateVisual({
                  overlays: {
                    ...(visual.overlays ?? {
                      behindGlass: defaultOverlayLayer(),
                      peek: defaultOverlayLayer(),
                      overGlass: defaultOverlayLayer(),
                    }),
                    overGlass,
                  },
                })
              }
            />
          </section>

          {/* Chrome */}
          <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
            <h2 className="text-sm font-medium">Chrome ({editScope})</h2>
            <Slider
              label="Border"
              value={visual.chrome.border}
              min={0}
              max={6}
              onChange={(border) =>
                updateVisual({ chrome: { ...visual.chrome, border } })
              }
            />
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={visual.chrome.reticle}
                onChange={(e) =>
                  updateVisual({
                    chrome: { ...visual.chrome, reticle: e.target.checked },
                  })
                }
              />
              Reticle +
            </label>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={visual.invertFrame}
                onChange={(e) =>
                  updateVisual({ invertFrame: e.target.checked })
                }
              />
              Invert whole frame (B/W luminance)
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium">Text lines</span>
                <button
                  type="button"
                  className="rounded border border-[color:var(--border-secondary)] px-2 py-0.5 text-[11px]"
                  onClick={() => {
                    const n = visual.chrome.texts.length;
                    updateVisual({
                      chrome: {
                        ...visual.chrome,
                        texts: [
                          ...visual.chrome.texts,
                          defaultFrostText("", {
                            yFrac: Math.min(0.92, 0.06 + n * 0.025),
                          }),
                        ],
                      },
                    });
                  }}
                >
                  + Add text
                </button>
              </div>
              {visual.chrome.texts.map((t, i) => (
                <div
                  key={i}
                  className="space-y-2 rounded border border-[color:var(--border-secondary)] p-2"
                >
                  <div className="flex items-start gap-2">
                    <textarea
                      className="min-h-[4.5rem] min-w-0 flex-1 rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1 text-sm leading-snug"
                      value={t.text}
                      placeholder={"who\nare\nyou"}
                      rows={3}
                      onChange={(e) => {
                        const texts = visual.chrome.texts.slice();
                        texts[i] = { ...t, text: e.target.value };
                        updateVisual({ chrome: { ...visual.chrome, texts } });
                      }}
                    />
                    <button
                      type="button"
                      className="shrink-0 text-[11px] text-[color:var(--muted-foreground)] underline"
                      onClick={() => {
                        const texts = visual.chrome.texts.filter((_, j) => j !== i);
                        updateVisual({ chrome: { ...visual.chrome, texts } });
                      }}
                    >
                      Remove
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <label className="flex items-center gap-2 text-xs">
                      Color
                      <input
                        type="color"
                        className="h-7 w-10 cursor-pointer rounded border border-[color:var(--border-secondary)] bg-transparent"
                        value={/^#[0-9a-fA-F]{6}$/.test(t.color || "")
                          ? t.color
                          : "#ffffff"}
                        onChange={(e) => {
                          const texts = visual.chrome.texts.slice();
                          texts[i] = { ...t, color: e.target.value };
                          updateVisual({ chrome: { ...visual.chrome, texts } });
                        }}
                      />
                    </label>
                    <input
                      className="min-w-0 flex-1 rounded border border-[color:var(--border-secondary)] bg-transparent px-2 py-1 text-[11px] font-mono"
                      value={t.color ?? "#ffffff"}
                      onChange={(e) => {
                        const texts = visual.chrome.texts.slice();
                        texts[i] = { ...t, color: e.target.value };
                        updateVisual({ chrome: { ...visual.chrome, texts } });
                      }}
                    />
                  </div>
                  <label className="block text-xs">
                    Roboto
                    <ExportPanelSelect
                      aria-label={`Typeface ${i + 1}`}
                      triggerClassName="mt-1 w-full"
                      value={t.typeface ?? "roboto"}
                      onSelect={(v) => {
                        const texts = visual.chrome.texts.slice();
                        texts[i] = {
                          ...t,
                          typeface: v as FrostTypeface,
                        };
                        updateVisual({ chrome: { ...visual.chrome, texts } });
                      }}
                      options={FROST_TYPEFACES.map((f) => ({
                        value: f.id,
                        label: f.label,
                      }))}
                    />
                  </label>
                  <Slider
                    label="Size (px)"
                    value={t.sizePx ?? 22}
                    min={12}
                    max={96}
                    step={1}
                    onChange={(sizePx) => {
                      const texts = visual.chrome.texts.slice();
                      texts[i] = { ...t, sizePx };
                      updateVisual({ chrome: { ...visual.chrome, texts } });
                    }}
                  />
                  <Slider
                    label="X"
                    value={t.xFrac}
                    min={0}
                    max={0.95}
                    step={0.01}
                    onChange={(xFrac) => {
                      const texts = visual.chrome.texts.slice();
                      texts[i] = { ...t, xFrac };
                      updateVisual({ chrome: { ...visual.chrome, texts } });
                    }}
                  />
                  <Slider
                    label="Y"
                    value={t.yFrac}
                    min={0}
                    max={0.95}
                    step={0.01}
                    onChange={(yFrac) => {
                      const texts = visual.chrome.texts.slice();
                      texts[i] = { ...t, yFrac };
                      updateVisual({ chrome: { ...visual.chrome, texts } });
                    }}
                  />
                </div>
              ))}
            </div>

            <button
              type="button"
              className="text-xs underline"
              onClick={() => setRecipe(starterRecipe())}
            >
              Reset starter recipe
            </button>
          </section>

          <p className="pb-8 text-[11px] leading-relaxed text-[color:var(--muted-foreground)]">
            Export: Recipe JSON + WAV (includes custom samples in the stem),
            then <code>render_recipe.py</code> +{" "}
            <code>mux_frost_audio.py</code>. Song waveform / audio-bed mode is a
            separate UX (replaces drum+synth), not this panel.
          </p>
        </div>
      </div>
    </div>
  );
}

export default function FrostLabPage() {
  return (
    <PartnerGate>
      <FrostLabInner />
    </PartnerGate>
  );
}
