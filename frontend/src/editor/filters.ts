import type { EditLayer, EditSelection, EditSession, SelectionRect } from "./types";
import { commitLayerPatch } from "./composite";
import { clampRect } from "./paint";

export interface ColorAdjustmentParams {
  brightness: number; // -100..100
  contrast: number; // -100..100
  saturation: number; // -100..100
  hue: number; // -180..180 deg
  gamma: number; // 0.2..3.0
  grayscale: boolean;
  invert: boolean;
}

export const DEFAULT_COLOR_ADJUSTMENTS: ColorAdjustmentParams = {
  brightness: 0,
  contrast: 0,
  saturation: 0,
  hue: 0,
  gamma: 1,
  grayscale: false,
  invert: false,
};

export function isDefaultAdjustments(p: ColorAdjustmentParams): boolean {
  return (
    p.brightness === 0 &&
    p.contrast === 0 &&
    p.saturation === 0 &&
    p.hue === 0 &&
    Math.abs(p.gamma - 1) < 0.005 &&
    !p.grayscale &&
    !p.invert
  );
}

export function getTargetBounds(session: EditSession): SelectionRect {
  return session.selection
    ? clampRect(session.selection.bounds, session.width, session.height)
    : { x: 0, y: 0, w: session.width, h: session.height };
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

/** Rotate RGB hue cleanly using an orthonormal luminance-preserving 3x3 matrix. */
function rotateHueRgb(
  r: number,
  g: number,
  b: number,
  deg: number,
): [number, number, number] {
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const lumR = 0.213;
  const lumG = 0.715;
  const lumB = 0.072;

  const m00 = lumR + cos * (1 - lumR) + sin * -lumR;
  const m01 = lumG + cos * -lumG + sin * -lumG;
  const m02 = lumB + cos * -lumB + sin * (1 - lumB);

  const m10 = lumR + cos * -lumR + sin * 0.143;
  const m11 = lumG + cos * (1 - lumG) + sin * 0.14;
  const m12 = lumB + cos * -lumB + sin * -0.283;

  const m20 = lumR + cos * -lumR + sin * -(1 - lumR);
  const m21 = lumG + cos * -lumG + sin * lumG;
  const m22 = lumB + cos * (1 - lumB) + sin * lumB;

  return [
    r * m00 + g * m01 + b * m02,
    r * m10 + g * m11 + b * m12,
    r * m20 + g * m21 + b * m22,
  ];
}

/**
 * Pure pixel transform that computes adjusted ImageData from `baseline` while
 * strictly respecting any active selection mask (`selection?.mask`).
 */
export function applyColorAdjustmentsToImageData(
  baseline: ImageData,
  params: ColorAdjustmentParams,
  bounds: SelectionRect,
  selection: EditSelection | null,
  imageWidth: number,
): ImageData {
  const { w, h } = bounds;
  const out = new ImageData(new Uint8ClampedArray(baseline.data), w, h);
  if (isDefaultAdjustments(params)) return out;

  // Build 256-entry tone LUT for Brightness + Contrast + Gamma for speed
  const lut = new Uint8ClampedArray(256);
  const brightOffset = (params.brightness / 100) * 128;
  const cVal = (params.contrast / 100) * 255;
  const cFactor = (259 * (cVal + 255)) / (255 * (259 - cVal));
  const invGamma = 1 / Math.max(0.1, params.gamma);

  for (let i = 0; i < 256; i++) {
    let v = (Math.pow(i / 255, invGamma) * 255) + brightOffset;
    v = cFactor * (v - 128) + 128;
    lut[i] = clampByte(v);
  }

  const satScale = 1 + params.saturation / 100;
  const hasHue = Math.abs(params.hue) > 0.5;
  const hasSat = params.saturation !== 0;
  const mask = selection?.mask;
  const data = out.data;

  for (let row = 0; row < h; row++) {
    const gy = bounds.y + row;
    for (let col = 0; col < w; col++) {
      const gx = bounds.x + col;
      const m = mask ? mask[gy * imageWidth + gx] : 255;
      if (m === 0) continue;

      const i4 = (row * w + col) * 4;
      if (data[i4 + 3] === 0) continue;

      const origR = data[i4];
      const origG = data[i4 + 1];
      const origB = data[i4 + 2];
      let r = lut[origR];
      let g = lut[origG];
      let b = lut[origB];

      if (hasHue) {
        [r, g, b] = rotateHueRgb(r, g, b, params.hue);
      }

      if (params.grayscale) {
        const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = gray;
        g = gray;
        b = gray;
      } else if (hasSat) {
        const gray = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = gray + (r - gray) * satScale;
        g = gray + (g - gray) * satScale;
        b = gray + (b - gray) * satScale;
      }

      if (params.invert) {
        r = 255 - clampByte(r);
        g = 255 - clampByte(g);
        b = 255 - clampByte(b);
      }

      const nextR = clampByte(r);
      const nextG = clampByte(g);
      const nextB = clampByte(b);
      if (m >= 255) {
        data[i4] = nextR;
        data[i4 + 1] = nextG;
        data[i4 + 2] = nextB;
      } else {
        const alpha = m / 255;
        const inv = 1 - alpha;
        data[i4] = Math.round(origR * inv + nextR * alpha);
        data[i4 + 1] = Math.round(origG * inv + nextG * alpha);
        data[i4 + 2] = Math.round(origB * inv + nextB * alpha);
      }
    }
  }

  return out;
}

function maskBlendBack(
  before: ImageData,
  after: ImageData,
  bounds: SelectionRect,
  selection: EditSelection | null,
  imageWidth: number,
): void {
  const mask = selection?.mask;
  if (!mask) return;
  for (let row = 0; row < bounds.h; row++) {
    const gy = bounds.y + row;
    for (let col = 0; col < bounds.w; col++) {
      const gx = bounds.x + col;
      const m = mask[gy * imageWidth + gx];
      if (m >= 255) continue;
      const i4 = (row * bounds.w + col) * 4;
      if (m === 0) {
        after.data[i4] = before.data[i4];
        after.data[i4 + 1] = before.data[i4 + 1];
        after.data[i4 + 2] = before.data[i4 + 2];
        after.data[i4 + 3] = before.data[i4 + 3];
      } else {
        const alpha = m / 255;
        const inv = 1 - alpha;
        after.data[i4] = Math.round(before.data[i4] * inv + after.data[i4] * alpha);
        after.data[i4 + 1] = Math.round(before.data[i4 + 1] * inv + after.data[i4 + 1] * alpha);
        after.data[i4 + 2] = Math.round(before.data[i4 + 2] * inv + after.data[i4 + 2] * alpha);
        after.data[i4 + 3] = Math.round(before.data[i4 + 3] * inv + after.data[i4 + 3] * alpha);
      }
    }
  }
}

function getActiveLayer(session: EditSession): EditLayer | null {
  return session.layers.find((l) => l.id === session.activeLayerId) ?? session.layers[0] ?? null;
}

function buildGaussianKernel(radius: number): Float32Array {
  const r = Math.max(1, Math.min(25, Math.round(radius)));
  const sigma = Math.max(0.6, r / 2.2);
  const size = r * 2 + 1;
  const kernel = new Float32Array(size);
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const w = Math.exp(-(i * i) / (2 * sigma * sigma));
    kernel[i + r] = w;
    sum += w;
  }
  for (let i = 0; i < size; i++) kernel[i] /= sum;
  return kernel;
}

