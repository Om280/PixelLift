// Relighting from estimated depth. Light and shadow vary smoothly, so everything here works on small maps
// that are stretched when applied: one result for preview and export, fast enough to follow a drag.
// Plain arrays only, no canvas.
import { blurPlane } from './blur'
import { clamp, toGamma, toLinear, type Pixels } from './color'
import type { DepthMap, Tone } from './types'

type RGB = [number, number, number]
export type Vec3 = [number, number, number]

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255))
const GAMMA = Uint8ClampedArray.from({ length: 4097 }, (_, i) => Math.round(toGamma(i / 4096) * 255))
const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const smooth = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
export const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v) || 1
  return [v[0] / l, v[1] / l, v[2] / l]
}
const blurred = (src: Float32Array, w: number, h: number, sigma: number) => {
  const out = src.slice()
  blurPlane(out, w, h, sigma)
  return out
}

function sample(a: Float32Array, w: number, h: number, x: number, y: number): number {
  const cx = clamp(x, 0, w - 1)
  const cy = clamp(y, 0, h - 1)
  const i = Math.min(cx | 0, Math.max(0, w - 2))
  const j = Math.min(cy | 0, Math.max(0, h - 2))
  const u = cx - i
  const v = cy - j
  const o = j * w + i
  const right = w > 1 ? 1 : 0
  const down = h > 1 ? w : 0
  return (a[o] * (1 - u) + a[o + right] * u) * (1 - v) + (a[o + down] * (1 - u) + a[o + down + right] * u) * v
}

/** Depth at a point given in fractions of the whole image. */
export function depthAt(d: DepthMap, fx: number, fy: number): number {
  return sample(d.data, d.width, d.height, ((fx - d.region.x) / d.region.width) * d.width - 0.5, ((fy - d.region.y) / d.region.height) * d.height - 0.5)
}

// ---------- The scene's light ----------

/** `skip` (0–255 per pixel) leaves out places such as the subject's own pixels. */
export function toneOf(img: Pixels, skip?: ArrayLike<number> | null): Tone {
  const sum: RGB = [0, 0, 0]
  let total = 0
  for (let p = 0; p < img.data.length / 4; p++) {
    const k = (img.data[p * 4 + 3] / 255) * (skip ? 1 - skip[p] / 255 : 1)
    total += k
    for (let c = 0; c < 3; c++) sum[c] += LINEAR[img.data[p * 4 + c]] * k
  }
  if (total < 1) return { mean: 0.2, ambient: [1, 1, 1] }
  const mean = Math.max(1e-3, luma(...sum) / total)
  return { mean, ambient: sum.map((v) => v / total / mean) as RGB }
}

export interface SceneLight extends Tone {
  /** Colour of the brightest area, with a brightness of 1. */
  color: RGB
  /** How much brighter that area is than the picture as a whole. */
  peak: number
  /** Its centre, in fractions. */
  at: { x: number; y: number }
}

export function sceneLight(img: Pixels, skip?: ArrayLike<number> | null): SceneLight {
  const { data, width: w, height: h } = img
  const tone = toneOf(img, skip)
  const y = new Float32Array(w * h)
  for (let p = 0; p < y.length; p++) {
    const own = skip && skip[p] > 64
    y[p] = own ? 0 : luma(LINEAR[data[p * 4]], LINEAR[data[p * 4 + 1]], LINEAR[data[p * 4 + 2]])
  }
  blurPlane(y, w, h, Math.min(w, h) * 0.04)
  const limit = y.slice().sort()[Math.floor(y.length * 0.95)]
  const sum: RGB = [0, 0, 0]
  let n = 0
  let sx = 0
  let sy = 0
  for (let p = 0; p < y.length; p++) {
    if (y[p] < limit) continue
    n++
    sx += (p % w) + 0.5
    sy += Math.floor(p / w) + 0.5
    for (let c = 0; c < 3; c++) sum[c] += LINEAR[data[p * 4 + c]]
  }
  const bright = luma(...sum) || 1
  return { ...tone, color: sum.map((v) => v / bright) as RGB, peak: limit / tone.mean, at: { x: sx / n / w, y: sy / n / h } }
}

