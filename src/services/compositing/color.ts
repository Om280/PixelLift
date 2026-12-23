import type { Adjustments } from './types'

export type Vec3 = [number, number, number]
/** Changes an sRGB colour (0–1) in place, which keeps baking free of garbage. Results may leave 0–1. */
export type ColorFn = (c: Vec3) => void
export type Pixels = Pick<ImageData, 'data' | 'width' | 'height'>

export const NEUTRAL_ADJUSTMENTS: Adjustments = { exposure: 0, contrast: 0, saturation: 0, warmth: 0, sharpen: 0 }

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

export const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
export const toGamma = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)

// D65 white, so greys land on a = b = 0.
const Xn = 0.95047
const Zn = 1.08883
const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (t * 24389) / 27 / 116 + 16 / 116)
const fInv = (t: number) => (t > 6 / 29 ? t ** 3 : (3 * 36 * (t - 4 / 29)) / 841)

export function rgbToLab([r, g, b]: Vec3): Vec3 {
  const R = toLinear(r)
  const G = toLinear(g)
  const B = toLinear(b)
  const x = f((0.4124564 * R + 0.3575761 * G + 0.1804375 * B) / Xn)
  const y = f(0.2126729 * R + 0.7151522 * G + 0.072175 * B)
  const z = f((0.0193339 * R + 0.119192 * G + 0.9503041 * B) / Zn)
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)]
}

export function labToRgb([L, a, b]: Vec3): Vec3 {
  const fy = (L + 16) / 116
  const x = Xn * fInv(fy + a / 500)
  const y = fInv(fy)
  const z = Zn * fInv(fy - b / 200)
  return [
    toGamma(3.2404542 * x - 1.5371385 * y - 0.4985314 * z),
    toGamma(-0.969266 * x + 1.8760108 * y + 0.041556 * z),
    toGamma(0.0556434 * x - 0.2040259 * y + 1.0572252 * z),
  ]
}

/** Exposure, warmth, contrast and saturation as one colour function; null when all are neutral. */
export function adjuster(adj: Adjustments): ColorFn | null {
  const { exposure, contrast, saturation, warmth } = adj
  if (!exposure && !contrast && !saturation && !warmth) return null
  const gain = 2 ** ((exposure / 100) * 1.6)
  const tint = 2 ** ((warmth / 100) * 0.45)
  // Keeps the brightness of a grey while red and blue move apart.
  const keep = 1 / (0.2126 * tint + 0.7152 + 0.0722 / tint)
  const tints = [tint * keep, keep, keep / tint]
  const c = contrast / 100
  const s = 1 + saturation / 100
  // Tables are baked with red and green changing rarely, so remembering the last value skips most of the work.
  const lastIn = [-1, -1, -1]
  const lastOut = [0, 0, 0]
  return (rgb) => {
    for (let i = 0; i < 3; i++) {
      if (rgb[i] === lastIn[i]) {
        rgb[i] = lastOut[i]
        continue
      }
      lastIn[i] = rgb[i]
      let x = toLinear(rgb[i])
      // Brightening rolls off towards white instead of clipping highlights.
      x = gain > 1 ? 1 - (1 - x) ** gain : x * gain
      x = clamp(toGamma(x * tints[i]), 0, 1)
      if (c < 0) x = 0.5 + (x - 0.5) * (1 + c * 0.6)
      else if (c > 0) x = x < 0.5 ? 0.5 * (2 * x) ** (1 + c) : 1 - 0.5 * (2 - 2 * x) ** (1 + c)
      rgb[i] = lastOut[i] = x
    }
    const luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    for (let i = 0; i < 3; i++) rgb[i] = luma + (rgb[i] - luma) * s
  }
}

export interface LabStats {
  mean: Vec3
  std: Vec3
}

/** All pixels as L, a, b triples. */
export function toLab({ data }: Pixels): Float32Array {
  const lab = new Float32Array((data.length / 4) * 3)
  for (let i = 0, o = 0; i < data.length; i += 4, o += 3) lab.set(rgbToLab([data[i] / 255, data[i + 1] / 255, data[i + 2] / 255]), o)
  return lab
}