/** Separable 2-pass RGBA Gaussian blur inside active selection (or full layer). */
export function applyGaussianBlurFilter(
  session: EditSession,
  radius: number,
): EditSession {
  const layer = getActiveLayer(session);
  const ctx = layer?.canvas.getContext("2d", { willReadFrequently: true });
  if (!layer || !ctx) return session;

  const bounds = getTargetBounds(session);
  const { x, y, w, h } = bounds;
  if (w < 1 || h < 1) return session;

  const before = ctx.getImageData(x, y, w, h);
  const r = Math.max(1, Math.min(25, Math.round(radius)));
  const kernel = buildGaussianKernel(r);
  const temp = new Float32Array(w * h * 4);
  const after = new ImageData(w, h);
  const src = before.data;
  const dst = after.data;

  // Horizontal pass
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let k = -r; k <= r; k++) {
        const sx = Math.max(0, Math.min(w - 1, col + k));
        const kw = kernel[k + r];
        const i4 = (row * w + sx) * 4;
        const a = src[i4 + 3] / 255;
        sr += src[i4] * a * kw;
        sg += src[i4 + 1] * a * kw;
        sb += src[i4 + 2] * a * kw;
        sa += src[i4 + 3] * kw;
      }
      const o4 = (row * w + col) * 4;
      temp[o4] = sr;
      temp[o4 + 1] = sg;
      temp[o4 + 2] = sb;
      temp[o4 + 3] = sa;
    }
  }

  // Vertical pass
  for (let row = 0; row < h; row++) {
    for (let col = 0; col < w; col++) {
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      for (let k = -r; k <= r; k++) {
        const sy = Math.max(0, Math.min(h - 1, row + k));
        const kw = kernel[k + r];
        const i4 = (sy * w + col) * 4;
        sr += temp[i4] * kw;
        sg += temp[i4 + 1] * kw;
        sb += temp[i4 + 2] * kw;
        sa += temp[i4 + 3] * kw;
      }
      const o4 = (row * w + col) * 4;
      const outA = Math.round(sa);
      if (outA > 0) {
        const invA = 255 / outA;
        dst[o4] = clampByte(sr * invA);
        dst[o4 + 1] = clampByte(sg * invA);
        dst[o4 + 2] = clampByte(sb * invA);
      }
      dst[o4 + 3] = clampByte(outA);
    }
  }

  maskBlendBack(before, after, bounds, session.selection, session.width);
  ctx.putImageData(after, x, y);
  return commitLayerPatch(session, layer.id, bounds, before, after, `Blur (${r}px)`);
}

