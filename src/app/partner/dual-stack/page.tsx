"use client";

import { Player } from "@remotion/player";
import { useCallback, useEffect, useMemo, useState } from "react";
import ExportPanelSelect from "../../../components/ExportPanelSelect";
import PartnerGate from "../../../components/partner/PartnerGate";
import {
  DualStackPlank,
  dualStackTotalFrames,
} from "../../../../reels/src/plankDuo/DualStackPlank";
import {
  DEFAULT_GF_COLOR,
  DEFAULT_TREY_COLOR,
  DUAL_STACK_LEFT_LEG_BONES,
  DUAL_STACK_LEFT_LEG_JOINTS,
  DUAL_STACK_RIGHT_BONES,
  DUAL_STACK_RIGHT_JOINTS,
  defaultSlideConfig,
  defaultSlideConfigFromRow,
  normalizeSlideConfig,
  type DualStackLineStyle,
  type DualStackManifestRow,
  type DualStackMobilityArc,
  type DualStackMobilityAxis,
  type DualStackSlideConfig,
  type OverlayDepth,
} from "../../../../reels/src/plankDuo/types";
import { DEFAULT_FPS } from "../../../../reels/src/types";
import {
  MOBILITY_ARC_JOINT_OPTIONS,
  MOBILITY_AXIS_POINT_OPTIONS,
} from "../../motion-explore/effect-config/jointOptions";

const fieldClass =
  "w-full rounded-lg border px-2 py-1.5 text-sm text-[color:var(--foreground)]";
const fieldStyle = {
  borderColor: "var(--border-secondary)",
  backgroundColor: "var(--background)",
} as const;

const TRACE_JOINT_OPTIONS = [
  { value: "left_knee", label: "Left knee" },
  { value: "right_knee", label: "Right knee" },
  { value: "left_hip", label: "Left hip" },
  { value: "right_hip", label: "Right hip" },
  { value: "left_elbow", label: "Left elbow" },
  { value: "right_elbow", label: "Right elbow" },
  { value: "left_shoulder", label: "Left shoulder" },
  { value: "right_shoulder", label: "Right shoulder" },
];

const MOBILITY_AXIS_OPTIONS = MOBILITY_AXIS_POINT_OPTIONS.map((o) => ({
  value: o.key,
  label: o.label,
}));
const MOBILITY_ARC_OPTIONS = MOBILITY_ARC_JOINT_OPTIONS.map((o) => ({
  value: o.key,
  label: o.label,
}));

function newMobilityId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

function hasBoneGroup(
  selected: string[] | null | undefined,
  group: readonly string[]
): boolean {
  const set = new Set(selected ?? []);
  return group.every((b) => set.has(b));
}

function toggleBoneGroup(
  selectedBones: string[] | null | undefined,
  selectedJoints: number[] | null | undefined,
  bones: readonly string[],
  joints: readonly number[],
  enabled: boolean
): { selectedBones: string[]; selectedJoints: number[]; side: "right" | "both" } {
  const boneSet = new Set(selectedBones ?? [...DUAL_STACK_RIGHT_BONES]);
  const jointSet = new Set(selectedJoints ?? [...DUAL_STACK_RIGHT_JOINTS]);
  if (enabled) {
    bones.forEach((b) => boneSet.add(b));
    joints.forEach((j) => jointSet.add(j));
  } else {
    bones.forEach((b) => boneSet.delete(b));
    joints.forEach((j) => jointSet.delete(j));
  }
  const nextBones = [...boneSet];
  const nextJoints = [...jointSet].sort((a, b) => a - b);
  const hasLeft = DUAL_STACK_LEFT_LEG_BONES.some((b) => boneSet.has(b));
  return {
    selectedBones: nextBones,
    selectedJoints: nextJoints,
    side: hasLeft ? "both" : "right",
  };
}

function syncMobilityItemStyles(
  axes: DualStackMobilityAxis[],
  arcs: DualStackMobilityArc[],
  style: {
    color?: string | null;
    lineWidth?: number;
    lineLength?: number;
    lineStyle?: DualStackLineStyle;
    capStyle?: DualStackSlideConfig["geometry"]["mobilityCapStyle"];
    opacity?: number;
  }
): { mobilityAxes: DualStackMobilityAxis[]; mobilityArcs: DualStackMobilityArc[] } {
  const axisPatch: Partial<DualStackMobilityAxis> = {};
  const arcPatch: Partial<DualStackMobilityArc> = {};
  if (style.color != null) {
    axisPatch.color = style.color;
    arcPatch.color = style.color;
  }
  if (style.lineWidth != null) {
    axisPatch.lineWidth = style.lineWidth;
    arcPatch.lineWidth = style.lineWidth;
  }
  if (style.lineLength != null) axisPatch.lineLength = style.lineLength;
  if (style.lineStyle != null) {
    axisPatch.lineStyle = style.lineStyle;
    arcPatch.lineStyle = style.lineStyle;
  }
  if (style.capStyle != null) axisPatch.capStyle = style.capStyle;
  if (style.opacity != null) {
    axisPatch.opacity = style.opacity;
    arcPatch.opacity = style.opacity;
  }
  return {
    mobilityAxes: axes.map((a) => ({ ...a, ...axisPatch })),
    mobilityArcs: arcs.map((a) => ({ ...a, ...arcPatch })),
  };
}

/** Figma DualStack: two 16:9 bands → 1920×2160 (8:9). Height-first in the stage. */
const DUAL_STACK_COMP_W = 1920;
const DUAL_STACK_COMP_H = 2160;
const DUAL_STACK_RATIO = DUAL_STACK_COMP_W / DUAL_STACK_COMP_H; // 8/9

function stagePixels(stageW: number, stageH: number) {
  // Prefer full stage height; width flexes. Shrink only if stage is too narrow.
  let h = Math.max(2, Math.floor(stageH));
  let w = Math.max(2, Math.floor(h * DUAL_STACK_RATIO));
  if (w > stageW && stageW > 2) {
    w = Math.floor(stageW);
    h = Math.max(2, Math.floor(w / DUAL_STACK_RATIO));
  }
  return {
    w,
    h,
    compW: DUAL_STACK_COMP_W,
    compH: DUAL_STACK_COMP_H,
  };
}

