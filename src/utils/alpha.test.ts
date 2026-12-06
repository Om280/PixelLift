import { describe, expect, it } from 'vitest'
import { alphaAsGrey, bleedTransparentRgb, hasTransparency, mergeAlpha, rgbToRgba } from './alpha'

/** w×h RGBA image; `paint(x, y)` returns [r,g,b,a]. */
function img(w: number, h: number, paint: (x: number, y: number) => number[]) {
  const d = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(paint(x, y), (y * w + x) * 4)
  return d
}
const px = (d: Uint8ClampedArray, w: number, x: number, y: number) => [...d.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]

// Nearest-neighbour stand-in for the model, enough to check channel plumbing.
function fakeUpscale(rgba: Uint8ClampedArray, w: number, h: number, s: number) {
  return img(w * s, h * s, (x, y) => px(rgba, w, Math.floor(x / s), Math.floor(y / s)))
}

describe('hasTransparency', () => {
  it('detects any non-opaque pixel', () => {
    expect(hasTransparency(img(2, 2, () => [1, 2, 3, 255]))).toBe(false)
    expect(hasTransparency(img(2, 2, (x) => [1, 2, 3, x ? 254 : 255]))).toBe(true)
  })
})

describe('bleedTransparentRgb', () => {
  it('fills transparent pixels with nearby subject colour and makes the image opaque', () => {
    // Green 2×2 subject in the middle of a 6×6 transparent (black RGB) image.
    const src = img(6, 6, (x, y) => (x >= 2 && x < 4 && y >= 2 && y < 4 ? [20, 200, 80, 255] : [0, 0, 0, 0]))
    const out = bleedTransparentRgb(src, 6, 6)
    expect(hasTransparency(out)).toBe(false)
    expect(px(out, 6, 0, 0)).toEqual([20, 200, 80, 255])
    expect(px(out, 6, 5, 3)).toEqual([20, 200, 80, 255])
    // Source untouched.
    expect(px(src, 6, 0, 0)).toEqual([0, 0, 0, 0])
  })

  it('keeps RGB of semi-transparent edge pixels', () => {
    const src = img(3, 1, (x) => (x === 0 ? [200, 10, 10, 128] : [0, 0, 0, 0]))
    expect(px(bleedTransparentRgb(src, 3, 1), 3, 2, 0)).toEqual([200, 10, 10, 255])
  })

  it('does not wrap across rows', () => {
    // Opaque pixel at the end of row 0 must not be the source for the start of row 1 directly.
    const src = img(3, 2, (x, y) => (x === 2 && y === 0 ? [9, 9, 9, 255] : [0, 0, 0, 0]))
    const out = bleedTransparentRgb(src, 3, 2)
    expect(px(out, 3, 0, 1)).toEqual([9, 9, 9, 255]) // reached via a legal path
  })

  it('handles fully transparent images', () => {
    const out = bleedTransparentRgb(img(2, 2, () => [0, 0, 0, 0]), 2, 2)
    expect(px(out, 2, 1, 1)).toEqual([128, 128, 128, 255])
  })
})

describe('transparent upscale pipeline', () => {
  it('preserves transparent pixels and leaves no dark fringe on cutout edges', () => {
    const w = 8
    const h = 8
    // Orange disc with a soft 50% edge ring on a transparent background.
    const src = img(w, h, (x, y) => {
      const r = Math.hypot(x - 3.5, y - 3.5)
      return r < 2 ? [230, 120, 40, 255] : r < 3 ? [230, 120, 40, 128] : [0, 0, 0, 0]
    })
    const s = 2
    const rgb = fakeUpscale(bleedTransparentRgb(src, w, h), w, h, s)
    const alpha = fakeUpscale(alphaAsGrey(src), w, h, s)
    const out = mergeAlpha(rgb, alpha)

    expect(px(out, w * s, 0, 0)[3]).toBe(0) // corner stays transparent
    expect(px(out, w * s, 7, 7)).toEqual([230, 120, 40, 255]) // centre opaque & untouched
    // Every visible pixel keeps the subject colour: no black/white matte bleeding in.
    for (let i = 0; i < out.length; i += 4) {
      if (out[i + 3] > 0) expect([out[i], out[i + 1], out[i + 2]]).toEqual([230, 120, 40])
    }
  })

  it('mergeAlpha rejects mismatched sizes', () => {
    expect(() => mergeAlpha(new Uint8ClampedArray(8), new Uint8ClampedArray(4))).toThrow()
  })
})

describe('rgbToRgba', () => {
  it('expands, rounds and clamps model output', () => {
    expect([...rgbToRgba(new Float32Array([-5, 127.6, 300]), 1)]).toEqual([0, 128, 255, 255])
  })
  it('validates length', () => {
    expect(() => rgbToRgba([1, 2], 1)).toThrow(/Expected 3/)
  })
})