/** Weighted Lab statistics of the opaque pixels, or null when nothing counts. Pass `lab` to reuse a conversion. */
export function labStats(img: Pixels, weights?: ArrayLike<number>, lab = toLab(img)): LabStats | null {
  const sum = [0, 0, 0]
  const sq = [0, 0, 0]
  let total = 0
  for (let p = 0; p < lab.length / 3; p++) {
    const alpha = img.data[p * 4 + 3]
    const w = alpha < 128 ? 0 : (alpha / 255) * (weights ? weights[p] : 1)
    if (w <= 0) continue
    for (let k = 0; k < 3; k++) {
      const v = lab[p * 3 + k]
      sum[k] += w * v
      sq[k] += w * v * v
    }
    total += w
  }
  if (!total) return null
  const mean = sum.map((v) => v / total) as Vec3
  const std = sq.map((v, k) => Math.sqrt(Math.max(0, v / total - mean[k] ** 2))) as Vec3
  return { mean, std }
}

/** How far full strength may move the subject: enough to sit in the scene, not to become the scene. */
const MATCH = { light: 0.6, maxDarken: 24, maxLighten: 7, contrast: [0.95, 1.2], cast: 0.75, maxCast: 14, vividChroma: 38 }

/** Strongly coloured pixels take less of the scene's tint, so a red vase stays red under blue light. */
export const castShare = (a: number, b: number) => 1 / (1 + (a * a + b * b) / MATCH.vividChroma ** 2)

/** What colour matching does at a given strength. Rounded so tiny moves of the subject reuse the same result. */
export interface Transfer {
  from: number
  to: number
  contrast: number
  castA: number
  castB: number
}

export function planTransfer(subject: LabStats, target: LabStats, strength: number): Transfer | null {
  const k = clamp(strength / 100, 0, 1)
  if (!k) return null
  const round = (v: number, step: number) => Math.round(v / step) * step
  const [sL, sA, sB] = subject.mean
  const [tL, tA, tB] = target.mean
  const shift = clamp((tL - sL) * MATCH.light, -MATCH.maxDarken, MATCH.maxLighten) * k
  // A flat backdrop has no contrast to copy.
  const ratio = target.std[0] < 2 || subject.std[0] < 2 ? 1 : clamp(target.std[0] / subject.std[0], MATCH.contrast[0], MATCH.contrast[1])
  // Never tint further than the scene itself is tinted: a warm subject must not turn whites blue in a neutral room.
  const towards = (own: number, scene: number) => clamp((scene - own) * MATCH.cast, Math.min(0, scene), Math.max(0, scene))
  let a = towards(sA, tA)
  let b = towards(sB, tB)
  const limit = Math.min(1, MATCH.maxCast / (Math.hypot(a, b) || 1)) * k
  a *= limit
  b *= limit
  const from = clamp(round(sL, 0.5), 5, 95)
  return {
    from,
    to: clamp(from + round(shift, 1), 5, 95),
    contrast: 1 + round((ratio - 1) * k, 0.04),
    castA: round(a, 1),
    castB: round(b, 1),
  }
}

export function matcher(t: Transfer): ColorFn {
  // Lightening bends the tone curve and darkening scales it, so black stays black in both.
  const bend = t.to > t.from ? Math.log(t.to / 100) / Math.log(t.from / 100) : 1
  const scale = t.to < t.from ? t.to / t.from : 1
  return (rgb) => {
    const [L, a, b] = rgbToLab(rgb)
    const l = 100 * (clamp(t.from + (L - t.from) * t.contrast, 0, 100) / 100) ** bend * scale
    // Less light also means less colour; without this, darkened subjects look neon.
    const fade = Math.min(1, (l + 8) / (L + 8))
    // The deepest tones stay neutral.
    const cast = castShare(a, b) * clamp(L / 25, 0, 1)
    const out = labToRgb([l, a * fade + t.castA * cast, b * fade + t.castB * cast])
    for (let i = 0; i < 3; i++) rgb[i] = out[i]
  }
}

/** 17 steps keep the average error far below one 8-bit level and bake fast enough for sliders. */
const N = 17

