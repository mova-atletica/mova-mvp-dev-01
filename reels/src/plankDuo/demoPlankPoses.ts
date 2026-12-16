import type { PoseFrame, PoseKeypoint } from "../types";

/**
 * Synthetic side-view plank poses in plate pixel space (default 1920×1080).
 * Used until real MoveNet / Vision poses are baked into 02-poses/.
 */
export function demoPlankPoses(
  frameCount: number,
  who: "gf" | "trey",
  plateW = 1920,
  plateH = 1080
): PoseFrame[] {
  const n = Math.max(1, frameCount);
  // Her slightly higher in frame; you slightly lower — typical duo crop difference.
  const yBias = who === "gf" ? -40 : 50;
  const xBias = who === "gf" ? -60 : 40;

  const frames: PoseFrame[] = [];
  for (let i = 0; i < n; i++) {
    const t = n > 1 ? i / (n - 1) : 0;
    // Mild breathing / form drift so traces aren't flat.
    const wobble = Math.sin(t * Math.PI * 2) * 12;
    const hipDrop = Math.sin(t * Math.PI) * 18;

    const shoulder = {
      x: plateW * 0.42 + xBias,
      y: plateH * 0.42 + yBias + wobble * 0.3,
    };
    const hip = {
      x: plateW * 0.55 + xBias,
      y: plateH * 0.44 + yBias + hipDrop,
    };
    const knee = {
      x: plateW * 0.68 + xBias,
      y: plateH * 0.46 + yBias + hipDrop * 0.4,
    };
    const ankle = {
      x: plateW * 0.8 + xBias,
      y: plateH * 0.47 + yBias + hipDrop * 0.2,
    };
    const elbow = {
      x: plateW * 0.34 + xBias,
      y: plateH * 0.52 + yBias + wobble * 0.2,
    };
    const wrist = {
      x: plateW * 0.28 + xBias,
      y: plateH * 0.58 + yBias,
    };

    const kps: PoseKeypoint[] = [
      kp("right_shoulder", shoulder),
      kp("right_elbow", elbow),
      kp("right_wrist", wrist),
      kp("right_hip", hip),
      kp("right_knee", knee),
      kp("right_ankle", ankle),
      // Left chain faintly present for full-skeleton coverage.
      kp("left_shoulder", {
        x: shoulder.x - 30,
        y: shoulder.y + 20,
      }, 0.55),
      kp("left_elbow", {
        x: elbow.x - 28,
        y: elbow.y + 8,
      }, 0.5),
      kp("left_wrist", {
        x: wrist.x - 24,
        y: wrist.y + 6,
      }, 0.5),
      kp("left_hip", { x: hip.x - 35, y: hip.y + 25 }, 0.55),
      kp("left_knee", { x: knee.x - 30, y: knee.y + 18 }, 0.55),
      kp("left_ankle", { x: ankle.x - 20, y: ankle.y + 15 }, 0.5),
      kp("nose", {
        x: shoulder.x - 90,
        y: shoulder.y - 10,
      }, 0.5),
    ];
    frames.push({ keypoints: kps });
  }
  return frames;
}

function kp(
  name: string,
  p: { x: number; y: number },
  score = 0.9
): PoseKeypoint {
  return { name, x: p.x, y: p.y, score };
}