export default function DualStackPage() {
  return (
    <PartnerGate>
      <DualStackInner />
    </PartnerGate>
  );
}

function DualStackInner() {
  const [rows, setRows] = useState<DualStackManifestRow[]>([]);
  const [slug, setSlug] = useState<string>("plancha");
  const [config, setConfig] = useState<DualStackSlideConfig>(() =>
    defaultSlideConfig("plancha", "Plancha", 4)
  );
  const [status, setStatus] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [baking, setBaking] = useState(false);
  const [addAxisTarget, setAddAxisTarget] = useState("right_shoulder");
  const [addAxisOrient, setAddAxisOrient] = useState<"vertical" | "horizontal">(
    "vertical"
  );
  const [addArcJoint, setAddArcJoint] = useState("right_hip");
  const [poseStatus, setPoseStatus] = useState<string>("checking poses…");
  const [desktop, setDesktop] = useState(true);
  const [previewSize, setPreviewSize] = useState(() =>
    typeof window === "undefined"
      ? stagePixels(720, 900)
      : stagePixels(Math.max(320, window.innerWidth - 300), window.innerHeight)
  );

  // Size from the viewport — not flex/absolute measurements (those were collapsing to 0).
  useEffect(() => {
    const update = () => {
      const isDesktop = window.matchMedia("(min-width: 1024px)").matches;
      setDesktop(isDesktop);
      const asideW = isDesktop ? 300 : 0;
      const stageW = Math.max(160, window.innerWidth - asideW);
      const stageH = isDesktop
        ? Math.max(160, window.innerHeight)
        : Math.max(160, Math.floor(window.innerHeight * 0.6));
      const next = stagePixels(stageW, stageH);
      setPreviewSize((prev) =>
        prev.w === next.w && prev.h === next.h ? prev : next
      );
    };
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // Keep document from scrolling behind the fixed lab chrome.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const res = await fetch("/api/partner/dual-stack/manifest");
        const data = (await res.json()) as {
          rows?: DualStackManifestRow[];
          error?: string;
        };
        if (cancelled) return;
        const list = data.rows ?? [];
        setRows(list);
        if (list[0]?.slug) setSlug(list[0].slug);
        if (data.error) setStatus(data.error);
      } catch (e) {
        if (!cancelled) {
          setStatus(e instanceof Error ? e.message : "manifest failed");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const mergeCutsFromRow = useCallback(
    (cfg: DualStackSlideConfig, row?: DualStackManifestRow) => {
      if (!row) return cfg;
      const gfStart = cfg.cuts?.gfStart ?? row.gf_start;
      const gfEnd = cfg.cuts?.gfEnd ?? row.gf_end;
      const treyStart = cfg.cuts?.treyStart ?? row.trey_start;
      const treyEnd = cfg.cuts?.treyEnd ?? row.trey_end;
      const gfFile = cfg.cuts?.gfFile ?? row.gf_file;
      const treyFile = cfg.cuts?.treyFile ?? row.trey_file;
      const dur = Math.max(2, gfEnd - gfStart);
      return normalizeSlideConfig({
        ...cfg,
        durationInFrames: Math.max(30, Math.round(dur * DEFAULT_FPS)),
        cuts: {
          gfStart,
          gfEnd,
          treyStart,
          treyEnd,
          gfFile,
          treyFile,
        },
        gf: {
          ...cfg.gf,
          plateSrc: `/api/partner/dual-stack/asset?kind=source&file=${encodeURIComponent(gfFile)}`,
          sourceStartSec: gfStart,
        },
        trey: {
          ...cfg.trey,
          plateSrc: `/api/partner/dual-stack/asset?kind=source&file=${encodeURIComponent(treyFile)}`,
          sourceStartSec: treyStart,
        },
      });
    },
    []
  );

  const attachLocalPoses = useCallback(
    async (cfg: DualStackSlideConfig): Promise<DualStackSlideConfig> => {
      const loadWho = async (who: "gf" | "trey") => {
        const res = await fetch(
          `/api/partner/dual-stack/asset?kind=poses&who=${who}`
        );
        if (!res.ok) return null;
        const doc = (await res.json()) as {
          poses?: DualStackSlideConfig["gf"]["poses"];
          timestamps?: number[];
          frameIntervalSec?: number;
          videoWidth?: number;
          videoHeight?: number;
        };
        if (!Array.isArray(doc.poses) || doc.poses.length === 0) return null;
        return doc;
      };
      const [gfDoc, treyDoc] = await Promise.all([
        loadWho("gf"),
        loadWho("trey"),
      ]);
      const gfCount = gfDoc?.poses?.length ?? 0;
      const treyCount = treyDoc?.poses?.length ?? 0;
      setPoseStatus(
        gfCount && treyCount
          ? `Poses ready · Camila ${gfCount} · Trey ${treyCount}`
          : gfCount || treyCount
            ? `Partial poses · Camila ${gfCount} · Trey ${treyCount}`
            : "No poses yet — Bake poses (manifest windows)"
      );
      return normalizeSlideConfig({
        ...cfg,
        gf: {
          ...cfg.gf,
          poses: gfDoc?.poses ?? null,
          poseTimestamps: gfDoc?.timestamps ?? null,
          frameIntervalSec: gfDoc?.frameIntervalSec ?? 0.1,
          playbackPixelSize:
            gfDoc?.videoWidth && gfDoc?.videoHeight
              ? { width: gfDoc.videoWidth, height: gfDoc.videoHeight }
              : cfg.gf.playbackPixelSize,
        },
        trey: {
          ...cfg.trey,
          poses: treyDoc?.poses ?? null,
          poseTimestamps: treyDoc?.timestamps ?? null,
          frameIntervalSec: treyDoc?.frameIntervalSec ?? 0.1,
          playbackPixelSize:
            treyDoc?.videoWidth && treyDoc?.videoHeight
              ? { width: treyDoc.videoWidth, height: treyDoc.videoHeight }
              : cfg.trey.playbackPixelSize,
        },
      });
    },
    []
  );

  const loadConfig = useCallback(
    async (nextSlug: string) => {
      const row = rows.find((r) => r.slug === nextSlug);
      setStatus("Loading config…");
      try {
        if (!row) {
          setConfig(defaultSlideConfig(nextSlug, nextSlug, 4));
          setStatus(`No manifest row for ${nextSlug}`);
          return;
        }
        const q = new URLSearchParams({
          slug: nextSlug,
          title: row.exercise,
          durationSec: String(Math.max(2, row.gf_end - row.gf_start)),
        });
        const res = await fetch(`/api/partner/dual-stack/config?${q}`);
        const data = (await res.json()) as {
          config?: DualStackSlideConfig;
          source?: string;
          error?: string;
        };
        if (!data.config) {
          setConfig(defaultSlideConfigFromRow(row));
          setStatus(data.error ?? "defaults from manifest");
          return;
        }
        let cfg = normalizeSlideConfig(data.config);
        if (data.source !== "disk") {
          cfg = defaultSlideConfigFromRow(row);
        }
        cfg = mergeCutsFromRow(cfg, row);
        cfg = await attachLocalPoses(cfg);
        setConfig(cfg);
        setStatus(
          data.source === "disk"
            ? `Loaded ${nextSlug}.json · continuous sources`
            : `Defaults for ${nextSlug} · continuous sources`
        );
      } catch (e) {
        setStatus(e instanceof Error ? e.message : "load failed");
      }
    },
    [attachLocalPoses, mergeCutsFromRow, rows]
  );

  useEffect(() => {
    if (!slug || loading) return;
    void loadConfig(slug);
  }, [slug, loading, loadConfig]);

  const patch = useCallback((partial: Partial<DualStackSlideConfig>) => {
    setConfig((c) => normalizeSlideConfig({ ...c, ...partial }));
  }, []);

  const saveConfig = useCallback(async () => {
    setSaving(true);
    setStatus("Saving…");
    try {
      const res = await fetch("/api/partner/dual-stack/config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setStatus(data.error ?? "save failed");
        return;
      }
      setStatus(`Saved slideConfigs/${config.slug}.json`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : "save failed");
    } finally {
      setSaving(false);
    }
  }, [config]);

  const applySlideWindow = useCallback(() => {
    const gfFile = config.cuts.gfFile || "IMG_5590_1_1_1.mp4";
    const treyFile = config.cuts.treyFile || "IMG_5589.mov";
    const dur = Math.max(2, config.cuts.gfEnd - config.cuts.gfStart);
    patch({
      durationInFrames: Math.max(30, Math.round(dur * DEFAULT_FPS)),
      gf: {
        ...config.gf,
        plateSrc: `/api/partner/dual-stack/asset?kind=source&file=${encodeURIComponent(gfFile)}`,
        sourceStartSec: config.cuts.gfStart,
      },
      trey: {
        ...config.trey,
        plateSrc: `/api/partner/dual-stack/asset?kind=source&file=${encodeURIComponent(treyFile)}`,
        sourceStartSec: config.cuts.treyStart,
      },
    });
    setStatus(
      `Slide window · Camila ${config.cuts.gfStart.toFixed(1)}–${config.cuts.gfEnd.toFixed(1)}s · Trey ${config.cuts.treyStart.toFixed(1)}–${config.cuts.treyEnd.toFixed(1)}s`
    );
  }, [config, patch]);

  const startBake = useCallback(
    async (target: "poses" | "mattes") => {
      setBaking(true);
      setStatus(`Starting ${target} bake (manifest windows)…`);
      try {
        const res = await fetch("/api/partner/dual-stack/bake", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target,
            mode: "manifest",
            who: "both",
            interval: 0.1,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          error?: string;
          started?: string[];
        };
        if (!res.ok || !data.ok) {
          setStatus(data.error ?? "bake failed to start");
          return;
        }
        setStatus(
          `${target} bake started (${(data.started ?? []).join(", ")}). Polling…`
        );
        const poll = async () => {
          for (let i = 0; i < 120; i++) {
            await new Promise((r) => setTimeout(r, 5000));
            const h = await fetch("/api/partner/dual-stack/hydrate");
            const j = (await h.json()) as {
              poses?: {
                gf?: { exists?: boolean; poseCount?: number };
                trey?: { exists?: boolean; poseCount?: number };
              };
              bake?: { poses?: { status?: string; done?: number; total?: number } };
            };
            const prog = j.bake?.poses;
            if (prog?.status === "running" && prog.total) {
              setPoseStatus(`Baking poses… ${prog.done ?? 0}/${prog.total}`);
            }
            if (
              target === "poses" &&
              j.poses?.gf?.exists &&
              j.poses?.trey?.exists
            ) {
              const next = await attachLocalPoses(config);
              setConfig(next);
              setStatus("Pose bake ready — overlays hydrated");
              return;
            }
            if (prog?.status === "done") {
              const next = await attachLocalPoses(config);
              setConfig(next);
              setStatus("Pose bake finished");
              return;
            }
          }
          setStatus("Bake still running in background — refresh later");
        };
        void poll();
      } catch (e) {
        setStatus(e instanceof Error ? e.message : "bake failed");
      } finally {
        setBaking(false);
      }
    },
    [attachLocalPoses, config]
  );

  const inputProps = useMemo(() => ({ slides: [config] }), [config]);
  const durationInFrames = dualStackTotalFrames([config]);
  const durationSec = (durationInFrames / DEFAULT_FPS).toFixed(1);
  return (
    <div
      className="fixed inset-0 z-50 box-border flex overflow-hidden bg-[color:var(--background)] text-[color:var(--foreground)]"
      style={{
        height: "100dvh",
        width: "100vw",
        flexDirection: desktop ? "row" : "column",
      }}
    >
      {/* Black stage = player width only (no side letterbox). */}
      <div
        className="relative shrink-0 overflow-hidden bg-black"
        style={{
          width: desktop ? previewSize.w : "100%",
          height: desktop ? previewSize.h : previewSize.h,
          flex: desktop ? `0 0 ${previewSize.w}px` : `0 0 ${previewSize.h}px`,
        }}
      >
        <Player
          key={`${config.slug}-${config.gf.plateSrc}-${config.trey.plateSrc}`}
          component={DualStackPlank}
          inputProps={inputProps}
          durationInFrames={durationInFrames}
          compositionWidth={previewSize.compW}
          compositionHeight={previewSize.compH}
          fps={DEFAULT_FPS}
          style={{ width: previewSize.w, height: previewSize.h }}
          controls
          loop
          acknowledgeRemotionLicense
        />
      </div>

      <aside
        className="relative z-20 flex min-h-0 min-w-0 flex-col space-y-3 overflow-y-auto overscroll-contain border-[color:var(--border-secondary)] bg-[color:var(--background)] p-3"
        style={{
          flex: desktop ? "1 1 0%" : "0 0 40dvh",
          width: desktop ? "auto" : "100%",
          minWidth: desktop ? 280 : 0,
          height: desktop ? "100dvh" : "40dvh",
          borderLeft: desktop ? "1px solid var(--border-secondary)" : undefined,
          borderTop: desktop ? undefined : "1px solid var(--border-secondary)",
        }}
      >
        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium">Slide</h2>
            <span className="truncate text-[10px] text-[color:var(--muted-foreground)]">
              {loading ? "…" : status || `${durationSec}s`}
            </span>
          </div>
          <ExportPanelSelect
            aria-label="Slide"
            value={slug}
            disabled={loading || rows.length === 0}
            searchable={rows.length > 6}
            searchPlaceholder="Search slides…"
            placeholder={loading ? "Loading…" : "Select slide…"}
            onSelect={(v) => {
              setSlug(v);
              void loadConfig(v);
            }}
            options={rows.map((r) => ({
              value: r.slug,
              label: r.exercise,
            }))}
            contentClassName="max-h-72"
          />
          <input
            className={fieldClass}
            style={fieldStyle}
            value={config.title}
            onChange={(e) => patch({ title: e.target.value })}
            aria-label="Title"
          />
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Offline bake</h2>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            {poseStatus}
          </p>
          <button
            type="button"
            disabled={baking}
            onClick={() => void startBake("poses")}
            className="w-full rounded-md bg-[color:var(--primary)] px-3 py-1.5 text-xs font-medium text-[color:var(--primary-foreground)] disabled:opacity-60"
          >
            {baking ? "Starting…" : "Bake poses (manifest windows)"}
          </button>
          <button
            type="button"
            disabled={baking}
            onClick={() => void startBake("mattes")}
            className="w-full rounded-md border border-[color:var(--border-secondary)] px-3 py-1.5 text-xs disabled:opacity-60"
          >
            Bake mattes (manifest windows)
          </button>
          <button
            type="button"
            disabled={baking}
            onClick={() => void attachLocalPoses(config).then(setConfig)}
            className="w-full rounded-md border border-[color:var(--border-secondary)] px-3 py-1.5 text-xs"
          >
            Reload poses from disk
          </button>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Slide window (source timestamps)</h2>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            Continuous sources — set seconds, Apply window, Save. No re-cut.
          </p>
          <Slider
            label={`Camila start · ${config.cuts.gfStart.toFixed(1)}s`}
            value={config.cuts.gfStart}
            min={0}
            max={840}
            step={0.5}
            onChange={(gfStart) =>
              patch({
                cuts: {
                  ...config.cuts,
                  gfStart,
                  gfEnd: Math.max(config.cuts.gfEnd, gfStart + 0.5),
                },
              })
            }
          />
          <Slider
            label={`Camila end · ${config.cuts.gfEnd.toFixed(1)}s`}
            value={config.cuts.gfEnd}
            min={0}
            max={840}
            step={0.5}
            onChange={(gfEnd) =>
              patch({
                cuts: {
                  ...config.cuts,
                  gfEnd,
                  gfStart: Math.min(config.cuts.gfStart, gfEnd - 0.5),
                },
              })
            }
          />
          <Slider
            label={`Trey start · ${config.cuts.treyStart.toFixed(1)}s`}
            value={config.cuts.treyStart}
            min={0}
            max={840}
            step={0.5}
            onChange={(treyStart) =>
              patch({
                cuts: {
                  ...config.cuts,
                  treyStart,
                  treyEnd: Math.max(config.cuts.treyEnd, treyStart + 0.5),
                },
              })
            }
          />
          <Slider
            label={`Trey end · ${config.cuts.treyEnd.toFixed(1)}s`}
            value={config.cuts.treyEnd}
            min={0}
            max={840}
            step={0.5}
            onChange={(treyEnd) =>
              patch({
                cuts: {
                  ...config.cuts,
                  treyEnd,
                  treyStart: Math.min(config.cuts.treyStart, treyEnd - 0.5),
                },
              })
            }
          />
          <button
            type="button"
            onClick={applySlideWindow}
            className="w-full rounded-md border border-[color:var(--border-secondary)] px-3 py-1.5 text-xs"
          >
            Apply slide window
          </button>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Skeleton (app effect)</h2>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            Camila / Trey colors paint each band’s skeleton.
          </p>
          <div className="flex gap-3">
            <label className="flex flex-1 items-center gap-2 text-xs">
              Camila
              <input
                type="color"
                value={config.colors.gf || DEFAULT_GF_COLOR}
                onChange={(e) =>
                  patch({ colors: { ...config.colors, gf: e.target.value } })
                }
              />
            </label>
            <label className="flex flex-1 items-center gap-2 text-xs">
              Trey
              <input
                type="color"
                value={config.colors.trey || DEFAULT_TREY_COLOR}
                onChange={(e) =>
                  patch({ colors: { ...config.colors, trey: e.target.value } })
                }
              />
            </label>
          </div>
          <Toggle
            label="Enabled"
            checked={config.skeleton.enabled}
            onChange={(enabled) =>
              patch({ skeleton: { ...config.skeleton, enabled } })
            }
          />
          <Toggle
            label="Bones"
            checked={config.skeleton.showBones !== false}
            onChange={(showBones) =>
              patch({ skeleton: { ...config.skeleton, showBones } })
            }
          />
          <Toggle
            label="Joints"
            checked={config.skeleton.showJoints !== false}
            onChange={(showJoints) =>
              patch({ skeleton: { ...config.skeleton, showJoints } })
            }
          />
          <Slider
            label={`Bone weight · ${config.skeleton.boneWeight}`}
            value={config.skeleton.boneWeight}
            min={1}
            max={12}
            step={1}
            onChange={(boneWeight) =>
              patch({ skeleton: { ...config.skeleton, boneWeight } })
            }
          />
          <Slider
            label={`Joint size · ${config.skeleton.jointSize}`}
            value={config.skeleton.jointSize}
            min={1}
            max={16}
            step={1}
            onChange={(jointSize) =>
              patch({ skeleton: { ...config.skeleton, jointSize } })
            }
          />
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">Line</span>
            <ExportPanelSelect
              aria-label="Bone line style"
              value={config.skeleton.boneLineStyle}
              onSelect={(v) =>
                patch({
                  skeleton: {
                    ...config.skeleton,
                    boneLineStyle: v as DualStackLineStyle,
                  },
                })
              }
              options={[
                { value: "solid", label: "Solid" },
                { value: "dashed", label: "Dashed" },
                { value: "dotted", label: "Dotted" },
              ]}
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Depth vs body matte
            </span>
            <ExportPanelSelect
              aria-label="Skeleton depth"
              value={config.skeleton.depth ?? "front"}
              onSelect={(v) =>
                patch({
                  skeleton: { ...config.skeleton, depth: v as OverlayDepth },
                })
              }
              options={[
                { value: "front", label: "In front of body matte" },
                { value: "behind", label: "Behind body matte" },
              ]}
            />
          </label>
          <p className="pt-1 text-[10px] text-[color:var(--muted-foreground)]">
            Bone groups (same as app skeleton-overlay)
          </p>
          <Toggle
            label="Right chain (default plank side)"
            checked={hasBoneGroup(
              config.skeleton.selectedBones,
              DUAL_STACK_RIGHT_BONES
            )}
            onChange={(on) => {
              const next = toggleBoneGroup(
                config.skeleton.selectedBones,
                config.skeleton.selectedJoints,
                DUAL_STACK_RIGHT_BONES,
                DUAL_STACK_RIGHT_JOINTS,
                on
              );
              patch({ skeleton: { ...config.skeleton, ...next } });
            }}
          />
          <Toggle
            label="Left leg (elevación / both legs)"
            checked={hasBoneGroup(
              config.skeleton.selectedBones,
              DUAL_STACK_LEFT_LEG_BONES
            )}
            onChange={(on) => {
              const next = toggleBoneGroup(
                config.skeleton.selectedBones,
                config.skeleton.selectedJoints,
                DUAL_STACK_LEFT_LEG_BONES,
                DUAL_STACK_LEFT_LEG_JOINTS,
                on
              );
              patch({ skeleton: { ...config.skeleton, ...next } });
            }}
          />
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Form line</h2>
          <Toggle
            label="Shoulder → heel"
            checked={config.geometry.straightness}
            onChange={(straightness) =>
              patch({
                geometry: {
                  ...config.geometry,
                  enabled: true,
                  straightness,
                },
              })
            }
          />
          <Toggle
            label="Full-width"
            checked={config.geometry.fullWidth}
            onChange={(fullWidth) =>
              patch({ geometry: { ...config.geometry, fullWidth } })
            }
          />
          <label className="flex items-center gap-2 text-xs">
            Color
            <input
              type="color"
              value={config.geometry.formColor || "#ffffff"}
              onChange={(e) =>
                patch({
                  geometry: { ...config.geometry, formColor: e.target.value },
                })
              }
            />
          </label>
          <Slider
            label={`Width · ${config.geometry.formLineWidth}`}
            value={config.geometry.formLineWidth}
            min={1}
            max={8}
            step={0.5}
            onChange={(formLineWidth) =>
              patch({ geometry: { ...config.geometry, formLineWidth } })
            }
          />
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">Style</span>
            <ExportPanelSelect
              aria-label="Form line style"
              value={config.geometry.formLineStyle}
              onSelect={(v) =>
                patch({
                  geometry: {
                    ...config.geometry,
                    formLineStyle: v as DualStackLineStyle,
                  },
                })
              }
              options={[
                { value: "solid", label: "Solid" },
                { value: "dashed", label: "Dashed" },
                { value: "dotted", label: "Dotted" },
              ]}
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Depth vs body matte
            </span>
            <ExportPanelSelect
              aria-label="Form line depth"
              value={config.geometry.formDepth ?? "front"}
              onSelect={(v) =>
                patch({
                  geometry: {
                    ...config.geometry,
                    formDepth: v as OverlayDepth,
                  },
                })
              }
              options={[
                { value: "front", label: "In front of body matte" },
                { value: "behind", label: "Behind body matte" },
              ]}
            />
          </label>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Mobility geometry (app)</h2>
          <Toggle
            label="Enabled"
            checked={config.geometry.mobility}
            onChange={(mobility) =>
              patch({
                geometry: { ...config.geometry, enabled: true, mobility },
              })
            }
          />
          <label className="flex items-center gap-2 text-xs">
            Color
            <input
              type="color"
              value={config.geometry.mobilityColor || "#ffffff"}
              onChange={(e) => {
                const mobilityColor = e.target.value;
                const synced = syncMobilityItemStyles(
                  config.geometry.mobilityAxes,
                  config.geometry.mobilityArcs,
                  { color: mobilityColor }
                );
                patch({
                  geometry: {
                    ...config.geometry,
                    mobilityColor,
                    ...synced,
                  },
                });
              }}
            />
          </label>
          <Slider
            label={`Line width · ${config.geometry.mobilityLineWidth}`}
            value={config.geometry.mobilityLineWidth}
            min={0.5}
            max={8}
            step={0.5}
            onChange={(mobilityLineWidth) => {
              const synced = syncMobilityItemStyles(
                config.geometry.mobilityAxes,
                config.geometry.mobilityArcs,
                { lineWidth: mobilityLineWidth }
              );
              patch({
                geometry: {
                  ...config.geometry,
                  mobilityLineWidth,
                  ...synced,
                },
              });
            }}
          />
          <Slider
            label={`Line length · ${Math.round(config.geometry.mobilityLineLength)}px`}
            value={config.geometry.mobilityLineLength}
            min={80}
            max={Math.max(
              1920,
              config.gf.playbackPixelSize?.width ?? 1920,
              config.gf.playbackPixelSize?.height ?? 1080
            )}
            step={10}
            onChange={(mobilityLineLength) => {
              const synced = syncMobilityItemStyles(
                config.geometry.mobilityAxes,
                config.geometry.mobilityArcs,
                { lineLength: mobilityLineLength }
              );
              patch({
                geometry: {
                  ...config.geometry,
                  mobilityLineLength,
                  ...synced,
                },
              });
            }}
          />
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            Up to plate width (horizontal) / height (vertical) — e.g. 1920×1080.
          </p>
          <Slider
            label={`Opacity · ${config.geometry.mobilityOpacity.toFixed(2)}`}
            value={config.geometry.mobilityOpacity}
            min={0.1}
            max={1}
            step={0.05}
            onChange={(mobilityOpacity) => {
              const synced = syncMobilityItemStyles(
                config.geometry.mobilityAxes,
                config.geometry.mobilityArcs,
                { opacity: mobilityOpacity }
              );
              patch({
                geometry: {
                  ...config.geometry,
                  mobilityOpacity,
                  ...synced,
                },
              });
            }}
          />
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Line style
            </span>
            <ExportPanelSelect
              aria-label="Mobility line style"
              value={config.geometry.mobilityLineStyle}
              onSelect={(v) => {
                const mobilityLineStyle = v as DualStackLineStyle;
                const synced = syncMobilityItemStyles(
                  config.geometry.mobilityAxes,
                  config.geometry.mobilityArcs,
                  { lineStyle: mobilityLineStyle }
                );
                patch({
                  geometry: {
                    ...config.geometry,
                    mobilityLineStyle,
                    ...synced,
                  },
                });
              }}
              options={[
                { value: "solid", label: "Solid" },
                { value: "dashed", label: "Dashed" },
                { value: "dotted", label: "Dotted" },
              ]}
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">Caps</span>
            <ExportPanelSelect
              aria-label="Mobility cap style"
              value={config.geometry.mobilityCapStyle}
              onSelect={(v) => {
                const mobilityCapStyle = v as
                  | "none"
                  | "tick"
                  | "dot"
                  | "bracket";
                const synced = syncMobilityItemStyles(
                  config.geometry.mobilityAxes,
                  config.geometry.mobilityArcs,
                  { capStyle: mobilityCapStyle }
                );
                patch({
                  geometry: {
                    ...config.geometry,
                    mobilityCapStyle,
                    ...synced,
                  },
                });
              }}
              options={[
                { value: "none", label: "None" },
                { value: "tick", label: "Tick" },
                { value: "dot", label: "Dot" },
                { value: "bracket", label: "Bracket" },
              ]}
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Depth vs body matte
            </span>
            <ExportPanelSelect
              aria-label="Mobility depth"
              value={config.geometry.mobilityDepth ?? "behind"}
              onSelect={(v) =>
                patch({
                  geometry: {
                    ...config.geometry,
                    mobilityDepth: v as OverlayDepth,
                  },
                })
              }
              options={[
                { value: "front", label: "In front of body matte" },
                { value: "behind", label: "Behind body matte" },
              ]}
            />
          </label>

          <div className="space-y-2 border-t border-[color:var(--border-secondary)] pt-2">
            <p className="text-[10px] font-medium text-[color:var(--muted-foreground)]">
              Axes (add / remove per slide)
            </p>
            {(config.geometry.mobilityAxes ?? []).map((axis) => (
              <div
                key={axis.id}
                className="flex items-center gap-2 rounded-md border border-[color:var(--border-secondary)] px-2 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-[11px]">
                  {axis.orient === "vertical" ? "V" : "H"} ·{" "}
                  {MOBILITY_AXIS_OPTIONS.find((o) => o.value === axis.target)
                    ?.label ?? axis.target}
                </span>
                <button
                  type="button"
                  className="text-[11px] text-red-400"
                  onClick={() =>
                    patch({
                      geometry: {
                        ...config.geometry,
                        mobilityAxes: config.geometry.mobilityAxes.filter(
                          (a) => a.id !== axis.id
                        ),
                      },
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs">
                <span className="text-[color:var(--muted-foreground)]">
                  Point
                </span>
                <ExportPanelSelect
                  aria-label="Add mobility axis point"
                  value={addAxisTarget}
                  onSelect={setAddAxisTarget}
                  options={MOBILITY_AXIS_OPTIONS}
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="text-[color:var(--muted-foreground)]">
                  Orient
                </span>
                <ExportPanelSelect
                  aria-label="Add mobility axis orient"
                  value={addAxisOrient}
                  onSelect={(v) =>
                    setAddAxisOrient(v as "vertical" | "horizontal")
                  }
                  options={[
                    { value: "vertical", label: "Vertical" },
                    { value: "horizontal", label: "Horizontal" },
                  ]}
                />
              </label>
            </div>
            <button
              type="button"
              className="w-full rounded-md border border-[color:var(--border-secondary)] px-2 py-1.5 text-[11px] font-medium"
              onClick={() => {
                const exists = config.geometry.mobilityAxes.some(
                  (a) =>
                    a.target === addAxisTarget && a.orient === addAxisOrient
                );
                if (exists) return;
                const next: DualStackMobilityAxis = {
                  id: newMobilityId("axis"),
                  target: addAxisTarget,
                  orient: addAxisOrient,
                  color: config.geometry.mobilityColor || "#fbbf24",
                  lineWidth: config.geometry.mobilityLineWidth,
                  lineLength: config.geometry.mobilityLineLength,
                  lineStyle: config.geometry.mobilityLineStyle,
                  capStyle: config.geometry.mobilityCapStyle,
                  opacity: config.geometry.mobilityOpacity,
                };
                patch({
                  geometry: {
                    ...config.geometry,
                    mobility: true,
                    enabled: true,
                    mobilityAxes: [...config.geometry.mobilityAxes, next],
                  },
                });
              }}
            >
              Add axis
            </button>
          </div>

          <div className="space-y-2 border-t border-[color:var(--border-secondary)] pt-2">
            <p className="text-[10px] font-medium text-[color:var(--muted-foreground)]">
              Angle arcs (e.g. right hip)
            </p>
            {(config.geometry.mobilityArcs ?? []).map((arc) => (
              <div
                key={arc.id}
                className="flex items-center gap-2 rounded-md border border-[color:var(--border-secondary)] px-2 py-1.5"
              >
                <span className="min-w-0 flex-1 truncate text-[11px]">
                  {MOBILITY_ARC_OPTIONS.find((o) => o.value === arc.joint)
                    ?.label ?? arc.joint}
                </span>
                <button
                  type="button"
                  className="text-[11px] text-red-400"
                  onClick={() =>
                    patch({
                      geometry: {
                        ...config.geometry,
                        mobilityArcs: config.geometry.mobilityArcs.filter(
                          (a) => a.id !== arc.id
                        ),
                      },
                    })
                  }
                >
                  Remove
                </button>
              </div>
            ))}
            <label className="block space-y-1 text-xs">
              <span className="text-[color:var(--muted-foreground)]">
                Joint
              </span>
              <ExportPanelSelect
                aria-label="Add mobility arc joint"
                value={addArcJoint}
                onSelect={setAddArcJoint}
                options={MOBILITY_ARC_OPTIONS}
              />
            </label>
            <button
              type="button"
              className="w-full rounded-md border border-[color:var(--border-secondary)] px-2 py-1.5 text-[11px] font-medium"
              onClick={() => {
                if (
                  config.geometry.mobilityArcs.some(
                    (a) => a.joint === addArcJoint
                  )
                ) {
                  return;
                }
                const next: DualStackMobilityArc = {
                  id: newMobilityId("arc"),
                  joint: addArcJoint,
                  color: config.geometry.mobilityColor || "#fbbf24",
                  lineWidth: config.geometry.mobilityLineWidth,
                  lineStyle: config.geometry.mobilityLineStyle,
                  arcRadius: 48,
                  opacity: config.geometry.mobilityOpacity,
                  // Hip arcs open the other way (exterior sweep).
                  invert: addArcJoint.includes("hip"),
                };
                patch({
                  geometry: {
                    ...config.geometry,
                    mobility: true,
                    enabled: true,
                    mobilityArcs: [...config.geometry.mobilityArcs, next],
                  },
                });
              }}
            >
              Add arc
            </button>
          </div>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Body mattes</h2>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            Composites baked rembg cutouts between behind/front overlay passes.
            Bake mattes first.
          </p>
          <Toggle
            label="Camila matte"
            checked={Boolean(config.matte?.gf)}
            onChange={(gf) =>
              patch({ matte: { gf, trey: Boolean(config.matte?.trey) } })
            }
          />
          <Toggle
            label="Trey matte"
            checked={Boolean(config.matte?.trey)}
            onChange={(trey) =>
              patch({ matte: { gf: Boolean(config.matte?.gf), trey } })
            }
          />
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Title chrome</h2>
          <Toggle
            label="Show title"
            checked={config.titleChrome?.enabled !== false}
            onChange={(enabled) =>
              patch({
                titleChrome: { ...config.titleChrome, enabled },
              })
            }
          />
          <Slider
            label={`X · ${(config.titleChrome.x * 100).toFixed(0)}%`}
            value={config.titleChrome.x}
            min={0}
            max={0.7}
            step={0.005}
            onChange={(x) =>
              patch({ titleChrome: { ...config.titleChrome, x } })
            }
          />
          <Slider
            label={`Y · ${(config.titleChrome.y * 100).toFixed(0)}%`}
            value={config.titleChrome.y}
            min={0}
            max={0.5}
            step={0.005}
            onChange={(y) =>
              patch({ titleChrome: { ...config.titleChrome, y } })
            }
          />
          <Slider
            label={`Width · ${(config.titleChrome.width * 100).toFixed(0)}%`}
            value={config.titleChrome.width}
            min={0.2}
            max={0.95}
            step={0.01}
            onChange={(width) =>
              patch({ titleChrome: { ...config.titleChrome, width } })
            }
          />
          <Slider
            label={`Text · ${config.titleChrome.fontScale.toFixed(2)}×`}
            value={config.titleChrome.fontScale}
            min={0.6}
            max={2}
            step={0.05}
            onChange={(fontScale) =>
              patch({ titleChrome: { ...config.titleChrome, fontScale } })
            }
          />
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Mid HUD</h2>
          <p className="text-[10px] text-[color:var(--muted-foreground)]">
            Same plank analyzer as the app — status + Hips / Legs / Shoulders
            per person.
          </p>
          <Toggle
            label="Form status HUD"
            checked={config.midHud.enabled}
            onChange={(enabled) =>
              patch({ midHud: { ...config.midHud, enabled } })
            }
          />
          <Toggle
            label="Quality meters"
            checked={config.midHud.showMeters !== false}
            onChange={(showMeters) =>
              patch({ midHud: { ...config.midHud, showMeters } })
            }
          />
          <Toggle
            label="Coach cue"
            checked={config.midHud.showCue !== false}
            onChange={(showCue) =>
              patch({ midHud: { ...config.midHud, showCue } })
            }
          />
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Camila facing side
            </span>
            <ExportPanelSelect
              aria-label="Camila facing side"
              value={config.midHud.facingGf ?? "right"}
              onSelect={(v) =>
                patch({
                  midHud: {
                    ...config.midHud,
                    facingGf: v as "left" | "right",
                  },
                })
              }
              options={[
                { value: "right", label: "Right toward camera" },
                { value: "left", label: "Left toward camera" },
              ]}
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Trey facing side
            </span>
            <ExportPanelSelect
              aria-label="Trey facing side"
              value={config.midHud.facingTrey ?? "right"}
              onSelect={(v) =>
                patch({
                  midHud: {
                    ...config.midHud,
                    facingTrey: v as "left" | "right",
                  },
                })
              }
              options={[
                { value: "right", label: "Right toward camera" },
                { value: "left", label: "Left toward camera" },
              ]}
            />
          </label>
          <Slider
            label={`X · ${(config.midHud.x * 100).toFixed(0)}%`}
            value={config.midHud.x}
            min={0}
            max={0.7}
            step={0.005}
            onChange={(x) => patch({ midHud: { ...config.midHud, x } })}
          />
          <Slider
            label={`Y · ${(config.midHud.y * 100).toFixed(0)}%`}
            value={config.midHud.y}
            min={0}
            max={0.9}
            step={0.005}
            onChange={(y) => patch({ midHud: { ...config.midHud, y } })}
          />
          <Slider
            label={`Width · ${(config.midHud.width * 100).toFixed(0)}%`}
            value={config.midHud.width}
            min={0.25}
            max={1}
            step={0.01}
            onChange={(width) => patch({ midHud: { ...config.midHud, width } })}
          />
          <Slider
            label={`Height · ${(config.midHud.height * 100).toFixed(0)}%`}
            value={config.midHud.height}
            min={0.06}
            max={0.4}
            step={0.005}
            onChange={(height) =>
              patch({ midHud: { ...config.midHud, height } })
            }
          />
          <Slider
            label={`Text · ${config.midHud.fontScale.toFixed(2)}×`}
            value={config.midHud.fontScale}
            min={0.6}
            max={2}
            step={0.05}
            onChange={(fontScale) =>
              patch({ midHud: { ...config.midHud, fontScale } })
            }
          />
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Joint angle trace (app)</h2>
          <Toggle
            label="Enabled"
            checked={config.jointAngleTrace?.enabled ?? false}
            onChange={(enabled) =>
              patch({
                jointAngleTrace: { ...config.jointAngleTrace, enabled },
              })
            }
          />
          <label className="flex items-center gap-2 text-xs">
            Color A
            <input
              type="color"
              value={
                config.jointAngleTrace.colorA ||
                config.colors.gf ||
                DEFAULT_GF_COLOR
              }
              onChange={(e) =>
                patch({
                  jointAngleTrace: {
                    ...config.jointAngleTrace,
                    colorA: e.target.value,
                  },
                })
              }
            />
          </label>
          <label className="flex items-center gap-2 text-xs">
            Color B
            <input
              type="color"
              value={config.jointAngleTrace.colorB || "#ffffff"}
              onChange={(e) =>
                patch({
                  jointAngleTrace: {
                    ...config.jointAngleTrace,
                    colorB: e.target.value,
                  },
                })
              }
            />
          </label>
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">Joint A</span>
            <ExportPanelSelect
              aria-label="Trace joint A"
              value={config.jointAngleTrace.jointA}
              onSelect={(jointA) =>
                patch({
                  jointAngleTrace: { ...config.jointAngleTrace, jointA },
                })
              }
              options={TRACE_JOINT_OPTIONS}
            />
          </label>
          <Toggle
            label="Second series"
            checked={config.jointAngleTrace.secondSeries !== false}
            onChange={(secondSeries) =>
              patch({
                jointAngleTrace: { ...config.jointAngleTrace, secondSeries },
              })
            }
          />
          {config.jointAngleTrace.secondSeries !== false ? (
            <label className="block space-y-1 text-xs">
              <span className="text-[color:var(--muted-foreground)]">
                Joint B
              </span>
              <ExportPanelSelect
                aria-label="Trace joint B"
                value={config.jointAngleTrace.jointB}
                onSelect={(jointB) =>
                  patch({
                    jointAngleTrace: { ...config.jointAngleTrace, jointB },
                  })
                }
                options={TRACE_JOINT_OPTIONS}
              />
            </label>
          ) : null}
          <Slider
            label={`Trace height · ${(config.jointAngleTrace.height * 100).toFixed(0)}%`}
            value={config.jointAngleTrace.height}
            min={0.08}
            max={0.5}
            step={0.01}
            onChange={(height) =>
              patch({
                jointAngleTrace: { ...config.jointAngleTrace, height },
              })
            }
          />
          <Slider
            label={`Trace Y · ${(config.jointAngleTrace.verticalOffset * 100).toFixed(0)}%`}
            value={config.jointAngleTrace.verticalOffset}
            min={0}
            max={1}
            step={0.01}
            onChange={(verticalOffset) =>
              patch({
                jointAngleTrace: { ...config.jointAngleTrace, verticalOffset },
              })
            }
          />
          <Slider
            label={`Line weight · ${config.jointAngleTrace.lineThickness}`}
            value={config.jointAngleTrace.lineThickness}
            min={1}
            max={8}
            step={1}
            onChange={(lineThickness) =>
              patch({
                jointAngleTrace: { ...config.jointAngleTrace, lineThickness },
              })
            }
          />
          <label className="block space-y-1 text-xs">
            <span className="text-[color:var(--muted-foreground)]">
              Depth vs body matte
            </span>
            <ExportPanelSelect
              aria-label="Trace depth"
              value={config.jointAngleTrace.depth ?? "front"}
              onSelect={(v) =>
                patch({
                  jointAngleTrace: {
                    ...config.jointAngleTrace,
                    depth: v as OverlayDepth,
                  },
                })
              }
              options={[
                { value: "front", label: "In front of body matte" },
                { value: "behind", label: "Behind body matte" },
              ]}
            />
          </label>
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <h2 className="text-sm font-medium">Glass</h2>
          <Slider
            label={`Blur · ${config.glass.blur.toFixed(0)}px`}
            value={config.glass.blur}
            min={0}
            max={64}
            step={1}
            onChange={(blur) => patch({ glass: { ...config.glass, blur } })}
          />
          <Slider
            label={`Saturate · ${config.glass.saturate.toFixed(2)}`}
            value={config.glass.saturate}
            min={0.5}
            max={2.5}
            step={0.05}
            onChange={(saturate) =>
              patch({ glass: { ...config.glass, saturate } })
            }
          />
          <Slider
            label={`Fill α · ${config.glass.bgAlpha.toFixed(2)}`}
            value={config.glass.bgAlpha}
            min={0.05}
            max={0.85}
            step={0.01}
            onChange={(bgAlpha) =>
              patch({ glass: { ...config.glass, bgAlpha } })
            }
          />
          <Slider
            label={`Border α · ${config.glass.borderAlpha.toFixed(2)}`}
            value={config.glass.borderAlpha}
            min={0}
            max={0.6}
            step={0.01}
            onChange={(borderAlpha) =>
              patch({ glass: { ...config.glass, borderAlpha } })
            }
          />
          <Slider
            label={`Radius · ${config.glass.radius.toFixed(0)}px`}
            value={config.glass.radius}
            min={0}
            max={28}
            step={1}
            onChange={(radius) =>
              patch({ glass: { ...config.glass, radius } })
            }
          />
        </section>

        <section className="space-y-2 rounded-lg border border-[color:var(--border-secondary)] p-3">
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveConfig()}
            className="w-full rounded-md bg-[color:var(--primary)] px-4 py-2 text-sm font-medium text-[color:var(--primary-foreground)] disabled:opacity-60"
          >
            {saving ? "Saving…" : "Save slide config"}
          </button>
        </section>
      </aside>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (n: number) => void;
}) {
  return (
    <label className="block space-y-1 text-xs">
      <span className="text-[color:var(--muted-foreground)]">{label}</span>
      <input
        type="range"
        className="w-full"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </label>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
    </label>
  );
}
