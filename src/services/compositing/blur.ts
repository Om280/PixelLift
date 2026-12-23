import { clamp, toGamma, toLinear, type Pixels } from './color'

/** Window of 2r+1 full samples plus two edge samples weighted by `edge`, which allows fractional radii. */
function boxRows(src: Float32Array, dst: Float32Array, width: number, height: number, r: number, edge: number) {
  const inv = 1 / (2 * r + 1 + 2 * edge)
  const pad = r + 1
  const line = new Float32Array(width + 2 * pad)
  for (let y = 0; y < height; y++) {
    const row = y * width
    line.fill(src[row], 0, pad)
    for (let x = 0; x < width; x++) line[pad + x] = src[row + x]
    line.fill(src[row + width - 1], pad + width)
    let sum = 0
    for (let i = 1; i <= 2 * r + 1; i++) sum += line[i]
    for (let x = 0; x < width; x++) {
      const next = line[x + 2 * pad]
      dst[row + x] = (sum + edge * (next + line[x])) * inv
      sum += next - line[x + 1]
    }
  }
}

/** Same as boxRows but down the columns, still walking memory row by row to stay fast. */
function boxColumns(src: Float32Array, dst: Float32Array, width: number, height: number, r: number, edge: number) {
  const inv = 1 / (2 * r + 1 + 2 * edge)
  const rowAt = (y: number) => clamp(y, 0, height - 1) * width
  const sum = new Float64Array(width)
  for (let i = -r; i <= r; i++) {
    const row = rowAt(i)
    for (let x = 0; x < width; x++) sum[x] += src[row + x]
  }
  for (let y = 0; y < height; y++) {
    const out = y * width
    const next = rowAt(y + r + 1)
    const prev = rowAt(y - r - 1)
    const last = rowAt(y - r)
    for (let x = 0; x < width; x++) {
      const v = src[next + x]
      dst[out + x] = (sum[x] + edge * (v + src[prev + x])) * inv
      sum[x] += v - src[last + x]
    }
  }
}

/** Near-Gaussian blur in place (three fractional box passes; one is a plain box). Edges repeat, so borders do not fade. */
export function blurPlane(plane: Float32Array, width: number, height: number, sigma: number, passes = 3): void {
  if (sigma <= 0) return
  const v = (sigma * sigma) / passes
  const r = Math.floor((Math.sqrt(12 * v + 1) - 1) / 2)
  const edge = ((2 * r + 1) * (r * (r + 1) - 3 * v)) / (6 * (v - (r + 1) ** 2))
  const tmp = new Float32Array(plane.length)
  for (let pass = 0; pass < passes; pass++) {
    boxRows(plane, tmp, width, height, r, edge)
    boxColumns(tmp, plane, width, height, r, edge)
  }
}

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255))
const GAMMA = Uint8ClampedArray.from({ length: 4097 }, (_, i) => toGamma(i / 4096) * 255)

/** Fills places without weight from their surroundings: average down until everything is known, then blend back up. */
function fillHoles(planes: Float32Array[], w: Float32Array, width: number, height: number): void {
  if (width <= 1 && height <= 1) return
  if (w.every((v) => v >= 1)) return
  const hw = (width + 1) >> 1
  const hh = (height + 1) >> 1
  const half = planes.map(() => new Float32Array(hw * hh))
  const hWeight = new Float32Array(hw * hh)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      const q = (y >> 1) * hw + (x >> 1)
      if (!w[p]) continue
      hWeight[q] += w[p]
      for (let k = 0; k < half.length; k++) half[k][q] += planes[k][p] * w[p]
    }
  for (let q = 0; q < hWeight.length; q++) {
    if (hWeight[q] > 0) half.forEach((h) => (h[q] /= hWeight[q]))
    hWeight[q] = Math.min(1, hWeight[q])
  }
  fillHoles(half, hWeight, hw, hh)
  for (let y = 0; y < height; y++) {
    const sy = Math.min(hh - 1, Math.max(0, y / 2 - 0.25))
    const y0 = Math.floor(sy)
    const y1 = Math.min(hh - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < width; x++) {
      const p = y * width + x
      if (w[p] >= 1) continue
      const sx = Math.min(hw - 1, Math.max(0, x / 2 - 0.25))
      const x0 = Math.floor(sx)
      const x1 = Math.min(hw - 1, x0 + 1)
      const fx = sx - x0
      for (let k = 0; k < planes.length; k++) {
        const plane = planes[k]
        const h = half[k]
        const top = h[y0 * hw + x0] * (1 - fx) + h[y0 * hw + x1] * fx
        const bottom = h[y1 * hw + x0] * (1 - fx) + h[y1 * hw + x1] * fx
        plane[p] = plane[p] * w[p] + (top * (1 - fy) + bottom * fy) * (1 - w[p])
      }
    }
  }
}