/** Bakes a chain of colour functions into a 17³ table, so any chain costs one lookup and one rounding per pixel. */
export function bakeLut(fns: ColorFn[]): Float32Array {
  const lut = new Float32Array(N * N * N * 3)
  let o = 0
  for (let r = 0; r < N; r++)
    for (let g = 0; g < N; g++)
      for (let b = 0; b < N; b++) {
        const c: Vec3 = [r / (N - 1), g / (N - 1), b / (N - 1)]
        for (const fn of fns) {
          fn(c)
          for (let i = 0; i < 3; i++) c[i] = clamp(c[i], 0, 1)
        }
        for (let i = 0; i < 3; i++) lut[o++] = c[i] * 255
      }
  return lut
}

/** Tetrahedral lookup: keeps greys exact along the diagonal and is cheaper than trilinear. */
export function applyLut(src: Uint8ClampedArray, dst: Uint8ClampedArray, lut: Float32Array): void {
  const step = (N - 1) / 255
  const R = N * N * 3
  const G = N * 3
  const B = 3
  // Whole pixels at a time: about twice as fast as four clamped byte writes.
  const from = new Uint32Array(src.buffer, src.byteOffset, src.length >> 2)
  const to = new Uint32Array(dst.buffer, dst.byteOffset, dst.length >> 2)
  for (let i = 0; i < from.length; i++) {
    const px = from[i]
    if (px >>> 24 === 0) {
      to[i] = px
      continue
    }
    const r = (px & 255) * step
    const g = ((px >>> 8) & 255) * step
    const b = ((px >>> 16) & 255) * step
    const r0 = r >= N - 1 ? N - 2 : r | 0
    const g0 = g >= N - 1 ? N - 2 : g | 0
    const b0 = b >= N - 1 ? N - 2 : b | 0
    const fr = r - r0
    const fg = g - g0
    const fb = b - b0
    const p0 = r0 * R + g0 * G + b0 * B
    const p3 = p0 + R + G + B
    let p1: number
    let p2: number
    let hi: number
    let mid: number
    let lo: number
    if (fr >= fg) {
      if (fg >= fb) { p1 = p0 + R; p2 = p1 + G; hi = fr; mid = fg; lo = fb }
      else if (fr >= fb) { p1 = p0 + R; p2 = p1 + B; hi = fr; mid = fb; lo = fg }
      else { p1 = p0 + B; p2 = p1 + R; hi = fb; mid = fr; lo = fg }
    } else if (fr >= fb) { p1 = p0 + G; p2 = p1 + R; hi = fg; mid = fr; lo = fb }
    else if (fg >= fb) { p1 = p0 + G; p2 = p1 + B; hi = fg; mid = fb; lo = fr }
    else { p1 = p0 + B; p2 = p1 + G; hi = fb; mid = fg; lo = fr }
    const w0 = 1 - hi
    const w1 = hi - mid
    const w2 = mid - lo
    to[i] =
      (px & 0xff000000) |
      ((lut[p0 + 2] * w0 + lut[p1 + 2] * w1 + lut[p2 + 2] * w2 + lut[p3 + 2] * lo + 0.5) << 16) |
      ((lut[p0 + 1] * w0 + lut[p1 + 1] * w1 + lut[p2 + 1] * w2 + lut[p3 + 1] * lo + 0.5) << 8) |
      (lut[p0] * w0 + lut[p1] * w1 + lut[p2] * w2 + lut[p3] * lo + 0.5)
  }
}

/** Colour adjustments without sharpening, which needs neighbouring pixels. */
export function adjustPixels(data: Uint8ClampedArray, adjustments: Adjustments): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data)
  const fn = adjuster(adjustments)
  if (fn) applyLut(data, out, bakeLut([fn]))
  return out
}

/** Reinhard-style statistics transfer in Lab, with limits. Transparent pixels are left alone. */
export function matchColor(img: Pixels, subject: LabStats, target: LabStats, strength: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(img.data)
  const plan = planTransfer(subject, target, strength)
  if (plan) applyLut(img.data, out, bakeLut([matcher(plan)]))
  return out
}