/** 3x3 Sharpen convolution blended by `strengthPct` (10..200%). */
export function applySharpenFilter(
  session: EditSession,
  strengthPct: number,
): EditSession {
  const layer = getActiveLayer(session);
  const ctx = layer?.canvas.getContext("2d", { willReadFrequently: true });
  if (!layer || !ctx) return session;

  const bounds = getTargetBounds(session);
  const { x, y, w, h } = bounds;
  if (w < 2 || h < 2) return session;

  const before = ctx.getImageData(x, y, w, h);
  const after = new ImageData(new Uint8ClampedArray(before.data), w, h);
  const src = before.data;
  const dst = after.data;
  const amt = Math.max(0.05, Math.min(2.5, strengthPct / 100));

  for (let row = 0; row < h; row++) {
    const rm1 = Math.max(0, row - 1);
    const rp1 = Math.min(h - 1, row + 1);
    for (let col = 0; col < w; col++) {
      const cm1 = Math.max(0, col - 1);
      const cp1 = Math.min(w - 1, col + 1);
      const c = (row * w + col) * 4;
      if (src[c + 3] === 0) continue;

      const up = (rm1 * w + col) * 4;
      const dn = (rp1 * w + col) * 4;
      const lf = (row * w + cm1) * 4;
      const rt = (row * w + cp1) * 4;

      for (let ch = 0; ch < 3; ch++) {
        const lap = 4 * src[c + ch] - src[up + ch] - src[dn + ch] - src[lf + ch] - src[rt + ch];
        dst[c + ch] = clampByte(src[c + ch] + lap * amt * 0.45);
      }
    }
  }

  maskBlendBack(before, after, bounds, session.selection, session.width);
  ctx.putImageData(after, x, y);
  return commitLayerPatch(session, layer.id, bounds, before, after, "Sharpen");
}

