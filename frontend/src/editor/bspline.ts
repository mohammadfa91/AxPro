import type { SelectionRect } from "./types";

export interface BSplineNode {
  x: number;
  y: number;
  sharp?: boolean;
}

export interface CubicBezierSegment {
  x0: number;
  y0: number;
  cx1: number;
  cy1: number;
  cx2: number;
  cy2: number;
  x1: number;
  y1: number;
}

/**
 * Repeats clamped corner vertices 3x so a uniform closed cubic B-spline
 * interpolates a crisp corner right at each `sharp` control point (Corel style).
 */
export function expandBSplineControlPoints(nodes: BSplineNode[]): BSplineNode[] {
  const out: BSplineNode[] = [];
  for (const n of nodes) {
    out.push(n);
    if (n.sharp) {
      out.push(n, n);
    }
  }
  return out;
}

/**
 * Converts a closed uniform cubic B-spline over `nodes` into exact Canvas2D
 * cubic Bezier segments. Returns an empty array when fewer than 3 nodes exist.
 */
export function buildClosedBSplineBeziers(nodes: BSplineNode[]): CubicBezierSegment[] {
  if (nodes.length < 3) return [];
  const pts = expandBSplineControlPoints(nodes);
  const n = pts.length;
  const segs: CubicBezierSegment[] = [];

  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];

    // Repeated clamped vertices create zero-length spans between identical points; skip them.
    if (
      p0.x === p1.x &&
      p0.y === p1.y &&
      p1.x === p2.x &&
      p1.y === p2.y &&
      p2.x === p3.x &&
      p2.y === p3.y
    ) {
      continue;
    }

    const x0 = (p0.x + 4 * p1.x + p2.x) / 6;
    const y0 = (p0.y + 4 * p1.y + p2.y) / 6;
    const cx1 = (4 * p1.x + 2 * p2.x) / 6;
    const cy1 = (4 * p1.y + 2 * p2.y) / 6;
    const cx2 = (2 * p1.x + 4 * p2.x) / 6;
    const cy2 = (2 * p1.y + 4 * p2.y) / 6;
    const x1 = (p1.x + 4 * p2.x + p3.x) / 6;
    const y1 = (p1.y + 4 * p2.y + p3.y) / 6;

    if (
      Math.abs(x1 - x0) < 1e-4 &&
      Math.abs(y1 - y0) < 1e-4 &&
      Math.abs(cx1 - x0) < 1e-4 &&
      Math.abs(cy1 - y0) < 1e-4
    ) {
      continue;
    }

    segs.push({ x0, y0, cx1, cy1, cx2, cy2, x1, y1 });
  }

  return segs;
}

/** Emits a closed B-Spline Canvas2D sub-path (shared by live preview and mask rasterization). */
export function traceClosedBSplinePath(
  ctx: CanvasRenderingContext2D,
  nodes: BSplineNode[],
): boolean {
  const segs = buildClosedBSplineBeziers(nodes);
  if (segs.length === 0) {
    if (nodes.length < 2) return false;
    ctx.beginPath();
    ctx.moveTo(nodes[0].x, nodes[0].y);
    for (let i = 1; i < nodes.length; i++) {
      ctx.lineTo(nodes[i].x, nodes[i].y);
    }
    if (nodes.length >= 3) ctx.closePath();
    return true;
  }

  ctx.beginPath();
  ctx.moveTo(segs[0].x0, segs[0].y0);
  for (const seg of segs) {
    ctx.bezierCurveTo(seg.cx1, seg.cy1, seg.cx2, seg.cy2, seg.x1, seg.y1);
  }
  ctx.closePath();
  return true;
}

/** Samples the B-Spline curve to compute tight clipped canvas bounds for live telemetry. */
export function getBSplineBounds(
  nodes: BSplineNode[],
  width: number,
  height: number,
): SelectionRect | null {
  const segs = buildClosedBSplineBeziers(nodes);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  if (segs.length === 0) {
    for (const p of nodes) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  } else {
    const steps = 8;
    for (const s of segs) {
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        const x =
          mt * mt * mt * s.x0 +
          3 * mt * mt * t * s.cx1 +
          3 * mt * t * t * s.cx2 +
          t * t * t * s.x1;
        const y =
          mt * mt * mt * s.y0 +
          3 * mt * mt * t * s.cy1 +
          3 * mt * t * t * s.cy2 +
          t * t * t * s.y1;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }

  const ix0 = Math.max(0, Math.floor(minX));
  const iy0 = Math.max(0, Math.floor(minY));
  const ix1 = Math.min(width, Math.ceil(maxX));
  const iy1 = Math.min(height, Math.ceil(maxY));
  return ix1 > ix0 && iy1 > iy0 ? { x: ix0, y: iy0, w: ix1 - ix0, h: iy1 - iy0 } : null;
}

/** Hit-tests B-Spline control nodes in image pixel coordinates using screen-scaled radius. */
export function hitTestBSplineNode(
  nodes: BSplineNode[],
  x: number,
  y: number,
  zoom: number,
): number {
  const hitRadius = Math.max(5, 9 / Math.max(0.25, zoom));
  const hitSq = hitRadius * hitRadius;
  let bestIdx = -1;
  let bestDist = hitSq;
  for (let i = 0; i < nodes.length; i++) {
    const dx = x - nodes[i].x;
    const dy = y - nodes[i].y;
    const d2 = dx * dx + dy * dy;
    if (d2 <= bestDist) {
      bestDist = d2;
      bestIdx = i;
    }
  }
  return bestIdx;
}