// ---------- The subject's shape ----------

export interface Shape {
  width: number
  height: number
  alpha: Float32Array
  /** Relief towards the viewer, in map pixels. */
  relief: Float32Array
  /** Surface direction: x right, y up, z towards the viewer. Interleaved. */
  normals: Float32Array
  /** 1 at the outline, 0 deeper in. */
  edge: Float32Array
  /** Side and top light already in the photo: d(log brightness) / d(normal x, y). */
  own: [number, number]
  /** Typical size of the visible subject in map pixels. */
  size: number
}

/** `img` is the subject on a small map, `depth` the estimated nearness of the same pixels. */
export function subjectShape(img: Pixels, depth: Float32Array): Shape {
  const { data, width: w, height: h } = img
  const n = w * h
  const alpha = new Float32Array(n)
  const solid = new Float32Array(n)
  let area = 0
  const seen: number[] = []
  for (let p = 0; p < n; p++) {
    alpha[p] = data[p * 4 + 3] / 255
    if (alpha[p] <= 0.9) continue
    solid[p] = 1
    area++
    if (p % 5 === 0) seen.push(depth[p])
  }
  const size = Math.max(8, Math.sqrt(area * 1.6))
  seen.sort((a, b) => a - b)
  const lo = seen[Math.floor(seen.length * 0.02)] ?? 0
  const range = Math.max(0.02, (seen[Math.floor(seen.length * 0.98)] ?? 1) - lo)

  // Depth is only trusted inside the outline and extended past it, or the edge would become a cliff.
  const inside = solid.map((v, p) => v * clamp((depth[p] - lo) / range, 0, 1))
  blurPlane(inside, w, h, size * 0.01)
  const near = blurred(solid, w, h, size * 0.01)
  const wide = blurred(solid, w, h, size * 0.05)
  const edge = blurred(alpha, w, h, size * 0.012).map((v) => smooth(1, 0.55, v))
  const relief = new Float32Array(n)
  for (let p = 0; p < n; p++) {
    if (alpha[p] <= 0.02) continue
    const deep = clamp((wide[p] - 0.45) / 0.55, 0, 1)
    // Depth models flatten outlines, so they are rounded off here.
    relief[p] = (inside[p] / Math.max(near[p], 0.02)) * size * 0.45 + Math.sqrt(1 - (1 - deep) ** 2) * size * 0.1
  }

  const axes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)]
  const slope = (p: number, a: number, b: number) =>
    alpha[a] > 0.02 && alpha[b] > 0.02 ? (relief[a] - relief[b]) / 2 : alpha[a] > 0.02 ? relief[a] - relief[p] : alpha[b] > 0.02 ? relief[p] - relief[b] : 0
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const p = y * w + x
      if (!solid[p]) continue
      let gx = slope(p, p + 1, p - 1)
      let gy = slope(p, p + w, p - w)
      const steep = Math.hypot(gx, gy)
      const k = steep > 1.6 ? 1.6 / steep : 1 // a jump between body parts is not a surface
      gx *= k
      gy *= k
      const l = Math.hypot(gx, gy, 1)
      axes[0][p] = -gx / l
      axes[1][p] = gy / l
      axes[2][p] = 1 / l
    }
  const weight = blurred(solid, w, h, size * 0.012)
  for (const a of axes) blurPlane(a, w, h, size * 0.012)
  const normals = new Float32Array(n * 3)
  for (let p = 0; p < n; p++) {
    const k = weight[p] > 1e-3 ? 1 / weight[p] : 0
    normals[p * 3] = axes[0][p] * k
    normals[p * 3 + 1] = axes[1][p] * k
    normals[p * 3 + 2] = k ? axes[2][p] * k : 1
  }

  return { width: w, height: h, alpha, relief, normals, edge, own: ownLight(data, solid, normals), size }
}

