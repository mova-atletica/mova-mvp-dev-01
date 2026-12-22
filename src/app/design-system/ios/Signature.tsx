"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import {
  HEAD_RADIUS,
  PEAK_PHASE,
  REP_DURATION,
  SAMPLES_PER_REP,
  SERIES_REPS,
  SPORT_COLORS,
  bonesFor,
  boundsFor,
  flexionAt,
  flexionSeries,
  inOutCubic,
  interval,
  outCubic,
  poseAt,
  propsFor,
  traceJoints,
  type ExerciseId,
  type Point,
  type Pose,
} from "./ios-motion";

export type SignatureKind = "chronograph" | "angle" | "lightTrace" | "combo" | "plank";
export type MotionMode = "still" | "reveal" | "live";

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** Drives reveal and live clocks, restarting whenever `replayKey` changes. */
export function useMotionClock(mode: MotionMode, replayKey: number, duration = 1.6) {
  const reduced = usePrefersReducedMotion();
  const [time, setTime] = useState(0);
  const active = !reduced && mode !== "still";

  useEffect(() => {
    if (!active) {
      setTime(duration);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      setTime(elapsed);
      if (mode === "live" || elapsed < duration + 0.05) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [active, mode, replayKey, duration]);

  if (reduced || mode === "still") return { entrance: 1, live: null as number | null };
  return {
    entrance: Math.min(1, time / duration),
    live: mode === "live" ? time : null,
  };
}

type Mapper = (p: Point) => Point;

function mapper(exercise: ExerciseId, width: number, height: number): { map: Mapper; scale: number } {
  const b = boundsFor(exercise);
  const bw = Math.max(b.maxX - b.minX, 1e-4);
  const bh = Math.max(b.maxY - b.minY, 1e-4);
  const scale = Math.min(width / bw, height / bh);
  const ox = (width - bw * scale) / 2;
  const oy = (height - bh * scale) / 2;
  return {
    scale,
    map: (p) => ({ x: ox + (p.x - b.minX) * scale, y: oy + (b.maxY - p.y) * scale }),
  };
}

function skeletonPath(exercise: ExerciseId, pose: Pose, map: Mapper, scale: number, head: boolean) {
  const parts: string[] = [];
  for (const [a, b] of bonesFor(exercise)) {
    const pa = map(pose[a]);
    const pb = map(pose[b]);
    parts.push(`M${pa.x.toFixed(2)} ${pa.y.toFixed(2)}L${pb.x.toFixed(2)} ${pb.y.toFixed(2)}`);
  }
  if (head) {
    const nose = map(pose.nose);
    const neckBase =
      exercise === "pullups"
        ? map({
            x: (pose.leftShoulder.x + pose.rightShoulder.x) / 2,
            y: (pose.leftShoulder.y + pose.rightShoulder.y) / 2,
          })
        : map(pose.rightShoulder);
    const radius = HEAD_RADIUS * scale;
    const dx = neckBase.x - nose.x;
    const dy = neckBase.y - nose.y;
    const length = Math.max(Math.hypot(dx, dy), 1e-4);
    if (length > radius) {
      parts.push(
        `M${neckBase.x.toFixed(2)} ${neckBase.y.toFixed(2)}L${(nose.x + (dx / length) * radius).toFixed(2)} ${(nose.y + (dy / length) * radius).toFixed(2)}`,
      );
    }
    parts.push(
      `M${(nose.x - radius).toFixed(2)} ${nose.y.toFixed(2)}a${radius.toFixed(2)} ${radius.toFixed(2)} 0 1 0 ${(radius * 2).toFixed(2)} 0a${radius.toFixed(2)} ${radius.toFixed(2)} 0 1 0 ${(-radius * 2).toFixed(2)} 0`,
    );
  }
  return parts.join("");
}

const INK = "#f1ece1";

function Chronograph({
  exercise,
  width,
  height,
  entrance,
  live,
  accent,
  glow,
  weight = 1,
  id,
}: {
  exercise: ExerciseId;
  width: number;
  height: number;
  entrance: number;
  live: number | null;
  accent: string;
  glow: string;
  weight?: number;
  id: string;
}) {
  const { map, scale } = mapper(exercise, width, height);
  const count = 9;
  const frames = [];
  for (let i = 0; i < count; i++) {
    const f = i / (count - 1);
    const appear = interval(entrance, 0.05 + f * 0.6, 0.25 + f * 0.6, outCubic);
    if (appear <= 0) continue;
    const pose = poseAt(exercise, PEAK_PHASE * f);
    const isLast = i === count - 1;
    const alpha = isLast ? 1 : 0.08 + 0.42 * Math.pow(f, 1.5);
    const color = isLast && live === null ? accent : INK;
    frames.push(
      <g key={i}>
        {isLast && live === null ? (
          <path
            d={skeletonPath(exercise, pose, map, scale, true)}
            stroke={glow}
            strokeOpacity={0.55 * appear}
            strokeWidth={3 * weight}
            fill="none"
            strokeLinecap="round"
            filter={`url(#${id}-glow)`}
          />
        ) : null}
        <path
          d={skeletonPath(exercise, pose, map, scale, isLast)}
          stroke={color}
          strokeOpacity={alpha * appear}
          strokeWidth={(isLast ? 1.6 : 1) * weight}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {isLast
          ? bonesFor(exercise)
              .flatMap(([a, b]) => [a, b])
              .filter((joint, index, all) => all.indexOf(joint) === index && joint !== "nose")
              .map((joint) => {
                const p = map(pose[joint]);
                const r = Math.max(1.4, 1.6 * weight);
                return <circle key={joint} cx={p.x} cy={p.y} r={r} fill={color} fillOpacity={appear} />;
              })
          : null}
      </g>,
    );
  }

  let livePose = null;
  if (live !== null) {
    const a = interval(entrance, 0.85, 1);
    const pose = poseAt(exercise, live / REP_DURATION);
    const d = skeletonPath(exercise, pose, map, scale, true);
    livePose = (
      <g>
        <path d={d} stroke={glow} strokeOpacity={0.8 * a} strokeWidth={3 * weight} fill="none" strokeLinecap="round" filter={`url(#${id}-glow)`} />
        <path d={d} stroke={accent} strokeOpacity={a} strokeWidth={1.6 * weight} fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    );
  }

  return (
    <g>
      {propsFor(exercise).map((prop, i) => {
        const a = map({ x: prop.from, y: prop.y });
        const b = map({ x: prop.to, y: prop.y });
        return (
          <line
            key={i}
            x1={a.x}
            y1={a.y}
            x2={b.x}
            y2={b.y}
            stroke={INK}
            strokeOpacity={0.32 * interval(entrance, 0, 0.3)}
            strokeWidth={1.2}
            strokeLinecap="round"
          />
        );
      })}
      {frames}
      {livePose}
    </g>
  );
}

function AngleLine({
  exercise,
  width,
  height,
  entrance,
  live,
  accent,
  glow,
  labels,
  id,
}: {
  exercise: ExerciseId;
  width: number;
  height: number;
  entrance: number;
  live: number | null;
  accent: string;
  glow: string;
  labels: boolean;
  id: string;
}) {
  const series = flexionSeries(exercise);
  const maxV = Math.max(...series);
  const minV = Math.min(...series);
  const top = labels ? 16 : 3;
  const bottom = labels ? 14 : 3;
  const rect = { x: 2, y: top, width: width - 4, height: Math.max(1, height - top - bottom) };
  const span = Math.max(maxV - minV, 1);
  const lo = minV - span * 0.06;
  const hi = maxV + span * 0.12;
  const n = series.length;
  const point = (i: number): Point => {
    const lower = Math.max(0, Math.min(n - 1, Math.floor(i)));
    const upper = Math.min(lower + 1, n - 1);
    const v = series[lower] + (series[upper] - series[lower]) * (i - lower);
    return {
      x: rect.x + rect.width * (i / (n - 1)),
      y: rect.y + rect.height - rect.height * ((v - lo) / (hi - lo)),
    };
  };
  const d = series
    .map((_, i) => {
      const p = point(i);
      return `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    })
    .join("");
  const draw = interval(entrance, 0.1, 0.85, inOutCubic);
  const end = point(n - 1);
  const start = point(0);
  const area = `${d}L${end.x.toFixed(2)} ${(rect.y + rect.height).toFixed(2)}L${start.x.toFixed(2)} ${(rect.y + rect.height).toFixed(2)}Z`;
  const peakIndex = PEAK_PHASE * SAMPLES_PER_REP;
  const first = point(peakIndex);
  const markAlpha = interval(entrance, 0.7, 1, outCubic);
  const peakAngle = Math.round(180 - flexionAt(exercise, PEAK_PHASE));

  let playhead = null;
  if (live !== null) {
    const a = interval(entrance, 0.85, 1);
    const u = (live / (REP_DURATION * SERIES_REPS)) % 1;
    const p = point(u * (n - 1));
    playhead = (
      <g opacity={a}>
        <line x1={p.x} x2={p.x} y1={rect.y} y2={rect.y + rect.height} stroke={INK} strokeOpacity={0.18} strokeWidth={0.5} />
        <circle cx={p.x} cy={p.y} r={4.5} fill={glow} fillOpacity={0.6} filter={`url(#${id}-glow)`} />
        <circle cx={p.x} cy={p.y} r={2.2} fill={accent} />
      </g>
    );
  }

  return (
    <g>
      {labels
        ? [0, 1, 2].map((g) => {
            const y = rect.y + (rect.height * g) / 2;
            return (
              <line
                key={g}
                x1={rect.x}
                x2={rect.x + rect.width}
                y1={y}
                y2={y}
                stroke={INK}
                strokeOpacity={0.12 * interval(entrance, 0, 0.3)}
                strokeWidth={0.5}
                strokeDasharray="2 3"
              />
            );
          })
        : null}
      <g clipPath={`url(#${id}-clip-${Math.round(draw * 1000)})`}>
        <clipPath id={`${id}-clip-${Math.round(draw * 1000)}`}>
          <rect x={0} y={0} width={rect.x + rect.width * draw} height={height} />
        </clipPath>
        <path d={area} fill={`url(#${id}-area)`} opacity={interval(entrance, 0.35, 1)} />
      </g>
      <path
        d={d}
        pathLength={1}
        strokeDasharray={`${draw} 1`}
        stroke={glow}
        strokeOpacity={0.7}
        strokeWidth={3}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        filter={`url(#${id}-glow)`}
      />
      <path
        d={d}
        pathLength={1}
        strokeDasharray={`${draw} 1`}
        stroke={accent}
        strokeWidth={1.5}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {labels ? (
        <g opacity={markAlpha}>
          {[0, 1, 2].map((r) => {
            const p = point(r * SAMPLES_PER_REP + PEAK_PHASE * SAMPLES_PER_REP);
            return (
              <text key={r} x={p.x} y={height - 3} textAnchor="middle" fontSize={8} fill={INK} fillOpacity={0.45} className="ios-mono">
                {r + 1}
              </text>
            );
          })}
          <circle cx={first.x} cy={first.y} r={2} fill={INK} />
          <text x={first.x} y={first.y - 6} textAnchor="middle" fontSize={9} fontWeight={600} fill={INK} fillOpacity={0.9} className="ios-mono">
            {peakAngle}°
          </text>
        </g>
      ) : null}
      {playhead}
    </g>
  );
}

function LightTrace({
  exercise,
  width,
  height,
  entrance,
  live,
  accent,
  glow,
  id,
}: {
  exercise: ExerciseId;
  width: number;
  height: number;
  entrance: number;
  live: number | null;
  accent: string;
  glow: string;
  id: string;
}) {
  const { map, scale } = mapper(exercise, width, height);
  const base = interval(entrance, 0, 0.4);
  const ghost = live !== null ? poseAt(exercise, live / REP_DURATION) : poseAt(exercise, PEAK_PHASE);
  const draw = interval(entrance, 0.12, 0.9, inOutCubic);
  return (
    <g>
      {propsFor(exercise).map((prop, i) => {
        const a = map({ x: prop.from, y: prop.y });
        const b = map({ x: prop.to, y: prop.y });
        return <line key={i} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={INK} strokeOpacity={0.22 * base} strokeWidth={1.2} />;
      })}
      <path
        d={skeletonPath(exercise, ghost, map, scale, true)}
        stroke={INK}
        strokeOpacity={(live === null ? 0.16 : 0.24) * base}
        strokeWidth={1}
        fill="none"
      />
      {traceJoints(exercise).map(({ joint, primary }) => {
        const points = Array.from({ length: 49 }, (_, i) => map(poseAt(exercise, (PEAK_PHASE * i) / 48)[joint]));
        const d = points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join("");
        return (
          <g key={joint}>
            {primary ? (
              <path
                d={d}
                pathLength={1}
                strokeDasharray={`${draw} 1`}
                stroke={glow}
                strokeOpacity={0.85}
                strokeWidth={3.5}
                fill="none"
                strokeLinecap="round"
                filter={`url(#${id}-glow)`}
              />
            ) : null}
            <path
              d={d}
              pathLength={1}
              strokeDasharray={`${draw} 1`}
              stroke={primary ? accent : INK}
              strokeOpacity={primary ? 1 : 0.55}
              strokeWidth={primary ? 1.6 : 1}
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      })}
    </g>
  );
}

function Plank({ width, height, entrance, live, accent, glow, id }: {
  width: number;
  height: number;
  entrance: number;
  live: number | null;
  accent: string;
  glow: string;
  id: string;
}) {
  const reveal = interval(entrance, 0.05, 0.8, outCubic);
  const breathe = live !== null ? 0.012 * Math.sin(live * 2.1) : 0;
  const p = (x: number, y: number) => `${(x * width).toFixed(2)} ${((y + breathe) * height).toFixed(2)}`;
  // Body is one straight line from the shoulders through the hips to the ankles.
  const d = [
    `M${p(0.2, 0.43)}L${p(0.84, 0.7)}`,
    `M${p(0.84, 0.7)}L${p(0.86, 0.78)}`,
    `M${p(0.22, 0.44)}L${p(0.22, 0.78)}L${p(0.34, 0.78)}`,
    `M${p(0.06, 0.8)}L${p(0.94, 0.8)}`,
  ].join("");
  const head = { x: 0.105 * width, y: (0.39 + breathe) * height };
  const r = Math.min(width, height) * 0.065;
  const full = `${d}M${(head.x - r).toFixed(2)} ${head.y.toFixed(2)}a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(r * 2).toFixed(2)} 0a${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${(-r * 2).toFixed(2)} 0`;
  return (
    <g>
      <path d={full} pathLength={1} strokeDasharray={`${reveal} 1`} stroke={glow} strokeOpacity={0.6} strokeWidth={3} fill="none" strokeLinecap="round" filter={`url(#${id}-glow)`} />
      <path d={full} pathLength={1} strokeDasharray={`${reveal} 1`} stroke={accent} strokeWidth={1.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
}

export function Signature({
  exercise,
  kind,
  mode = "live",
  replayKey = 0,
  labels = false,
  weight = 1,
  sport,
  className,
  style,
}: {
  exercise: ExerciseId;
  kind: SignatureKind;
  mode?: MotionMode;
  replayKey?: number;
  labels?: boolean;
  weight?: number;
  sport?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const rawId = useId().replace(/:/g, "");
  const id = `sig-${rawId}`;
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 200, height: 200 });
  const { entrance, live } = useMotionClock(mode, replayKey);
  const colors = SPORT_COLORS[sport ?? exercise] ?? SPORT_COLORS.studio;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width > 0 && height > 0) setSize({ width, height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { width, height } = size;
  const common = { exercise, entrance, live, accent: colors.line, glow: colors.glow, id };

  let content;
  if (kind === "plank") {
    content = <Plank width={width} height={height} entrance={entrance} live={live} accent={colors.line} glow={colors.glow} id={id} />;
  } else if (kind === "chronograph") {
    content = <Chronograph {...common} width={width} height={height} weight={weight} />;
  } else if (kind === "angle") {
    content = <AngleLine {...common} width={width} height={height} labels={labels} />;
  } else if (kind === "lightTrace") {
    content = <LightTrace {...common} width={width} height={height} />;
  } else {
    const split = height * 0.64;
    content = (
      <>
        <Chronograph {...common} width={width} height={split} weight={weight} />
        <g transform={`translate(0 ${split})`}>
          <AngleLine {...common} width={width} height={height - split} labels={false} />
        </g>
      </>
    );
  }

  return (
    <svg
      ref={ref}
      className={className}
      style={{ width: "100%", height: "100%", display: "block", overflow: "visible", ...style }}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
    >
      <defs>
        <filter id={`${id}-glow`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation={2.6 * weight} />
        </filter>
        <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={colors.line} stopOpacity={0.32} />
          <stop offset="100%" stopColor={colors.line} stopOpacity={0} />
        </linearGradient>
      </defs>
      {content}
    </svg>
  );
}

/** Gradient and dotted grid behind iOS signature cards. */
export function SignatureField({ sport, intensity = 1 }: { sport: string; intensity?: number }) {
  const colors = SPORT_COLORS[sport] ?? SPORT_COLORS.studio;
  return (
    <div
      className="ios-field"
      aria-hidden
      style={
        {
          "--glow": colors.glow,
          "--counter": colors.counter,
          opacity: intensity,
        } as CSSProperties
      }
    />
  );
}
