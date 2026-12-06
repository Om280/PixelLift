// Pure RGBA helpers for running RGB-only super-resolution on transparent images.

/** True if any pixel is not fully opaque. */
export function hasTransparency(rgba: Uint8ClampedArray): boolean {
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return true
  return false
}

/**
 * Returns an opaque copy whose fully transparent pixels take the colour of the nearest
 * visible pixel (multi-source BFS). Transparent pixels decode as black RGB; feeding that to
 * the upscaler would bleed dark halos into cutout edges.
 */
export function bleedTransparentRgb(rgba: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length); out.set(rgba)
  const n = width * height
  const filled = new Uint8Array(n)
  const queue = new Int32Array(n)
  let head = 0
  let tail = 0
  for (let p = 0; p < n; p++) {
    if (rgba[p * 4 + 3] > 0) {
      filled[p] = 1
      queue[tail++] = p
    }
  }
  if (tail === 0) {
    // Fully transparent image: nothing to bleed, use neutral grey.
    for (let p = 0; p < n; p++) out.set([128, 128, 128, 255], p * 4)
    return out
  }
  while (head < tail) {
    const p = queue[head++]
    const x = p % width
    const neighbours = [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]
    for (const q of neighbours) {
      if (q < 0 || q >= n || filled[q]) continue
      filled[q] = 1
      out[q * 4] = out[p * 4]
      out[q * 4 + 1] = out[p * 4 + 1]
      out[q * 4 + 2] = out[p * 4 + 2]
      queue[tail++] = q
    }
  }
  for (let i = 3; i < out.length; i += 4) out[i] = 255
  return out
}

/** Takes the single alpha channel out as a grey, opaque RGBA image (so it can be resized on a canvas). */
export function alphaAsGrey(rgba: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.length)
  for (let i = 0; i < rgba.length; i += 4) {
    const a = rgba[i + 3]
    out[i] = out[i + 1] = out[i + 2] = a
    out[i + 3] = 255
  }
  return out
}

/** Combines RGB from `rgb` (RGBA layout, alpha ignored) with alpha taken from the red channel of `grey`. */
export function mergeAlpha(rgb: Uint8ClampedArray, grey: Uint8ClampedArray): Uint8ClampedArray<ArrayBuffer> {
  if (rgb.length !== grey.length) throw new Error('RGB and alpha sizes differ')
  const out = new Uint8ClampedArray(rgb.length); out.set(rgb)
  for (let i = 3; i < out.length; i += 4) out[i] = grey[i - 3]
  return out
}

/** Expands a packed RGB buffer (e.g. a model tensor) to RGBA, clamping and rounding values. */
export function rgbToRgba(rgb: ArrayLike<number>, pixels: number): Uint8ClampedArray<ArrayBuffer> {
  if (rgb.length !== pixels * 3) throw new Error(`Expected ${pixels * 3} RGB values, got ${rgb.length}`)
  const out = new Uint8ClampedArray(pixels * 4)
  for (let p = 0, j = 0; p < pixels; p++, j += 3) {
    out[p * 4] = rgb[j] // Uint8ClampedArray rounds and clamps on assignment
    out[p * 4 + 1] = rgb[j + 1]
    out[p * 4 + 2] = rgb[j + 2]
    out[p * 4 + 3] = 255
  }
  return out
}