/** Ridge fit of log brightness against the surface direction. Paint also varies, so only a cautious share is kept. */
function ownLight(data: Pixels['data'], solid: Float32Array, normals: Float32Array): [number, number] {
  const m = Array.from({ length: 4 }, () => [0, 0, 0, 0, 0])
  let count = 0
  for (let p = 0; p < solid.length; p += 3) {
    if (!solid[p]) continue
    count++
    const v = [1, normals[p * 3], normals[p * 3 + 1], normals[p * 3 + 2]]
    const y = Math.log(0.02 + luma(LINEAR[data[p * 4]], LINEAR[data[p * 4 + 1]], LINEAR[data[p * 4 + 2]]))
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b < 4; b++) m[a][b] += v[a] * v[b]
      m[a][4] += v[a] * y
    }
  }
  if (count < 20) return [0, 0]
  for (let a = 1; a < 4; a++) m[a][a] += count * 0.15
  for (let a = 0; a < 4; a++) {
    const d = m[a][a]
    for (let b = a; b < 5; b++) m[a][b] /= d
    for (let c = 0; c < 4; c++) {
      if (c === a) continue
      const f = m[c][a]
      for (let b = a; b < 5; b++) m[c][b] -= f * m[a][b]
    }
  }
  return [clamp(m[1][4], -1, 1) * 0.6, clamp(m[2][4], -1, 1) * 0.6]
}

// ---------- Light on the subject ----------

/** Three smooth values per map pixel, interleaved: sky and room light, direct light, light around the edge. */
export interface Shading {
  width: number
  height: number
  values: Float32Array
}

/** `light` points from the subject to the light, in the shape's own axes. `hardness` 0–1. */
export function shade(shape: Shape, light: Vec3, up: [number, number], hardness: number): Shading {
  const { width: w, height: h, alpha, relief, normals, edge, own, size } = shape
  const [lx, ly, lz] = light
  const flat = Math.hypot(lx, ly)

  // Self-shadow: walk over the relief towards the light and see whether something rises above the ray.
  const lit = new Float32Array(w * h).fill(1)
  if (flat > 0.15) {
    const ux = lx / flat
    const uy = -ly / flat
    const rise = Math.max(lz, 0.25) / flat
    const steps = Array.from({ length: 20 }, (_, i) => size * 0.3 * ((i + 1) / 20) ** 1.5 + 1.5)
    // Every second pixel both ways is enough: the result is blurred below.
    for (let y = 0; y < h; y += 2)
      for (let x = 0; x < w; x += 2) {
        const p = y * w + x
        if (alpha[p] < 0.5) continue
        let v = 1
        for (const t of steps) {
          const sx = Math.round(x + ux * t)
          const sy = Math.round(y + uy * t)
          if (sx < 0 || sy < 0 || sx >= w || sy >= h || alpha[sy * w + sx] < 0.5) break
          const over = relief[sy * w + sx] - relief[p] - t * rise
          if (over > 0) v = Math.min(v, 1 - smooth(0, size * 0.03 + t * 0.25, over))
        }
        lit[p] = v
        if (x + 1 < w) lit[p + 1] = v
        if (y + 1 < h) lit[p + w] = v
        if (x + 1 < w && y + 1 < h) lit[p + w + 1] = v
      }
    blurPlane(lit, w, h, size * 0.014)
  }

  const room = mix(0.5, 0.24, hardness)
  const back = Math.max(0, -lz)
  // Keeps the average exposure of a front-lit subject, so moving the light does not act as a brightness slider.
  const norm = room + (1 - room) * Math.max(0.42, 0.7 * Math.max(0, lz) + 0.2)
  const values = new Float32Array(w * h * 3)
  for (let p = 0; p < w * h; p++) {
    const nx = normals[p * 3]
    const ny = normals[p * 3 + 1]
    const facing = Math.max(0, (nx * lx + ny * ly + normals[p * 3 + 2] * lz + 0.15) / 1.15)
    const removed = 1 / mix(1, Math.exp(own[0] * nx + own[1] * ny), 0.7) / norm
    const skyward = 0.5 + 0.5 * (nx * up[0] + ny * up[1])
    values[p * 3] = room * mix(0.8, 1.12, skyward) * removed
    values[p * 3 + 1] = (1 - room) * facing * lit[p] * removed
    values[p * 3 + 2] = (back * 0.9 + 0.12) * edge[p] * Math.max(0, nx * lx + ny * ly + 0.15) * 1.5
  }
  return { width: w, height: h, values }
}

