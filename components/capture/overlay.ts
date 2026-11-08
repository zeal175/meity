import type { Calibration, CalibrationStep } from "@/lib/tests/calibration";
import type { Ink, Painter } from "@/lib/tests/types";
import { videoToScreen, type Fit } from "@/lib/vision/geometry";
import { BONES, type Pose, type Vec } from "@/lib/vision/types";

export const INK: Record<Ink, string> = {
  good: "#ffae6a",
  warn: "#f0b45a",
  bad: "#f87171",
  info: "#38bdf8",
  guide: "rgba(245,240,235,0.85)",
};

/** Painter that maps video pixels onto the overlay canvas (CSS pixels × dpr). */
export function canvasPainter(g: CanvasRenderingContext2D, fit: Fit, dpr: number): Painter {
  const P = (p: Vec) => {
    const s = videoToScreen(p, fit);
    return { x: s.x * dpr, y: s.y * dpr };
  };
  return {
    line(a, b, ink, width = 3, dashed = false) {
      const pa = P(a);
      const pb = P(b);
      g.save();
      g.strokeStyle = INK[ink];
      g.lineWidth = width * dpr;
      g.lineCap = "round";
      if (dashed) g.setLineDash([8 * dpr, 8 * dpr]);
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = 4 * dpr;
      g.beginPath();
      g.moveTo(pa.x, pa.y);
      g.lineTo(pb.x, pb.y);
      g.stroke();
      g.restore();
    },
    dot(c, radius, ink) {
      const pc = P(c);
      g.save();
      g.fillStyle = INK[ink];
      g.beginPath();
      g.arc(pc.x, pc.y, radius * dpr, 0, Math.PI * 2);
      g.fill();
      g.restore();
    },
    ring(c, radius, ink) {
      const pc = P(c);
      g.save();
      g.strokeStyle = INK[ink];
      g.lineWidth = 3 * dpr;
      g.beginPath();
      g.arc(pc.x, pc.y, radius * dpr, 0, Math.PI * 2);
      g.stroke();
      g.restore();
    },
    label(p, text, ink = "guide") {
      const pp = P(p);
      g.save();
      g.font = `${600} ${13 * dpr}px system-ui, sans-serif`;
      const w = g.measureText(text).width + 12 * dpr;
      const h = 22 * dpr;
      g.fillStyle = "rgba(0,0,0,0.72)";
      roundRect(g, pp.x - w / 2, pp.y - h - 10 * dpr, w, h, 11 * dpr);
      g.fill();
      g.fillStyle = INK[ink];
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, pp.x, pp.y - h / 2 - 10 * dpr);
      g.restore();
    },
  };
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function drawSkeleton(painter: Painter, pose: Pose, ink: Ink, minV = 0.35, thin = false): void {
  for (const [a, b] of BONES) {
    const pa = pose.kp[a];
    const pb = pose.kp[b];
    if (!pa || !pb || pa.v < minV || pb.v < minV) continue;
    painter.line(pa, pb, ink, thin ? 2 : 3.5);
  }
  if (thin) return;
  for (const i of [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32]) {
    const p = pose.kp[i];
    if (p && p.v >= minV) painter.dot(p, 4, i % 2 === 1 ? "guide" : ink);
  }
}

export function drawCalibration(painter: Painter, steps: CalibrationStep[], cal: Calibration, pendingLineStart: Vec | null): void {
  for (const step of steps) {
    if (step.kind === "mark") {
      const m = cal.marks[step.id];
      if (!m) continue;
      painter.ring(m, 9, "warn");
      painter.dot(m, 3, "warn");
      painter.label(m, step.unit === "m" ? `${(m.value / 100).toFixed(1)} m` : `${Math.round(m.value)}`, "warn");
    } else {
      const l = cal.lines[step.id];
      if (!l) continue;
      painter.line(l.a, l.b, "warn", 3);
      painter.dot(l.a, 5, "warn");
      painter.dot(l.b, 5, "warn");
      painter.label({ x: (l.a.x + l.b.x) / 2, y: Math.min(l.a.y, l.b.y) }, step.tag, "warn");
    }
  }
  if (pendingLineStart) {
    painter.ring(pendingLineStart, 10, "warn");
    painter.dot(pendingLineStart, 4, "warn");
  }
}
