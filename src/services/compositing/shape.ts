import { blurPlane } from './blur'
import type { Pixels } from './color'
import type { Scene } from './types'

export type Pt = { x: number; y: number }

/** Corners of the subject image in canvas fractions: TL, TR, BR, BL before rotation. Flipping does not move them. */
export function subjectCorners(scene: Scene, subjectW: number, subjectH: number): [Pt, Pt, Pt, Pt] {
  const { x, y, scale, rotation } = scene.subject
  const hw = (scale * scene.width) / 2
  const hh = (hw * subjectH) / subjectW
  const cos = Math.cos((rotation * Math.PI) / 180)
  const sin = Math.sin((rotation * Math.PI) / 180)
  const corner = (dx: number, dy: number): Pt => ({
    x: x + (dx * cos - dy * sin) / scene.width,
    y: y + (dx * sin + dy * cos) / scene.height,
  })
  return [corner(-hw, -hh), corner(hw, -hh), corner(hw, hh), corner(-hw, hh)]
}

/** True when `p` (canvas fractions) is inside the subject's rotated box. */
export function hitSubject(scene: Scene, subjectW: number, subjectH: number, p: Pt): boolean {
  const { x, y, scale, rotation } = scene.subject
  const hw = (scale * scene.width) / 2
  const hh = (hw * subjectH) / subjectW
  const dx = (p.x - x) * scene.width
  const dy = (p.y - y) * scene.height
  const cos = Math.cos((rotation * Math.PI) / 180)
  const sin = Math.sin((rotation * Math.PI) / 180)
  return Math.abs(dx * cos + dy * sin) <= hw && Math.abs(dy * cos - dx * sin) <= hh
}

/** Tight bounds of pixels with alpha > 8, or null when there are none. */
export function opaqueBounds(img: Pixels): { x: number; y: number; width: number; height: number } | null {
  const { data, width, height } = img
  let x0 = width
  let x1 = -1
  let y0 = -1
  let y1 = -1
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue
      if (y0 < 0) y0 = y
      y1 = y
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
  return x1 < 0 ? null : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 }
}

/** True when the photo ended before the subject did, so its feet are unknown. `b` is the visible box in fractions. A trimmed cutout touches every side and does not count. */
export function cutOffBelow(b: { x: number; y: number; width: number; height: number }): boolean {
  const near = 0.008
  const bottom = b.y + b.height > 1 - near
  return bottom && !(b.y < near && b.x < near && b.x + b.width > 1 - near)
}

/** Distance in pixels from each pixel to the shape (alpha of at least half), 0 inside. Exact Euclidean (Felzenszwalb). */
export function distanceOutside(alpha: Float32Array, width: number, height: number): Float32Array {
  const d = new Float32Array(alpha.length)
  for (let i = 0; i < d.length; i++) d[i] = alpha[i] < 0.5 ? 1e12 : 0
  const size = Math.max(width, height)
  const line = new Float64Array(size)
  const v = new Int32Array(size)
  const z = new Float64Array(size + 1)
  const pass = (start: number, step: number, len: number) => {
    for (let i = 0; i < len; i++) line[i] = d[start + i * step]
    let k = 0
    v[0] = 0
    z[0] = -Infinity
    z[1] = Infinity
    for (let q = 1; q < len; q++) {
      let s: number
      do {
        const r = v[k]
        s = (line[q] - line[r] + q * q - r * r) / (q - r) / 2
      } while (s <= z[k] && --k >= 0)
      v[++k] = q
      z[k] = s
      z[k + 1] = Infinity
    }
    for (let q = 0, j = 0; q < len; q++) {
      while (z[j + 1] < q) j++
      d[start + q * step] = line[v[j]] + (q - v[j]) ** 2
    }
  }
  for (let x = 0; x < width; x++) pass(x, width, height)
  for (let y = 0; y < height; y++) pass(y * width, 1, width)
  for (let i = 0; i < d.length; i++) d[i] = Math.sqrt(d[i])
  return d
}

/** How close each pixel is to the subject's edge, seen from inside: 1 at the edge, 0 deeper in. Image borders are not an edge. */
export function rimMask(alpha: Float32Array, width: number, height: number, sigma: number): Float32Array {
  const rim = alpha.slice()
  blurPlane(rim, width, height, sigma)
  for (let p = 0; p < rim.length; p++) rim[p] = Math.min(1, (1 - rim[p]) * 1.8) ** 1.5
  return rim
}