/** Colour of each part of the light, after adapting the subject from its own photo to the scene. */
export function lightColors(scene: SceneLight, from: Tone, light: Vec3): { room: RGB; direct: RGB; edge: RGB } {
  const back = Math.max(0, -light[2])
  const exposure = clamp((scene.mean / Math.max(from.mean, 0.01)) ** 0.22, 0.68, 1.12) * mix(1, 0.8, back)
  const cast = [0, 1, 2].map((c) => clamp(scene.ambient[c] / Math.max(from.ambient[c], 0.2), 0.6, 1.6) ** 0.26) as RGB
  const k = exposure / luma(...cast)
  const rim = Math.min(1, scene.mean * 3)
  return {
    room: cast.map((v) => v * k) as RGB,
    direct: cast.map((v, c) => v * k * mix(1, scene.color[c], 0.4)) as RGB,
    edge: scene.color.map((v) => mix(1, v, 0.8) * rim) as RGB,
  }
}

/** Applies stretched shading to full-resolution pixels in place. `part` is where the pixels lie on the map, in fractions. */
export function applyShading(img: Pixels, shading: Shading, part: { x: number; y: number; w: number; h: number }, colors: ReturnType<typeof lightColors>, strength: number): void {
  const { data, width, height } = img
  const { width: mw, height: mh, values } = shading
  const { room, direct, edge } = colors
  const row = new Float32Array(mw * 3)
  const at = new Int32Array(width)
  const frac = new Float32Array(width)
  for (let x = 0; x < width; x++) {
    const mx = clamp((part.x + ((x + 0.5) / width) * part.w) * mw - 0.5, 0, mw - 1.001)
    at[x] = (mx | 0) * 3
    frac[x] = mx % 1
  }
  for (let y = 0; y < height; y++) {
    const my = clamp((part.y + ((y + 0.5) / height) * part.h) * mh - 0.5, 0, mh - 1.001)
    const top = (my | 0) * mw * 3
    const v = my % 1
    for (let i = 0; i < row.length; i++) row[i] = values[top + i] * (1 - v) + values[top + mw * 3 + i] * v
    for (let x = 0; x < width; x++) {
      const q = (y * width + x) * 4
      if (!data[q + 3]) continue
      const i = at[x]
      const u = frac[x]
      const a = row[i] * (1 - u) + row[i + 3] * u
      const d = row[i + 1] * (1 - u) + row[i + 4] * u
      const e = row[i + 2] * (1 - u) + row[i + 5] * u
      for (let c = 0; c < 3; c++) {
        const base = LINEAR[data[q + c]]
        let out = base * (room[c] * a + direct[c] * d) + e * edge[c] * (0.25 + base)
        if (out > 0.8) out = 0.8 + 0.2 * (1 - Math.exp((0.8 - out) / 0.2)) // roll highlights off instead of clipping
        out = base + (out - base) * strength
        data[q + c] = GAMMA[(out * 4096 + 0.5) | 0]
      }
    }
  }
}

// ---------- Shadow on the ground ----------