/** One-click Auto-Levels (stretches 1%..99% RGB contrast cleanly). */
export function applyAutoLevelsFilter(session: EditSession): EditSession {
  const layer = getActiveLayer(session);
  const ctx = layer?.canvas.getContext("2d", { willReadFrequently: true });
  if (!layer || !ctx) return session;

  const bounds = getTargetBounds(session);
  const { x, y, w, h } = bounds;
  const before = ctx.getImageData(x, y, w, h);
  const after = new ImageData(new Uint8ClampedArray(before.data), w, h);
  const src = before.data;
  const mask = session.selection?.mask;

  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  let count = 0;

  for (let row = 0; row < h; row++) {
    const gy = y + row;
    for (let col = 0; col < w; col++) {
      const gx = x + col;
      if (mask && mask[gy * session.width + gx] === 0) continue;
      const i4 = (row * w + col) * 4;
      if (src[i4 + 3] < 8) continue;
      histR[src[i4]]++;
      histG[src[i4 + 1]]++;
      histB[src[i4 + 2]]++;
      count++;
    }
  }
  if (count < 4) return session;

  const findRange = (hist: Uint32Array): [number, number] => {
    const lowCut = count * 0.008;
    const highCut = count * 0.992;
    let acc = 0;
    let lo = 0;
    let hi = 255;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= lowCut) {
        lo = i;
        break;
      }
    }
    acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hist[i];
      if (acc >= highCut) {
        hi = i;
        break;
      }
    }
    if (hi <= lo) return [0, 255];
    return [lo, hi];
  };

  const [loR, hiR] = findRange(histR);
  const [loG, hiG] = findRange(histG);
  const [loB, hiB] = findRange(histB);

  const dst = after.data;
  for (let row = 0; row < h; row++) {
    const gy = y + row;
    for (let col = 0; col < w; col++) {
      const gx = x + col;
      if (mask && mask[gy * session.width + gx] === 0) continue;
      const i4 = (row * w + col) * 4;
      if (dst[i4 + 3] === 0) continue;
      dst[i4] = clampByte(((src[i4] - loR) * 255) / (hiR - loR));
      dst[i4 + 1] = clampByte(((src[i4 + 1] - loG) * 255) / (hiG - loG));
      dst[i4 + 2] = clampByte(((src[i4 + 2] - loB) * 255) / (hiB - loB));
    }
  }

  ctx.putImageData(after, x, y);
  return commitLayerPatch(session, layer.id, bounds, before, after, "Auto Levels");
}

/** Classic warm Sepia tone effect. */
export function applySepiaFilter(session: EditSession): EditSession {
  const layer = getActiveLayer(session);
  const ctx = layer?.canvas.getContext("2d", { willReadFrequently: true });
  if (!layer || !ctx) return session;

  const bounds = getTargetBounds(session);
  const { x, y, w, h } = bounds;
  const before = ctx.getImageData(x, y, w, h);
  const after = new ImageData(new Uint8ClampedArray(before.data), w, h);
  const dst = after.data;
  const mask = session.selection?.mask;

  for (let row = 0; row < h; row++) {
    const gy = y + row;
    for (let col = 0; col < w; col++) {
      const gx = x + col;
      if (mask && mask[gy * session.width + gx] === 0) continue;
      const i4 = (row * w + col) * 4;
      if (dst[i4 + 3] === 0) continue;
      const r = dst[i4];
      const g = dst[i4 + 1];
      const b = dst[i4 + 2];
      dst[i4] = clampByte(r * 0.393 + g * 0.769 + b * 0.189);
      dst[i4 + 1] = clampByte(r * 0.349 + g * 0.686 + b * 0.168);
      dst[i4 + 2] = clampByte(r * 0.272 + g * 0.534 + b * 0.131);
    }
  }

  ctx.putImageData(after, x, y);
  return commitLayerPatch(session, layer.id, bounds, before, after, "Sepia Tone");
}
