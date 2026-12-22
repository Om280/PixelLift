// Pure rect / mask helpers shared by the brush, the history and the display painter. No DOM.

/** Integer pixel rect, x/y inclusive, w/h in pixels. */
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b
  if (!b) return a
  const x = Math.min(a.x, b.x)
  const y = Math.min(a.y, b.y)
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }
}

/** Copy a rect of a one-byte-per-pixel buffer (row stride = width). */
export function readRect(buf: Uint8Array | Uint8ClampedArray, width: number, r: Rect): Uint8Array {
  const out = new Uint8Array(r.w * r.h)
  for (let row = 0; row < r.h; row++) {
    const start = (r.y + row) * width + r.x
    out.set(buf.subarray(start, start + r.w), row * r.w)
  }
  return out
}

export function writeRect(buf: Uint8Array | Uint8ClampedArray, width: number, r: Rect, data: Uint8Array) {
  for (let row = 0; row < r.h; row++) buf.set(data.subarray(row * r.w, (row + 1) * r.w), (r.y + row) * width + r.x)
}

/** Bounding box of the pixels where `sel` is 1 and `alpha` differs from `value`, or null. */
export function selectionRect(sel: Uint8Array, alpha: Uint8ClampedArray, width: number, height: number, value: number): Rect | null {
  let x0 = width
  let y0 = height
  let x1 = -1
  let y1 = -1
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let x = 0; x < width; x++) {
      if (sel[row + x] && alpha[row + x] !== value) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        y1 = y
      }
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 }
}

/** Set every selected pixel inside `r` to `value`. */
export function fillSelection(alpha: Uint8ClampedArray, sel: Uint8Array, width: number, r: Rect, value: number) {
  for (let y = r.y; y < r.y + r.h; y++) for (let i = y * width + r.x, end = i + r.w; i < end; i++) if (sel[i]) alpha[i] = value
}

const TINT = [235, 64, 52] // removed-area overlay colour
const TINT_OPACITY = 0.55

/**
 * Fill `display` (RGBA) inside `r` from the source RGB and the mask. With `tint`, removed pixels
 * get a translucent red overlay (composited "over" the cutout) so stray bits stand out.
 */
export function paintDisplay(display: Uint8ClampedArray, src: Uint8ClampedArray, alpha: Uint8ClampedArray, width: number, r: Rect, tint: boolean) {
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let p = y * width + r.x, end = p + r.w; p < end; p++) {
      const i = p * 4
      const a = alpha[p]
      if (!tint || a === 255) {
        display[i] = src[i]
        display[i + 1] = src[i + 1]
        display[i + 2] = src[i + 2]
        display[i + 3] = a
        continue
      }
      const fa = a / 255
      const o = TINT_OPACITY * (1 - fa)
      const outA = o + fa * (1 - o)
      const k = (fa * (1 - o)) / outA
      const t = o / outA
      display[i] = TINT[0] * t + src[i] * k
      display[i + 1] = TINT[1] * t + src[i + 1] * k
      display[i + 2] = TINT[2] * t + src[i + 2] * k
      display[i + 3] = outA * 255
    }
  }
}