/**
 * How much a floor lies under each canvas pixel, 0–1, from the background's depth on the same grid.
 * A floor gets nearer towards the bottom; it ends at the first wall or horizon above the subject's feet.
 */
export function floorMask(depth: Float32Array, w: number, h: number, feet: number): Float32Array {
  const smoothDepth = blurred(depth, w, h, Math.max(1, h * 0.012))
  const step = Math.max(1, Math.round(h * 0.02))
  const floor = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    const below = Math.min(h - 1, y + step)
    const above = Math.max(0, y - step)
    for (let x = 0; x < w; x++) floor[y * w + x] = smooth(0.05, 0.35, ((smoothDepth[below * w + x] - smoothDepth[above * w + x]) * h) / (below - above))
  }
  blurPlane(floor, w, h, Math.max(0.8, h * 0.012))
  const from = clamp(Math.round(feet), 0, h - 1)
  for (let x = 0; x < w; x++) {
    let run = 1
    for (let y = h - 1; y >= 0; y--) {
      const p = y * w + x
      if (y < from) run = Math.min(run, floor[p] * smooth(0.02, 0.1, smoothDepth[p]))
      floor[p] = run
    }
  }
  blurPlane(floor, w, h, Math.max(0.6, h * 0.006))
  return floor
}

export interface Ground {
  /** Height of the floor line under each column, in grid pixels. */
  line: Float32Array
  /** 1 where the subject really touches it. */
  stands: Float32Array
  left: number
  right: number
  wide: number
  tall: number
  size: number
}

/** Where the subject stands: its lowest pixel per column, unless that hangs clearly above the ground. */
export function groundOf(alpha: Float32Array, w: number, h: number): Ground | null {
  let x0 = w
  let x1 = -1
  let y0 = h
  let y1 = -1
  for (let p = 0; p < alpha.length; p++) {
    if (alpha[p] <= 0.5) continue
    const x = p % w
    const y = (p / w) | 0
    if (x < x0) x0 = x
    if (x > x1) x1 = x
    if (y < y0) y0 = y
    y1 = y
  }
  const wide = x1 - x0 + 1
  const tall = y1 - y0 + 1
  if (wide < 3 || tall < 3) return null
  const size = Math.sqrt(wide * tall)
  const hang = tall * clamp((0.12 * wide) / tall + 0.05, 0.08, 0.24)
  const low = new Float32Array(w)
  const stands = new Float32Array(w)
  for (let x = x0; x <= x1; x++) {
    let y = y1
    while (y > y0 && alpha[y * w + x] < 0.5) y--
    if (y <= y1 - hang) continue
    low[x] = y
    stands[x] = 1
  }
  const lowS = blurred(low, w, 1, size * 0.03)
  const standsS = blurred(stands, w, 1, size * 0.03)
  const line = new Float32Array(w).fill(-1)
  for (let x = 0; x < w; x++) if (standsS[x] > 0.05) line[x] = lowS[x] / standsS[x] + tall * 0.006
  for (let x = 1; x < w; x++) if (line[x] < 0) line[x] = line[x - 1]
  for (let x = w - 2; x >= 0; x--) if (line[x] < 0) line[x] = line[x + 1]
  return { line, stands, left: x0, right: x1, wide, tall, size }
}

/** The silhouette from sharp to blurred: a shadow softens with height. Independent of the light's position. */
export const shadowLayers = (alpha: Float32Array, w: number, h: number, size: number, hardness: number) =>
  [0.006, 0.018, 0.04, 0.075].map((s) => blurred(alpha, w, h, Math.max(0.4, size * s * mix(1.8, 0.7, hardness))))

