// Soft-brush stroke math over an alpha mask. Pure typed-array code, no DOM.
import { unionRect, type Rect } from './mask-ops'

export type BrushMode = 'erase' | 'restore'

/**
 * Coverage (0–1) at distance `d` from the brush centre. Solid inside `radius * hardness`, then a
 * smoothstep down to 0 at `radius`; the soft band is never narrower than 1px so hard edges are
 * antialiased.
 */
export function falloff(d: number, radius: number, hardness: number): number {
  if (d >= radius) return 0
  const soft = Math.min(radius, Math.max(1, radius * (1 - hardness)))
  const inner = radius - soft
  if (d <= inner) return 1
  const t = (radius - d) / soft
  return t * t * (3 - 2 * t)
}

/** Distance from (px, py) to the segment (x0, y0)–(x1, y1). */
export function distToSegment(px: number, py: number, x0: number, y0: number, x1: number, y1: number): number {
  const dx = x1 - x0
  const dy = y1 - y0
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / len2)) : 0
  const ex = px - (x0 + t * dx)
  const ey = py - (y0 + t * dy)
  return Math.sqrt(ex * ex + ey * ey) // not Math.hypot: this runs per pixel and hypot is much slower
}

/**
 * One brush stroke. Each pointer segment is painted as a capsule (the brush swept along the line),
 * so fast strokes have no gaps. Coverage accumulates with max() against the alpha the stroke
 * started from (`committed`), so overlapping segments don't build up into blotches.
 */
export class Stroke {
  readonly width: number
  readonly height: number
  /** Per-pixel coverage of the current stroke, 0–255. Cleared inside `rect` by `end()`. */
  readonly cov: Uint8Array
  /** Bounding box of everything painted so far in this stroke. */
  rect: Rect | null = null

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
    this.cov = new Uint8Array(width * height)
  }

  /**
   * Paint the segment p0→p1 (image px; pixel centres sit at +0.5). `committed` is the mask as it
   * was before this stroke and is not modified. Returns the dirty rect, or null if off-image.
   */
  segment(
    alpha: Uint8ClampedArray,
    committed: Uint8ClampedArray,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    hardness: number,
    mode: BrushMode,
    strength = 1,
  ): Rect | null {
    const { width, height, cov } = this
    const left = Math.max(0, Math.floor(Math.min(x0, x1) - radius))
    const top = Math.max(0, Math.floor(Math.min(y0, y1) - radius))
    const right = Math.min(width, Math.ceil(Math.max(x0, x1) + radius))
    const bottom = Math.min(height, Math.ceil(Math.max(y0, y1) + radius))
    if (left >= right || top >= bottom) return null
    const scale = 255 * Math.max(0, Math.min(1, strength))
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const c = Math.round(falloff(distToSegment(x + 0.5, y + 0.5, x0, y0, x1, y1), radius, hardness) * scale)
        const i = y * width + x
        if (c <= cov[i]) continue
        cov[i] = c
        const base = committed[i]
        alpha[i] = mode === 'erase' ? Math.round((base * (255 - c)) / 255) : Math.round(base + ((255 - base) * c) / 255)
      }
    }
    const r = { x: left, y: top, w: right - left, h: bottom - top }
    this.rect = unionRect(this.rect, r)
    return r
  }

  /** Finish the stroke: clear coverage and return the painted rect (null if nothing was painted). */
  end(): Rect | null {
    const r = this.rect
    if (r) for (let y = r.y; y < r.y + r.h; y++) this.cov.fill(0, y * this.width + r.x, y * this.width + r.x + r.w)
    this.rect = null
    return r
  }

  /** Abort the stroke: put `committed` back into `alpha` and return the rect to repaint. */
  cancel(alpha: Uint8ClampedArray, committed: Uint8ClampedArray): Rect | null {
    const r = this.end()
    if (r) for (let y = r.y; y < r.y + r.h; y++) alpha.set(committed.subarray(y * this.width + r.x, y * this.width + r.x + r.w), y * this.width + r.x)
    return r
  }
}
