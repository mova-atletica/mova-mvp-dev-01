import type { NormPoint, ScorePrimitive, SonifyHit } from "./types";

function px(p: NormPoint, w: number, h: number) {
  return { x: p.x * w, y: p.y * h };
}

export function drawScorePrimitives(
  ctx: CanvasRenderingContext2D,
  primitives: ScorePrimitive[],
  w: number,
  h: number
) {
  for (const p of primitives) {
    ctx.save();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = Math.max(1.5, Math.min(w, h) * 0.0025);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (p.kind === "segment") {
      const a = px(p.a, w, h);
      const b = px(p.b, w, h);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    } else {
      if (p.points.length < 2) {
        ctx.restore();
        continue;
      }
      ctx.beginPath();
      const first = px(p.points[0], w, h);
      ctx.moveTo(first.x, first.y);
      for (let i = 1; i < p.points.length; i++) {
        const pt = px(p.points[i], w, h);
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function drawPlayhead(
  ctx: CanvasRenderingContext2D,
  t: number,
  hits: SonifyHit[],
  w: number,
  h: number
) {
  const x = Math.min(1, Math.max(0, t)) * w;
  ctx.save();
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 6]);
  ctx.beginPath();
  ctx.moveTo(x, 0);
  ctx.lineTo(x, h);
  ctx.stroke();
  ctx.setLineDash([]);

  for (const hit of hits) {
    const y = hit.y * h;
    ctx.beginPath();
    ctx.fillStyle = hit.transient
      ? "rgba(255, 200, 120, 0.95)"
      : "rgba(120, 220, 176, 0.95)";
    ctx.arc(x, y, Math.max(4, Math.min(w, h) * 0.008), 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(0,0,0,0.35)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.restore();
}

export function drawJointHits(
  ctx: CanvasRenderingContext2D,
  joints: { name: string; x: number; y: number }[],
  selected: string[],
  w: number,
  h: number
) {
  for (const j of joints) {
    const on = selected.includes(j.name);
    ctx.save();
    ctx.beginPath();
    ctx.fillStyle = on
      ? "rgba(120,220,176,0.95)"
      : "rgba(255,255,255,0.55)";
    ctx.arc(j.x, j.y, on ? 7 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  void w;
  void h;
}