/** Shadow density 0–1 on the canvas grid, for a subject given by its `shadowLayers` there. */
export function castShadow(layers: Float32Array[], w: number, h: number, ground: Ground, light: Vec3, hardness: number, floor: Float32Array | null): Float32Array {
  const out = new Float32Array(w * h)
  const { line, stands, left, right, wide, tall, size } = ground
  // Shearing magnifies every bump in the floor line many times over, so the cast shadow uses a calmer one.
  const calm = blurred(line, w, 1, size * 0.12)
  const groundAt = (x: number) => sample(calm, w, 1, x, 0)

  // The cutout is laid down on the floor, away from the light. A light behind throws it towards the viewer.
  const [lx, ly, lz] = light
  const flat = Math.hypot(lx, lz) || 1
  const length = clamp(flat / Math.max(ly, 0.2), 0.3, 2.2)
  const kx = (-lx / flat) * length
  const across = (lz / flat) * length * 0.42
  const kz = Math.abs(across) < 0.24 ? (across < 0 ? -0.24 : 0.24) : across
  const thin = new Float32Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let up = (groundAt(x) - y) / kz
      up = (groundAt(x - up * kx) - y) / kz
      if (up < -size * 0.02 || up > tall * 1.15) continue
      const sx = x - up * kx
      if (sx < 0 || sx > w - 1) continue
      const sy = groundAt(sx) - Math.max(0, up) - 1
      if (sy < 0) continue
      const q = clamp((up / tall) * 3.2, 0, 2.999)
      const near = q | 0
      const v = mix(sample(layers[near], w, h, sx, sy), sample(layers[near + 1], w, h, sx, sy), q - near)
      thin[y * w + x] = v * (1 - 0.5 * clamp(up / tall, 0, 1))
    }
  // A low light from the side shifts each row by several pixels; smoothing by that shift hides the steps.
  const jump = Math.abs(kx / kz)
  if (jump > 1.5) for (let y = 0; y < h; y++) blurPlane(thin.subarray(y * w, (y + 1) * w), w, 1, jump * 0.8)

  // A cutout is flat, the real thing is not: spread the shadow over its likely thickness.
  const base = stands.reduce((a, b) => a + b, 0)
  const foot = Math.max(1, Math.round(clamp(base * 0.2, Math.min(wide, tall) * 0.1, Math.min(wide, tall) * 0.16)))
  const lift = (foot * 0.4) | 0
  const falloff = Array.from({ length: 2 * foot + 1 }, (_, i) => Math.sqrt(1 - ((i - foot) / (foot + 1)) ** 2))
  for (let from = 0; from < h; from++) {
    let x0 = 0
    let x1 = w
    while (x0 < w && thin[from * w + x0] < 0.002) x0++
    while (x1 > x0 && thin[from * w + x1 - 1] < 0.002) x1--
    for (let i = 0; i <= 2 * foot; i++) {
      const y = from - i + foot - lift
      if (y < 0 || y >= h) continue
      for (let x = x0; x < x1; x++) {
        const v = thin[from * w + x] * falloff[i]
        if (v > out[y * w + x]) out[y * w + x] = v
      }
    }
  }
  blurPlane(out, w, h, Math.max(0.6, size * 0.01))

  // Contact: the dark line where the subject touches the ground, whatever the light does.
  const touch = new Float32Array(w * h)
  for (let x = left; x <= right; x++) {
    if (!stands[x]) continue
    const g = line[x]
    for (let y = Math.max(0, Math.floor(g - tall * 0.05)); y < Math.min(h, g + size * 0.012); y++) touch[y * w + x] = 1
  }
  const tight = blurred(touch, w, h, Math.max(0.6, size * 0.012))
  blurPlane(touch, w, h, size * 0.035)
  const depth = mix(0.42, 0.78, hardness)
  for (let p = 0; p < out.length; p++) {
    const contact = clamp(tight[p] * 1.1 + touch[p] * 0.9, 0, 1) * 0.8
    out[p] = 1 - (1 - out[p] * depth * (floor ? floor[p] : 1)) * (1 - contact)
  }
  return out
}
