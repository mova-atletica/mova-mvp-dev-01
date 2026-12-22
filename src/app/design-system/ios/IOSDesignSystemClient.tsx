"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import ArchiveNavShell from "@/components/archive/ArchiveNavShell";
import ThemeToggle from "@/components/ThemeToggle";
import { MOVA_APP_STORE_ICON_SRC, MOVA_APP_STORE_URL } from "@/lib/appStore";
import { Signature, SignatureField, useMotionClock, usePrefersReducedMotion, type MotionMode, type SignatureKind } from "./Signature";
import {
  EXERCISES,
  SPORT_COLORS,
  inOutCubic,
  interval,
  outCubic,
  type ExerciseId,
} from "./ios-motion";
import "./ios-design-system.css";

export type IOSSectionId = "overview" | "foundations" | "components" | "patterns" | "dataviz";

const SECTIONS: { id: IOSSectionId; label: string }[] = [
  { id: "overview", label: "Overview" },
  { id: "foundations", label: "Foundations" },
  { id: "components", label: "Components" },
  { id: "patterns", label: "Patterns" },
  { id: "dataviz", label: "Data viz" },
];

function sectionFromHash(hash: string): IOSSectionId | undefined {
  const id = hash.replace(/^#/, "");
  if (id === "overview" || id === "try") return "overview";
  if (id === "foundations" || id === "components") return id;
  if (id === "motion" || id === "haptics" || id === "patterns") return "patterns";
  if (id === "data" || id === "dataviz") return "dataviz";
  return undefined;
}

function Section({
  id,
  index,
  title,
  children,
  body,
}: {
  id: string;
  index: string;
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <section id={id} className="ios-section">
      <div className="ios-section-head">
        <div className="ios-index">{index}</div>
        <div>
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
      </div>
      {children}
    </section>
  );
}

function Replay({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="ios-replay" onClick={onClick} aria-label="Replay animation">
      ↻
    </button>
  );
}

function RoadTicks({
  sport,
  completed,
  total,
  replayKey,
  mode,
  compact = false,
}: {
  sport: string;
  completed: number;
  total: number;
  replayKey: number;
  mode: MotionMode;
  compact?: boolean;
}) {
  const { entrance, live } = useMotionClock(mode, replayKey, 1.4);
  const color = SPORT_COLORS[sport] ?? SPORT_COLORS.studio;
  const pulse = live === null ? 0.5 + 0.5 * Math.sin(0) : 0.5 + 0.5 * Math.sin(live * 3);
  return (
    <div className="ios-road" aria-hidden>
      {Array.from({ length: total }, (_, i) => {
        const done = i < completed;
        const next = i === completed;
        const appear = interval(entrance, (i / total) * 0.55, (i / total) * 0.55 + 0.35, outCubic);
        const height = compact ? (next ? 16 : 10 + ((i * 37) % 3) * 2) : 18 + ((i * 37) % 5) * 7 + (next ? 14 : 0);
        const glow = done || next;
        return (
          <i
            key={i}
            style={{
              height,
              transform: `scaleY(${Math.max(0.08, appear)})`,
              background: glow ? color.line : "rgba(241,236,225,0.14)",
              opacity: done ? 0.55 + 0.45 * (i / Math.max(completed, 1)) : next ? 0.45 + pulse * 0.55 : 0.8,
              boxShadow: next ? `0 0 12px ${color.glow}` : done ? `0 0 6px color-mix(in srgb, ${color.glow} 50%, transparent)` : "none",
            }}
          />
        );
      })}
    </div>
  );
}

function WeekDots({ replayKey }: { replayKey: number }) {
  const { entrance } = useMotionClock("reveal", replayKey, 1.3);
  const pattern = [1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1];
  return (
    <div className="ios-week" aria-hidden>
      {pattern.map((on, i) => {
        const a = interval(entrance, i * 0.04, i * 0.04 + 0.3, outCubic);
        return (
          <i
            key={i}
            style={{
              opacity: a,
              background: on ? "#cfc8b8" : "rgba(241,236,225,0.08)",
              boxShadow: on ? "0 0 8px rgba(207,200,184,0.45)" : "none",
              filter: on ? `brightness(${0.75 + (i / pattern.length) * 0.35})` : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

function SessionDots({ replayKey }: { replayKey: number }) {
  const { entrance } = useMotionClock("reveal", replayKey, 1.3);
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(12, 1fr)", gap: 6 }} aria-hidden>
      {Array.from({ length: 24 }, (_, i) => {
        const a = interval(entrance, i * 0.025, i * 0.025 + 0.3, outCubic);
        const on = i % 7 !== 3 && i < 21;
        return (
          <i
            key={i}
            style={{
              display: "block",
              aspectRatio: "1",
              borderRadius: "50%",
              opacity: a,
              background: on ? "#9aa3ad" : "rgba(241,236,225,0.08)",
              filter: `brightness(${0.7 + ((i * 13) % 7) / 12})`,
              boxShadow: on ? "0 0 5px rgba(154,163,173,0.35)" : "none",
            }}
          />
        );
      })}
    </div>
  );
}

function ProgramCard({
  exercise,
  title,
  subtitle,
  mode,
}: {
  exercise: ExerciseId;
  title: string;
  subtitle: string;
  mode: MotionMode;
}) {
  const [replay, setReplay] = useState(0);
  return (
    <article
      className="ios-sig-card ios-program"
      onClick={() => setReplay((r) => r + 1)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") setReplay((r) => r + 1);
      }}
      aria-label={`${title}. Replay motion.`}
    >
      <SignatureField sport={exercise} />
      <div className="ios-sig-art">
        <Signature exercise={exercise} kind="chronograph" mode={mode} replayKey={replay} weight={1.15} />
      </div>
      <div className="ios-sig-content">
        <h4>{title}</h4>
        <p>{subtitle}</p>
      </div>
    </article>
  );
}

function ProgressCard({
  exercise,
  title,
  day,
  completed,
  total,
  mode,
}: {
  exercise: ExerciseId;
  title: string;
  day: string;
  completed: number;
  total: number;
  mode: MotionMode;
}) {
  const [replay, setReplay] = useState(0);
  const color = SPORT_COLORS[exercise];
  return (
    <article
      className="ios-sig-card ios-progress"
      onClick={() => setReplay((r) => r + 1)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") setReplay((r) => r + 1);
      }}
      aria-label={`${title}. Replay progress.`}
    >
      <SignatureField sport={exercise} intensity={0.8} />
      <div className="ios-sig-content">
        <div className="ios-progress-number" style={{ color: color.line }}>
          {day.replace("Day ", "")}
          <span>DAY</span>
        </div>
        <div className="ios-progress-ticks">
          <RoadTicks sport={exercise} completed={completed} total={total} replayKey={replay} mode={mode} compact />
        </div>
        <div className="ios-sub">
          {completed} OF {total} DAYS
        </div>
        <h4>{title}</h4>
      </div>
    </article>
  );
}

const ACTIVITIES: {
  exercise: ExerciseId;
  sport: string;
  title: string;
  meta: string;
  metric: string;
  unit: string;
  angles: { label: string; value: string }[];
  kind: SignatureKind;
}[] = [
  {
    exercise: "pullups",
    sport: "pullups",
    title: "Pull-ups",
    meta: "Today · 3 sets",
    metric: "24",
    unit: "reps",
    angles: [
      { label: "L elbow", value: "52–164°" },
      { label: "R elbow", value: "55–166°" },
    ],
    kind: "combo",
  },
  {
    exercise: "pushups",
    sport: "pushups",
    title: "Push-ups",
    meta: "Yesterday · 4 sets",
    metric: "48",
    unit: "reps",
    angles: [
      { label: "L elbow", value: "74–171°" },
      { label: "R elbow", value: "77–169°" },
    ],
    kind: "combo",
  },
  {
    exercise: "squat",
    sport: "squat",
    title: "Squat",
    meta: "Mon · 3 sets",
    metric: "36",
    unit: "reps",
    angles: [
      { label: "Knee", value: "68–172°" },
      { label: "Hip", value: "61–170°" },
    ],
    kind: "combo",
  },
  {
    exercise: "squat",
    sport: "plank",
    title: "Plank",
    meta: "Sun · hold",
    metric: "1:45",
    unit: "hold",
    angles: [
      { label: "Hip", value: "168–178°" },
      { label: "Trunk", value: "4°" },
    ],
    kind: "plank",
  },
];

function ActivityRow({
  item,
  onLongPress,
}: {
  item: (typeof ACTIVITIES)[number];
  onLongPress: (el: HTMLElement, x: number, y: number) => void;
}) {
  const [replay, setReplay] = useState(0);
  const timer = useRef<number | null>(null);
  const color = SPORT_COLORS[item.sport];
  const clear = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  return (
    <div
      className="ios-activity"
      onPointerDown={(e: PointerEvent<HTMLDivElement>) => {
        const el = e.currentTarget;
        const rect = el.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        clear();
        timer.current = window.setTimeout(() => {
          onLongPress(el, x, y);
          setReplay((r) => r + 1);
        }, 450);
      }}
      onPointerUp={clear}
      onPointerLeave={clear}
      onPointerCancel={clear}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="ios-thumb">
        <SignatureField sport={item.sport} intensity={0.85} />
        <div className="ios-sig-art">
          <Signature exercise={item.exercise} sport={item.sport} kind={item.kind} mode="reveal" replayKey={replay} weight={0.85} />
        </div>
      </div>
      <div className="ios-activity-body">
        <h4>{item.title}</h4>
        <div className="ios-activity-meta">{item.meta}</div>
        <div className="ios-angles">
          {item.angles.map((angle) => (
            <span className="ios-angle" key={angle.label}>
              {angle.label} <b style={{ color: color.line }}>{angle.value}</b>
            </span>
          ))}
        </div>
      </div>
      <div className="ios-metric">
        <strong style={{ color: color.line, textShadow: `0 0 14px color-mix(in srgb, ${color.glow} 45%, transparent)` }}>
          {item.metric}
        </strong>
        <span>{item.unit}</span>
      </div>
    </div>
  );
}

function monotonePath(points: { x: number; y: number }[]) {
  const n = points.length;
  if (n < 2) return "";
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(points[i + 1].x - points[i].x);
    slope.push((points[i + 1].y - points[i].y) / dx[i]);
  }
  const m: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i++) {
    if (slope[i - 1] * slope[i] <= 0) m.push(0);
    else m.push((slope[i - 1] + slope[i]) / 2);
  }
  m.push(slope[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (slope[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / slope[i];
      const b = m[i + 1] / slope[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        m[i] = t * a * slope[i];
        m[i + 1] = t * b * slope[i];
      }
    }
  }
  let d = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += `C${(points[i].x + h).toFixed(2)} ${(points[i].y + m[i] * h).toFixed(2)} ${(points[i + 1].x - h).toFixed(2)} ${(points[i + 1].y - m[i + 1] * h).toFixed(2)} ${points[i + 1].x.toFixed(2)} ${points[i + 1].y.toFixed(2)}`;
  }
  return d;
}

function LineChart({
  values,
  labels,
  sport,
  unit,
  replayKey,
  height = 190,
}: {
  values: number[];
  labels: string[];
  sport: string;
  unit: string;
  replayKey: number;
  height?: number;
}) {
  const rawId = useId().replace(/:/g, "");
  const id = `chart-${rawId}`;
  const width = 560;
  const pad = { l: 30, r: 14, t: 26, b: 26 };
  const color = SPORT_COLORS[sport] ?? SPORT_COLORS.studio;
  const { entrance } = useMotionClock("reveal", replayKey, 1.5);
  const [selected, setSelected] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const min = Math.min(...values);
  const max = Math.max(...values);
  const lo = Math.floor(min - (max - min) * 0.2);
  const hi = Math.ceil(max + (max - min) * 0.2);
  const points = values.map((v, i) => ({
    x: pad.l + ((width - pad.l - pad.r) * i) / Math.max(values.length - 1, 1),
    y: pad.t + (height - pad.t - pad.b) * (1 - (v - lo) / Math.max(hi - lo, 1)),
  }));
  const d = monotonePath(points);
  const area = `${d}L${points[points.length - 1].x} ${height - pad.b}L${points[0].x} ${height - pad.b}Z`;
  const draw = interval(entrance, 0.05, 0.9, inOutCubic);

  const pick = (e: PointerEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * width;
    let best = 0;
    points.forEach((p, i) => {
      if (Math.abs(p.x - x) < Math.abs(points[best].x - x)) best = i;
    });
    setSelected(best);
  };

  const active = selected ?? null;

  return (
    <svg
      ref={svgRef}
      className="ios-chart"
      viewBox={`0 0 ${width} ${height}`}
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={() => setSelected(null)}
      style={{ touchAction: "pan-y", cursor: "crosshair" }}
      role="img"
      aria-label={`Chart, values from ${values[0]} to ${values[values.length - 1]} ${unit}`}
    >
      <defs>
        <linearGradient id={`${id}-area`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color.line} stopOpacity={0.3} />
          <stop offset="100%" stopColor={color.line} stopOpacity={0} />
        </linearGradient>
        <filter id={`${id}-glow`} x="-10%" y="-30%" width="120%" height="160%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <clipPath id={`${id}-clip`}>
          <rect x={0} y={0} width={width * draw} height={height} />
        </clipPath>
      </defs>
      {[0, 1, 2, 3].map((i) => {
        const y = pad.t + ((height - pad.t - pad.b) * i) / 3;
        const v = Math.round(hi - ((hi - lo) * i) / 3);
        return (
          <g key={i}>
            <line x1={pad.l} x2={width - pad.r} y1={y} y2={y} stroke="#f1ece1" strokeOpacity={0.08} />
            <text x={pad.l - 8} y={y + 3} textAnchor="end">
              {v}
            </text>
          </g>
        );
      })}
      <g clipPath={`url(#${id}-clip)`}>
        <path d={area} fill={`url(#${id}-area)`} />
        <path d={d} stroke={color.glow} strokeOpacity={0.75} strokeWidth={4} fill="none" filter={`url(#${id}-glow)`} strokeLinecap="round" />
        <path d={d} stroke={color.line} strokeWidth={1.8} fill="none" strokeLinecap="round" />
        {points.map((p, i) => (
          <circle key={i} cx={p.x} cy={p.y} r={2.4} fill="#0b0d10" stroke={color.line} strokeWidth={1.4} />
        ))}
      </g>
      {points.map((p, i) =>
        i % Math.max(1, Math.ceil(points.length / 6)) === 0 || i === points.length - 1 ? (
          <text key={i} x={p.x} y={height - 8} textAnchor="middle">
            {labels[i]}
          </text>
        ) : null,
      )}
      {active !== null ? (
        <g>
          <line x1={points[active].x} x2={points[active].x} y1={pad.t - 6} y2={height - pad.b} stroke={color.line} strokeOpacity={0.35} />
          <circle cx={points[active].x} cy={points[active].y} r={8} fill={color.glow} fillOpacity={0.45} filter={`url(#${id}-glow)`} />
          <circle cx={points[active].x} cy={points[active].y} r={4} fill={color.line} />
          <text
            x={Math.min(Math.max(points[active].x, 50), width - 50)}
            y={14}
            textAnchor="middle"
            style={{ fill: color.line, fontSize: 12, fontWeight: 600 }}
          >
            {labels[active]} · {values[active]} {unit}
          </text>
        </g>
      ) : null}
    </svg>
  );
}

const FOCUS = [
  { sport: "pullups", label: "Pull-ups", value: 86 },
  { sport: "pushups", label: "Push-ups", value: 64 },
  { sport: "squat", label: "Squat", value: 52 },
  { sport: "plank", label: "Plank", value: 31 },
  { sport: "handstand", label: "Handstand", value: 18 },
];

function MovementFocus() {
  const [selected, setSelected] = useState<string | null>("pullups");
  const max = Math.max(...FOCUS.map((f) => f.value));
  return (
    <div className="ios-bars">
      {FOCUS.map((item, i) => {
        const color = SPORT_COLORS[item.sport];
        const pressed = selected === item.sport;
        return (
          <button
            key={item.sport}
            type="button"
            className="ios-bar-row"
            aria-pressed={pressed}
            onClick={() => setSelected(pressed ? null : item.sport)}
          >
            <span className="ios-bar-label" style={pressed ? { color: color.line } : undefined}>
              {item.label}
            </span>
            <span className="ios-bar">
              <span
                style={{
                  width: `${(item.value / max) * 100}%`,
                  background: `linear-gradient(90deg, ${color.counter}, ${color.line})`,
                  boxShadow: `0 0 ${pressed ? 14 : 8}px color-mix(in srgb, ${color.glow} ${pressed ? 75 : 45}%, transparent)`,
                  animationDelay: `${i * 0.08}s`,
                }}
              />
            </span>
            <span className="ios-bar-value" style={pressed ? { color: color.line } : undefined}>
              {item.value}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function RangeBars({ sport }: { sport: string }) {
  const color = SPORT_COLORS[sport];
  const rows =
    sport === "squat"
      ? [
          ["Knee", 82],
          ["Hip", 74],
          ["Ankle", 38],
          ["Trunk", 22],
        ]
      : [
          ["Elbow", 88],
          ["Shoulder", 61],
          ["Wrist", 24],
          ["Hip", 16],
        ];
  return (
    <div className="ios-bars">
      {rows.map(([label, value], i) => (
        <div key={String(label)} className="ios-bar-row" style={{ cursor: "default" }}>
          <span className="ios-bar-label">{label}</span>
          <span className="ios-bar">
            <span
              style={{
                width: `${value}%`,
                background: `linear-gradient(90deg, ${color.counter}, ${color.line})`,
                boxShadow: `0 0 9px color-mix(in srgb, ${color.glow} 50%, transparent)`,
                animationDelay: `${i * 0.08}s`,
              }}
            />
          </span>
          <span className="ios-bar-value">{value}°</span>
        </div>
      ))}
    </div>
  );
}

const HAPTICS = [
  {
    name: "Light impact",
    api: "UIImpactFeedbackGenerator · .light",
    where: "Switching between Home and Account in the dock",
    pulses: [[0, 4]],
  },
  {
    name: "Medium impact",
    api: "UIImpactFeedbackGenerator · .medium",
    where: "Long-pressing an activity to open its actions",
    pulses: [[0, 7]],
  },
  {
    name: "Success",
    api: "Considered · notification feedback",
    where: "Finishing a set or completing a road day",
    pulses: [
      [0, 5],
      [10, 8],
    ],
  },
  {
    name: "Selection",
    api: "Considered · selection feedback",
    where: "Scrubbing along a chart from point to point",
    pulses: [
      [0, 3],
      [12, 3],
      [24, 3],
      [36, 3],
      [48, 3],
    ],
  },
];

function HapticWave({ pulses, playKey, color }: { pulses: number[][]; playKey: number; color: string }) {
  const { entrance } = useMotionClock(playKey > 0 ? "reveal" : "still", playKey, 1.1);
  const width = 320;
  const height = 72;
  const mid = height / 2;
  let d = `M0 ${mid}`;
  for (let x = 0; x <= width; x += 2) {
    const t = (x / width) * 60;
    let amp = 0;
    if (playKey > 0) {
      for (const [start, strength] of pulses) {
        const dt = t - start;
        if (dt >= 0) amp += strength * 2.4 * Math.exp(-dt / 2.2) * Math.sin(dt * 2.6);
      }
    }
    d += `L${x} ${(mid - amp).toFixed(2)}`;
  }
  const reveal = playKey > 0 ? entrance : 1;
  return (
    <svg className="ios-haptic-wave" viewBox={`0 0 ${width} ${height}`} aria-hidden>
      <line x1={0} x2={width} y1={mid} y2={mid} stroke="#f1ece1" strokeOpacity={0.1} />
      <path
        d={d}
        pathLength={1}
        strokeDasharray={`${reveal} 1`}
        stroke={color}
        strokeWidth={1.6}
        fill="none"
        style={{ filter: `drop-shadow(0 0 5px ${color})` }}
      />
    </svg>
  );
}

function DockDemo({ onHaptic }: { onHaptic: (kind: string) => void }) {
  const [tab, setTab] = useState<"home" | "account">("home");
  const [pressed, setPressed] = useState(false);
  const [ripples, setRipples] = useState<number[]>([]);

  const choose = (next: "home" | "account") => {
    if (next === tab) return;
    setTab(next);
    onHaptic("Light impact");
    const id = Date.now();
    setRipples((r) => [...r, id]);
    window.setTimeout(() => setRipples((r) => r.filter((x) => x !== id)), 900);
  };

  return (
    <div className="ios-phone">
      <div className="ios-phone-island" />
      <div className="ios-phone-status">
        <span>9:41</span>
        <span>●●●</span>
      </div>
      <div className="ios-phone-content">
        <h3>{tab === "home" ? "Home" : "Account"}</h3>
        {tab === "home" ? (
          <div style={{ display: "grid", gap: 12 }}>
            <ProgressCard exercise="pullups" title="Pull-up road" day="Day 12" completed={12} total={24} mode="reveal" />
            <ProgramCard exercise="pushups" title="Push-up road" subtitle="Build pressing strength" mode="reveal" />
          </div>
        ) : (
          <div style={{ display: "grid", gap: 12 }}>
            <div className="ios-grid ios-grid-2">
              <div className="ios-sig-card" style={{ height: 120 }}>
                <SignatureField sport="studio" intensity={0} />
                <div
                  className="ios-field"
                  style={{ "--glow": "#cfc8b8", "--counter": "#6f6a60", opacity: 0.6 } as CSSProperties}
                />
                <div className="ios-sig-content" style={{ padding: 14 }}>
                  <div style={{ fontSize: 30 }}>6</div>
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>Day streak</div>
                </div>
              </div>
              <div className="ios-sig-card" style={{ height: 120 }}>
                <div
                  className="ios-field"
                  style={{ "--glow": "#9aa3ad", "--counter": "#4a5159", opacity: 0.6 } as CSSProperties}
                />
                <div className="ios-sig-content" style={{ padding: 14 }}>
                  <div style={{ fontSize: 30 }}>42</div>
                  <div style={{ fontSize: 11, color: "var(--muted)" }}>Total sessions</div>
                </div>
              </div>
            </div>
            {ACTIVITIES.slice(0, 2).map((item) => (
              <ActivityRow key={item.title} item={item} onLongPress={() => onHaptic("Medium impact")} />
            ))}
          </div>
        )}
      </div>

      <div className="ios-dock">
        <div className="ios-dock-tabs" data-tab={tab} role="tablist" style={{ position: "relative", overflow: "visible" }}>
          <div className="ios-dock-pill" />
          {ripples.map((id) => (
            <span
              key={id}
              className="ios-ripple"
              style={{ left: tab === "home" ? "25%" : "75%", top: "50%" }}
            />
          ))}
          <button type="button" role="tab" aria-selected={tab === "home"} className="ios-dock-tab" onClick={() => choose("home")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.5 10.5 12 3.5l8.5 7v9a1.5 1.5 0 0 1-1.5 1.5h-4v-6h-6v6H5a1.5 1.5 0 0 1-1.5-1.5z" />
            </svg>
            Home
          </button>
          <button type="button" role="tab" aria-selected={tab === "account"} className="ios-dock-tab" onClick={() => choose("account")}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <circle cx="12" cy="8.5" r="3.7" />
              <path d="M4.8 20.5c.8-3.7 3.6-5.6 7.2-5.6s6.4 1.9 7.2 5.6" />
            </svg>
            Account
          </button>
        </div>
        <button
          type="button"
          className="ios-dock-studio"
          data-pressed={pressed}
          aria-label="Studio"
          onPointerDown={() => setPressed(true)}
          onPointerUp={() => setPressed(false)}
          onPointerLeave={() => setPressed(false)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="6" width="13" height="12" rx="2.5" />
            <path d="m16 10 5-3v10l-5-3" />
          </svg>
        </button>
      </div>
    </div>
  );
}

const DIRECTIONS: { kind: SignatureKind | "progress"; title: string; body: string; ship?: string }[] = [
  {
    kind: "chronograph",
    title: "Chronograph",
    body: "Nine frames of one rep stacked from the start to the peak. The last frame carries the exercise color.",
    ship: "Program cards",
  },
  {
    kind: "angle",
    title: "Angle signature",
    body: "Joint flexion across three repetitions, with the peak angle marked.",
  },
  {
    kind: "lightTrace",
    title: "Light trace",
    body: "Paths drawn by key joints during the movement, brightest on the joint that defines it.",
  },
  {
    kind: "progress",
    title: "Road progress",
    body: "One tick for each day. Completed days light up and the next day breathes.",
    ship: "Progress cards",
  },
  {
    kind: "combo",
    title: "Chronograph + angle",
    body: "The stacked frames above a compact angle line, drawn in once when it appears.",
    ship: "Activity thumbnails",
  },
];

export default function IOSDesignSystemClient({
  embed = false,
  initialSection,
}: {
  embed?: boolean;
  initialSection?: IOSSectionId;
}) {
  const [section, setSection] = useState<IOSSectionId>(initialSection ?? "overview");
  const contentScrollRef = useRef<HTMLDivElement>(null);
  const [motion, setMotion] = useState<MotionMode>("live");
  const [exercise, setExercise] = useState<ExerciseId>("pullups");
  const [motionReplay, setMotionReplay] = useState(0);
  const [dataReplay, setDataReplay] = useState(0);
  const [trendSport, setTrendSport] = useState("pullups");
  const [statReplay, setStatReplay] = useState(0);
  const [hapticPlays, setHapticPlays] = useState<Record<string, number>>({});
  const [lastHaptic, setLastHaptic] = useState("Light impact");
  const reduced = usePrefersReducedMotion();

  const playHaptic = (name: string) => {
    setLastHaptic(name);
    setHapticPlays((p) => ({ ...p, [name]: (p[name] ?? 0) + 1 }));
  };

  const onActivityLongPress = (el: HTMLElement, x: number, y: number) => {
    playHaptic("Medium impact");
    const ripple = document.createElement("span");
    ripple.className = "ios-ripple";
    ripple.style.left = `${x}px`;
    ripple.style.top = `${y}px`;
    ripple.style.setProperty("--ripple", "#ffb56a");
    el.style.position = "relative";
    el.appendChild(ripple);
    window.setTimeout(() => ripple.remove(), 900);
  };

  useEffect(() => {
    setMotionReplay((r) => r + 1);
  }, [exercise, motion]);

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  useEffect(() => {
    if (initialSection) return;
    const fromHash = sectionFromHash(window.location.hash);
    if (fromHash) setSection(fromHash);
  }, [initialSection]);

  useEffect(() => {
    const el = contentScrollRef.current;
    if (el) el.scrollTop = 0;
  }, [section]);

  const selectSection = (next: IOSSectionId) => {
    setSection(next);
    const url = new URL(window.location.href);
    url.hash = "";
    url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };

  const trend = useMemo(() => {
    const base: Record<string, number[]> = {
      pullups: [8, 10, 9, 12, 14, 13, 16, 18, 17, 21],
      pushups: [20, 22, 25, 24, 28, 30, 29, 34, 36, 38],
      squat: [14, 12, 16, 18, 17, 20, 22, 21, 25, 27],
    };
    return base[trendSport] ?? base.pullups;
  }, [trendSport]);

  const rom = useMemo(() => {
    const base: Record<string, number[]> = {
      pullups: [112, 118, 115, 122, 126, 124, 129, 131, 128, 134],
      pushups: [88, 92, 90, 96, 94, 99, 102, 100, 104, 107],
      squat: [84, 88, 91, 89, 94, 98, 96, 101, 103, 106],
    };
    return base[trendSport] ?? base.pullups;
  }, [trendSport]);

  const labels = ["Sep 2", "Sep 9", "Sep 16", "Sep 23", "Sep 30", "Oct 7", "Oct 14", "Oct 21", "Oct 28", "Nov 4"];
  const sportColor = SPORT_COLORS[trendSport];

  const body = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header
        className="shrink-0"
        style={{
          borderBottom: "1px solid var(--border)",
          background: "color-mix(in srgb, var(--background) 92%, var(--surface))",
          paddingLeft: "1.5rem",
          paddingRight: "1.5rem",
        }}
      >
        <div className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em]" style={{ color: "var(--muted-foreground)" }}>
              Design system
            </p>
            <p className="text-sm font-medium">Mova Atlética</p>
          </div>
          <div className="flex items-center gap-3">
            <nav
              className="inline-flex rounded-full p-[3px]"
              aria-label="Design system platform"
              style={{
                background: "color-mix(in srgb, var(--foreground) 6%, transparent)",
                border: "1px solid var(--border)",
              }}
            >
              <Link
                href={embed ? "/design-system?embed=1" : "/design-system"}
                className="rounded-full px-3 py-1.5 text-xs"
                style={{ color: "var(--muted-foreground)" }}
              >
                Web
              </Link>
              <span
                aria-current="page"
                className="rounded-full px-3 py-1.5 text-xs"
                style={{ background: "var(--foreground)", color: "var(--background)" }}
              >
                iOS
              </span>
            </nav>
            <ThemeToggle />
          </div>
        </div>
        <nav className="flex gap-1 overflow-x-auto pb-3" aria-label="Design system sections">
          {SECTIONS.map((s) => {
            const isActive = section === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => selectSection(s.id)}
                className="shrink-0 rounded-lg px-3 py-2 text-left transition-colors"
                style={{
                  backgroundColor: isActive
                    ? "color-mix(in srgb, var(--foreground) 10%, transparent)"
                    : "transparent",
                  color: isActive ? "var(--foreground)" : "var(--muted-foreground)",
                }}
              >
                <span className="block text-xs font-medium">{s.label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      <div ref={contentScrollRef} className="ios-ds min-h-0 min-w-0 flex-1 overflow-y-auto">
        <div className="ios-shell">
        {section === "overview" ? (
        <>
        <section className="ios-hero" id="overview">
          <div>
            <span className="ios-kicker">From web foundation to shipped iPhone app</span>
            <h2>Motion, drawn from the movement itself.</h2>
            <p>
              The web app was where Mova tested ideas quickly. The iOS app carries that foundation into production:
              SwiftUI, on-device pose tracking, and a visual language built from motion data instead of photographs.
              This page recreates the iOS components and their animation in the browser with CSS and SVG.
            </p>
            <div className="ios-actions">
              <a className="ios-btn ios-btn-primary" href={MOVA_APP_STORE_URL} target="_blank" rel="noreferrer">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={MOVA_APP_STORE_ICON_SRC} alt="" />
                Download on the App Store
              </a>
            </div>
          </div>
          <div className="ios-sig-card" style={{ aspectRatio: "1 / 0.86" }}>
            <SignatureField sport={exercise} />
            <div className="ios-sig-art" style={{ inset: "28px 32px 70px" }}>
              <Signature exercise={exercise} kind="combo" mode={motion === "still" ? "reveal" : motion} replayKey={motionReplay} labels weight={1.35} />
            </div>
            <div
              className="ios-sig-content"
              style={{ position: "absolute", left: 20, right: 20, bottom: 18, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}
            >
              <div>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{SPORT_COLORS[exercise].label} road</div>
                <div style={{ fontSize: 11, color: "var(--muted)" }}>Signature study · road page hero</div>
              </div>
              <div className="ios-segmented" role="group" aria-label="Exercise">
                {EXERCISES.map((item) => (
                  <button key={item.id} type="button" aria-pressed={exercise === item.id} onClick={() => setExercise(item.id)}>
                    {item.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </section>

        <div className="ios-story">
          <div className="ios-story-step">
            <span className="ios-kicker">01 · Web</span>
            <h3>Rapid prototyping and testing</h3>
            <p>
              The web app let us try layouts, analysis views, and components quickly with real users, and it remains
              the API and account layer.
            </p>
            <ul>
              <li>Web design system and component library</li>
              <li>Recording, analysis, and account flows pressure-tested in the browser</li>
            </ul>
          </div>
          <div className="ios-story-arrow" aria-hidden>
            →
          </div>
          <div className="ios-story-step">
            <span className="ios-kicker">02 · iOS</span>
            <h3>Production-ready evolution</h3>
            <p>
              On iPhone, the product gained what a native app does well: fluid motion, glass surfaces, on-device
              computer vision, and haptic feedback.
            </p>
            <ul>
              <li>Motion signatures generated from exercise kinematics and recorded poses</li>
              <li>Sport-specific color across cards, charts, and readouts</li>
              <li>
                <a href={MOVA_APP_STORE_URL} target="_blank" rel="noreferrer">
                  Available on the App Store
                </a>
              </li>
            </ul>
          </div>
        </div>
        </>
        ) : null}

        {section === "foundations" ? (
        <Section
          id="foundations"
          index="02"
          title="Foundations"
          body="Dark monochrome surfaces keep attention on the movement. Each exercise has its own accent, and neutral ivory and silver are reserved for account-wide stats so they don't read as a sport."
        >
          <div className="ios-grid ios-grid-4">
            {[
              ["Pull-ups", "#ff8a2a", "#e85a18", "#ffb56a"],
              ["Push-ups", "#6eb6d4", "#3d6f9a", "#9fd4ee"],
              ["Squat", "#86c48a", "#3f7a62", "#b7e4ba"],
              ["Plank", "#b1a5c8", "#665a86", "#cec4e4"],
              ["Handstand", "#5fc4b6", "#2c756e", "#98ddd2"],
              ["Studio", "#d8a874", "#6d5a48", "#ecd0ad"],
              ["Streak · ivory", "#cfc8b8", "#6f6a60", "#ece6d8"],
              ["Sessions · silver", "#9aa3ad", "#4a5159", "#c9d0d7"],
            ].map(([name, glow, counter, line]) => (
              <div className="ios-swatch" key={name}>
                <div
                  className="ios-swatch-color"
                  style={{
                    background: `radial-gradient(ellipse 80% 90% at 80% 10%, ${glow}, transparent 70%), radial-gradient(ellipse 70% 90% at 0% 100%, ${counter}, transparent 75%), #15191e`,
                  }}
                />
                <div className="ios-swatch-meta">
                  <b>{name}</b>
                  <span>
                    {glow} · {line}
                  </span>
                </div>
              </div>
            ))}
          </div>

          <div className="ios-grid ios-grid-2" style={{ marginTop: 16 }}>
            <div className="ios-panel">
              <div className="ios-panel-title">
                <h3>Surfaces</h3>
                <span>Dark mode</span>
              </div>
              <div className="ios-grid ios-grid-3">
                {[
                  ["Background", "#0b0d10"],
                  ["Surface", "#15191e"],
                  ["Text", "#f1ece1"],
                ].map(([name, hex]) => (
                  <div key={name} className="ios-swatch">
                    <div className="ios-swatch-color" style={{ background: hex, height: 60 }} />
                    <div className="ios-swatch-meta">
                      <b>{name}</b>
                      <span>{hex}</span>
                    </div>
                  </div>
                ))}
              </div>
              <p className="ios-note">
                Page backgrounds use a monochrome gradient from #8d939b highlights to #050607 shadows. Signature
                surfaces add a field of dots inspired by Japanese grid paper.
              </p>
            </div>
            <div className="ios-panel">
              <div className="ios-panel-title">
                <h3>Typography</h3>
                <span>System monospaced</span>
              </div>
              <div className="ios-type-row">
                <span>Large title · 34</span>
                <span style={{ fontSize: 30, fontWeight: 600, color: "var(--ink)" }}>Account</span>
              </div>
              <div className="ios-type-row">
                <span>Title · 17 semibold</span>
                <span style={{ fontSize: 17, fontWeight: 600, color: "var(--ink)" }}>Pull-up road</span>
              </div>
              <div className="ios-type-row">
                <span>Metric · 40</span>
                <span style={{ fontSize: 34, color: "var(--ink)" }}>42</span>
              </div>
              <div className="ios-type-row" style={{ borderBottom: 0 }}>
                <span>Caption · 11</span>
                <span style={{ fontSize: 11 }}>Today · 3 sets</span>
              </div>
            </div>
          </div>
        </Section>
        ) : null}

        {section === "components" ? (
        <Section
          id="components"
          index="03"
          title="Components"
          body="These are the production components from the iPhone app, rebuilt here so they can be explored in a browser. Tap a card to replay its reveal."
        >
          <div className="ios-panel-title">
            <h3>Program cards</h3>
            <span>Chronograph · Home</span>
          </div>
          <div className="ios-grid ios-grid-3">
            <ProgramCard exercise="pullups" title="Pull-up road" subtitle="Build toward 10 strict reps" mode="reveal" />
            <ProgramCard exercise="pushups" title="Push-up road" subtitle="Build pressing strength" mode="reveal" />
            <ProgramCard exercise="squat" title="Squat road" subtitle="Own depth and control" mode="reveal" />
          </div>

          <div className="ios-panel-title" style={{ marginTop: 32 }}>
            <h3>Progress cards</h3>
            <span>Road progress · Home</span>
          </div>
          <div className="ios-grid ios-grid-2">
            <ProgressCard exercise="pullups" title="Pull-up road" day="Day 12" completed={12} total={24} mode="live" />
            <ProgressCard exercise="squat" title="Squat road" day="Day 5" completed={5} total={20} mode="live" />
          </div>

          <div className="ios-grid ios-grid-2" style={{ marginTop: 32 }}>
            <div>
              <div className="ios-panel-title">
                <h3>Activity cards</h3>
                <span>Account · Activities</span>
              </div>
              <div style={{ display: "grid", gap: 10 }}>
                {ACTIVITIES.map((item) => (
                  <ActivityRow key={item.title} item={item} onLongPress={onActivityLongPress} />
                ))}
              </div>
              <p className="ios-note">
                In the app, thumbnails use the athlete&apos;s recorded pose data when it is available, and fall back to
                the modeled chronograph and angle signature. Primary metrics and joint ranges use the sport color.
                Press and hold a row to see the long-press feedback.
              </p>
            </div>

            <div style={{ display: "grid", gap: 16, alignContent: "start" }}>
              <div>
                <div className="ios-panel-title">
                  <h3>Insight stats</h3>
                  <span>
                    Account · Insights{" "}
                    <button type="button" className="ios-btn" style={{ padding: "3px 9px", fontSize: 11 }} onClick={() => setStatReplay((r) => r + 1)}>
                      Replay
                    </button>
                  </span>
                </div>
                <div className="ios-grid ios-grid-2">
                  <div className="ios-sig-card ios-stat">
                    <div className="ios-field" style={{ "--glow": "#cfc8b8", "--counter": "#6f6a60", opacity: 0.55 } as CSSProperties} />
                    <div className="ios-sig-content">
                      <div className="ios-label">Day streak</div>
                      <div>
                        <div className="ios-value">6</div>
                        <div style={{ marginTop: 12 }}>
                          <WeekDots replayKey={statReplay} />
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="ios-sig-card ios-stat">
                    <div className="ios-field" style={{ "--glow": "#9aa3ad", "--counter": "#4a5159", opacity: 0.55 } as CSSProperties} />
                    <div className="ios-sig-content">
                      <div className="ios-label">Total sessions</div>
                      <div>
                        <div className="ios-value" style={{ marginBottom: 10 }}>
                          42
                        </div>
                        <SessionDots replayKey={statReplay} />
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <div>
                <div className="ios-panel-title">
                  <h3>Activity trends</h3>
                  <span>Digest chips and takeaways</span>
                </div>
                <div className="ios-grid ios-grid-2">
                  <div className="ios-chip">
                    <SignatureField sport={trendSport} intensity={0.55} />
                    <div className="ios-value" style={{ color: sportColor.line }}>
                      {trend[trend.length - 1]}
                    </div>
                    <div className="ios-label">Best set</div>
                    <div className="ios-sub">reps · latest session</div>
                  </div>
                  <div className="ios-chip">
                    <SignatureField sport={trendSport} intensity={0.55} />
                    <div className="ios-value">{trend.length}</div>
                    <div className="ios-label">Sessions</div>
                    <div className="ios-sub">in this range</div>
                  </div>
                </div>
                <div className="ios-chip" style={{ marginTop: 10 }}>
                  <SignatureField sport={trendSport} intensity={0.4} />
                  {[
                    "Volume rose across the last four sessions.",
                    "Range of motion stayed consistent at the bottom of each rep.",
                    "The latest session matched your best set.",
                  ].map((text) => (
                    <div className="ios-takeaway" key={text}>
                      <i style={{ background: sportColor.line, boxShadow: `0 0 8px ${sportColor.glow}` }} />
                      <span>{text}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="ios-panel-title">
                  <h3>Session overview chips</h3>
                  <span>Results sheet</span>
                </div>
                <div className="ios-grid ios-grid-3">
                  {[
                    ["Reps", "12"],
                    ["Tempo", "2.8s"],
                    ["Form", "92%"],
                  ].map(([label, value]) => (
                    <div className="ios-chip" key={label} style={{ textAlign: "center" }}>
                      <SignatureField sport="pushups" intensity={0.5} />
                      <div className="ios-value" style={{ fontSize: 22, color: SPORT_COLORS.pushups.line }}>
                        {value}
                      </div>
                      <div className="ios-sub">{label}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </Section>
        ) : null}

        {section === "patterns" ? (
        <>
        <Section
          id="motion"
          index="04"
          title="Motion studies"
          body="Before choosing production visuals, a debug-only Motion Lab in the iOS app compared several ways to represent an exercise with motion data. The same kinematics drive these recreations."
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "space-between", marginBottom: 18 }}>
            <div className="ios-segmented" role="group" aria-label="Exercise">
              {EXERCISES.map((item) => (
                <button key={item.id} type="button" aria-pressed={exercise === item.id} onClick={() => setExercise(item.id)}>
                  {item.label}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <div className="ios-segmented" role="group" aria-label="Playback">
                {(
                  [
                    ["reveal", "Reveal"],
                    ["live", "Live"],
                    ["still", "Still"],
                  ] as [MotionMode, string][]
                ).map(([mode, label]) => (
                  <button key={mode} type="button" aria-pressed={motion === mode} onClick={() => setMotion(mode)}>
                    {label}
                  </button>
                ))}
              </div>
              <button type="button" className="ios-btn" onClick={() => setMotionReplay((r) => r + 1)}>
                ↻ Replay
              </button>
            </div>
          </div>

          <div className="ios-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))" }}>
            {DIRECTIONS.map((direction) => (
              <div className="ios-direction" key={direction.title}>
                <div className="ios-sig-card">
                  <SignatureField sport={exercise} intensity={0.85} />
                  <Replay onClick={() => setMotionReplay((r) => r + 1)} />
                  <div className="ios-sig-art">
                    {direction.kind === "progress" ? (
                      <RoadTicks sport={exercise} completed={7} total={12} replayKey={motionReplay} mode={motion === "still" ? "reveal" : motion} />
                    ) : (
                      <Signature
                        exercise={exercise}
                        kind={direction.kind}
                        mode={motion}
                        replayKey={motionReplay}
                        labels={direction.kind === "angle"}
                        weight={1.15}
                      />
                    )}
                  </div>
                </div>
                <div>
                  <h4>
                    {direction.title}
                    {direction.ship ? <span className="ios-tag ios-tag-ship">{direction.ship}</span> : <span className="ios-tag">Study</span>}
                  </h4>
                  <p>{direction.body}</p>
                </div>
              </div>
            ))}
          </div>

          <div className="ios-grid ios-grid-3" style={{ marginTop: 28 }}>
            {[
              ["Reveal", "Signatures draw in once as a view appears, so lists stay calm after they load."],
              ["Live", "A quiet loop plays the modeled repetition where motion helps explain the exercise."],
              ["Reduce Motion", "When the system setting is on, animations settle on their finished frame."],
            ].map(([title, body]) => (
              <div className="ios-panel" key={title}>
                <div className="ios-panel-title">
                  <h3>{title}</h3>
                </div>
                <p className="ios-note" style={{ marginTop: 0 }}>
                  {body}
                </p>
              </div>
            ))}
          </div>
          {reduced ? <p className="ios-note">Reduce Motion is enabled on this device, so the signatures show their finished frames.</p> : null}
        </Section>
        </>
        ) : null}

        {section === "dataviz" ? (
        <Section
          id="data"
          index="05"
          title="Data visualization"
          body="Charts use smooth curves, a soft glow, and the color of the exercise. Drag across a chart to scrub it; the readout takes the sport color."
        >
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
            <div className="ios-segmented" role="group" aria-label="Sport">
              {EXERCISES.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={trendSport === item.id}
                  onClick={() => {
                    setTrendSport(item.id);
                    setDataReplay((r) => r + 1);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button type="button" className="ios-btn" onClick={() => setDataReplay((r) => r + 1)}>
              ↻ Replay
            </button>
          </div>
          <div className="ios-grid ios-grid-2">
            <div className="ios-panel">
              <div className="ios-panel-title">
                <h3>Reps over time</h3>
                <span>Account · Insights</span>
              </div>
              <LineChart values={trend} labels={labels} sport={trendSport} unit="reps" replayKey={dataReplay} />
            </div>
            <div className="ios-panel">
              <div className="ios-panel-title">
                <h3>Joint range of motion over time</h3>
                <span>{EXERCISES.find((e) => e.id === trendSport)?.joint} · degrees</span>
              </div>
              <LineChart values={rom} labels={labels} sport={trendSport} unit="°" replayKey={dataReplay} />
            </div>
            <div className="ios-panel">
              <div className="ios-panel-title">
                <h3>Movement focus</h3>
                <span>Select a bar</span>
              </div>
              <MovementFocus />
              <p className="ios-note">Program sessions count toward the exercise they train. The selected label and value take that exercise&apos;s color.</p>
            </div>
            <div className="ios-panel">
              <div className="ios-panel-title">
                <h3>Range of motion</h3>
                <span>Results · Motion analysis</span>
              </div>
              <RangeBars sport={trendSport} />
              <p className="ios-note">Bars on the analysis sheet use the exercise color, with rounded ends and a glow.</p>
            </div>
          </div>
        </Section>
        ) : null}

        {section === "patterns" ? (
        <Section
          id="haptics"
          index="06"
          title="Haptics"
          body="Haptics are part of how the iPhone app confirms an action. A browser can't reproduce the Taptic Engine, so each pattern is shown as a waveform and a visual pulse. In the app, changing dock tabs gives a light impact, and long-pressing an activity gives a medium impact."
        >
          <div className="ios-grid ios-grid-2">
            <DockDemo onHaptic={playHaptic} />
            <div style={{ display: "grid", gap: 12, alignContent: "start" }}>
              {HAPTICS.map((haptic) => {
                const playKey = hapticPlays[haptic.name] ?? 0;
                const considered = haptic.api.startsWith("Considered");
                return (
                  <div className="ios-panel ios-haptic-demo" key={haptic.name}>
                    <div className="ios-panel-title">
                      <h3>
                        {haptic.name}
                        <span className={considered ? "ios-tag" : "ios-tag ios-tag-ship"}>{considered ? "Considered" : "In app"}</span>
                      </h3>
                      <button type="button" className="ios-btn" style={{ padding: "4px 10px", fontSize: 11 }} onClick={() => playHaptic(haptic.name)}>
                        Play
                      </button>
                    </div>
                    <HapticWave
                      pulses={haptic.pulses}
                      playKey={playKey}
                      color={lastHaptic === haptic.name && playKey > 0 ? "#f1ece1" : "rgba(241,236,225,0.7)"}
                    />
                    <div className="ios-timeline">
                      <span>{haptic.api}</span>
                      <span className="ios-pulse-track">
                        {haptic.pulses.map(([start, strength], i) => (
                          <i
                            key={i}
                            style={{
                              left: `${(start / 60) * 100 + 1}%`,
                              width: `${Math.max(2, strength * 0.9)}%`,
                              opacity: playKey > 0 ? 1 : 0.45,
                              transition: "opacity 0.3s",
                            }}
                          />
                        ))}
                      </span>
                    </div>
                    <p className="ios-note">{haptic.where}</p>
                  </div>
                );
              })}
            </div>
          </div>
          <p className="ios-note">Switch tabs in the phone preview to trigger the light impact illustration. Long-press an activity row to see the medium impact.</p>
        </Section>
        ) : null}

        {section === "overview" ? (
        <Section
          id="try"
          index="07"
          title="Try the iOS app"
          body="The recreations on this page show the design. The App Store build is the production app, with live camera tracking, recorded motion, and real haptic feedback on iPhone."
        >
          <div className="ios-panel" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 18, padding: 26 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={MOVA_APP_STORE_ICON_SRC} alt="Mova Atlética app icon" width={64} height={64} style={{ borderRadius: 14 }} />
              <div>
                <div style={{ fontSize: 18, fontWeight: 600 }}>Mova Atlética</div>
                <div style={{ fontSize: 12, color: "var(--muted)", marginTop: 4 }}>iPhone · App Store</div>
              </div>
            </div>
            <div className="ios-actions">
              <a className="ios-btn ios-btn-primary" href={MOVA_APP_STORE_URL} target="_blank" rel="noreferrer">
                Download on the App Store
              </a>
            </div>
          </div>
        </Section>
        ) : null}

        <footer className="ios-footer">
          <span>Mova Atlética · iOS design system</span>
        </footer>
        </div>
      </div>
    </div>
  );

  if (embed) {
    return (
      <div
        className="flex h-[100dvh] w-full flex-col overflow-hidden"
        style={{ background: "var(--background)", color: "var(--foreground)" }}
      >
        {body}
      </div>
    );
  }

  return (
    <ArchiveNavShell studioLayout activeApp="archive">
      {body}
    </ArchiveNavShell>
  );
}