/**
 * An image as linear-light planes, ready to blur; a see-through image gets a fourth plane for alpha. With `hide` (alpha of the subject, same size),
 * hidden pixels are replaced by what surrounds them, so no trace of the subject can spread.
 */
export function toPlanes({ data, width, height }: Pixels, hide?: ArrayLike<number>): Float32Array[] {
  const n = width * height
  const planes = [0, 1, 2].map((k) => {
    const plane = new Float32Array(n)
    for (let p = 0; p < n; p++) plane[p] = LINEAR[data[p * 4 + k]]
    return plane
  })
  let solid = true
  for (let i = 3; solid && i < data.length; i += 4) solid = data[i] === 255
  if (!solid) {
    const alpha = Float32Array.from({ length: n }, (_, p) => data[p * 4 + 3] / 255)
    for (const plane of planes) for (let p = 0; p < n; p++) plane[p] *= alpha[p]
    planes.push(alpha)
  }
  if (hide) {
    const w = new Float32Array(n).fill(1)
    let known = n
    // Grown by one pixel: a cutout's edge leaves a little of the subject just outside its mask.
    const hidden = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height && hide[y * width + x] > 8
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++)
        if (hidden(x, y) || hidden(x - 1, y) || hidden(x + 1, y) || hidden(x, y - 1) || hidden(x, y + 1)) {
          w[y * width + x] = 0
          known--
        }
    // A subject that covers everything leaves nothing to fill from.
    if (known) fillHoles(planes, w, width, height)
  }
  return planes
}

/** Blurs planes from `toPlanes` in linear light and writes them as sRGB. The planes are not changed. */
export function blurInto(img: Pixels, planes: Float32Array[], sigma: number): void {
  const { data, width, height } = img
  const [r, g, b, alpha] = planes.map((source) => {
    const plane = source.slice()
    blurPlane(plane, width, height, sigma)
    return plane
  })
  ;[r, g, b].forEach((plane, k) => {
    if (alpha) for (let p = 0; p < plane.length; p++) plane[p] = alpha[p] > 0.002 ? Math.min(1, plane[p] / alpha[p]) : 0
    for (let p = 0; p < plane.length; p++) data[p * 4 + k] = GAMMA[(plane[p] * 4096 + 0.5) | 0]
  })
  for (let p = 0; p < r.length; p++) data[p * 4 + 3] = alpha ? alpha[p] * 255 : 255
}

/**
 * Fine brightness detail (pixel minus its surroundings) for `sharpen`, ignoring transparent neighbours.
 * Kept apart so colour and sharpen sliders can reuse it.
 */
export function detailOf(img: Pixels, sigma: number): Float32Array {
  const { data, width, height } = img
  const n = width * height
  const luma = new Float32Array(n)
  const blurred = new Float32Array(n)
  const weight = new Float32Array(n)
  let opaque = true
  for (let i = 0, p = 0; p < n; i += 4, p++) {
    const a = data[i + 3] / 255
    if (a < 1) opaque = false
    luma[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    blurred[p] = luma[p] * a
    weight[p] = a
  }
  blurPlane(blurred, width, height, sigma, 1)
  if (!opaque) blurPlane(weight, width, height, sigma, 1)
  for (let p = 0; p < n; p++) luma[p] = data[p * 4 + 3] ? luma[p] - blurred[p] / weight[p] : 0
  return luma
}

/** Unsharp mask on brightness only, so edges get no colour fringes. Writes into `img`. */
export function sharpen(img: Pixels, detail: Float32Array, amount: number): void {
  const { data } = img
  const gain = (amount / 100) * 1.6
  for (let p = 0; p < detail.length; p++) {
    // Capped so hard edges do not grow bright halos.
    const d = clamp(detail[p] * gain, -40, 40)
    if (d > -0.5 && d < 0.5) continue
    const i = p * 4
    data[i] += d
    data[i + 1] += d
    data[i + 2] += d
  }
}
