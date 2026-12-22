import { describe, expect, it } from 'vitest'
import {
  DEFAULT_FEATHER,
  DEFAULT_TOLERANCE,
  analyzeBackground,
  applyCutout,
  magicWand,
  removeSolidBackground,
} from './index'
import type { RGB } from './types'

type Painter = (x: number, y: number) => RGB | null

/** Builds an RGBA image: `bg(x, y)` everywhere, overridden where `fg` returns a colour. */
function image(w: number, h: number, bg: Painter, fg: Painter = () => null): ImageData {
  const data = new Uint8ClampedArray(w * h * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = fg(x, y) ?? bg(x, y)!
      const p = (y * w + x) * 4
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 255
    }
  }
  return { data, width: w, height: h, colorSpace: 'srgb' } as ImageData
}

// Deterministic noise so tests never flake.
function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32)
}

const solid = (c: RGB): Painter => () => c
const rect = (x0: number, y0: number, x1: number, y1: number, c: RGB): Painter =>
  (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? c : null)
const opts = { tolerance: DEFAULT_TOLERANCE, feather: 0 }
const at = (a: Uint8ClampedArray | Uint8Array, w: number, x: number, y: number) => a[y * w + x]

describe('analyzeBackground', () => {
  it('recognises a solid white backdrop', () => {
    const a = analyzeBackground(image(120, 90, solid([255, 255, 255]), rect(40, 30, 80, 60, [200, 30, 40])))
    expect(a.simple).toBe(true)
    expect(a.reason).toBe('Solid white backdrop')
    expect(a.bgColor).toEqual([255, 255, 255])
    expect(a.confidence).toBeGreaterThan(0.9)
  })

  it('flags a busy, noisy background', () => {
    const r = rng(7)
    const a = analyzeBackground(image(120, 90, () => [r() * 255, r() * 255, r() * 255]))
    expect(a.simple).toBe(false)
    expect(a.reason).toMatch(/AI recommended/)
    expect(a.confidence).toBeLessThan(0.3)
  })

  it('treats an already transparent border as simple', () => {
    const img = image(40, 30, solid([0, 0, 0]))
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 0
    expect(analyzeBackground(img)).toMatchObject({ simple: true, reason: 'Background is already transparent' })
  })
})

describe('removeSolidBackground', () => {
  it('cuts a coloured shape cleanly from white', () => {
    const img = image(120, 90, solid([255, 255, 255]), rect(40, 30, 80, 60, [200, 30, 40]))
    const res = removeSolidBackground(img, opts)
    expect(res.trustworthy).toBe(true)
    expect(res.removedFraction).toBeCloseTo(1 - (40 * 30) / (120 * 90), 2)
    expect(at(res.alpha, 120, 0, 0)).toBe(0)
    expect(at(res.alpha, 120, 60, 45)).toBe(255)
    expect(at(res.alpha, 120, 40, 30)).toBe(255)
    expect(at(res.alpha, 120, 39, 30)).toBe(0)
  })

  it('stays trustworthy at a high tolerance', () => {
    const img = image(120, 90, solid([255, 255, 255]), rect(40, 30, 80, 60, [200, 30, 40]))
    expect(removeSolidBackground(img, { tolerance: 90, feather: 0 }).trustworthy).toBe(true)
  })

  it('removes a noisy green screen', () => {
    const r = rng(3)
    const n = () => (r() - 0.5) * 10
    const img = image(160, 120, () => [n(), 177 + n(), 64 + n()], (x, y) =>
      (x - 80) ** 2 + (y - 60) ** 2 < 35 ** 2 ? [224, 172, 140] : null)
    expect(analyzeBackground(img).reason).toBe('Green screen backdrop')
    const res = removeSolidBackground(img, opts)
    expect(res.trustworthy).toBe(true)
    expect(at(res.alpha, 160, 80, 60)).toBe(255)
    expect(at(res.alpha, 160, 5, 5)).toBe(0)
    expect(at(res.alpha, 160, 155, 115)).toBe(0)
  })

  it('removes a studio-sweep gradient with a vignette', () => {
    const W = 200, H = 150
    const sweep: Painter = (x, y) => {
      const v = 250 - (y / H) * 70 - (((x - W / 2) / W) ** 2 + ((y - H / 2) / H) ** 2) * 40
      return [v, v, v + 3]
    }
    const img = image(W, H, sweep, rect(70, 40, 130, 120, [40, 70, 180]))
    const a = analyzeBackground(img)
    expect(a.simple).toBe(true)
    expect(a.reason).toMatch(/gradient/)
    const res = removeSolidBackground(img, opts)
    expect(res.trustworthy).toBe(true)
    expect(res.removedFraction).toBeCloseTo(1 - (60 * 80) / (W * H), 2)
    for (const [x, y] of [[0, 0], [199, 0], [0, 149], [199, 149], [100, 10], [100, 140]]) {
      expect(at(res.alpha, W, x, y)).toBe(0)
    }
  })

  it('does not trust a white subject on a white backdrop', () => {
    // Off-white disc whose shading only darkens on one side: the fill eats the lit side.
    const img = image(160, 120, solid([255, 255, 255]), (x, y) => {
      if ((x - 80) ** 2 + (y - 60) ** 2 >= 45 ** 2) return null
      const v = 250 - Math.max(0, x - 80) * 0.9
      return [v, v, v]
    })
    expect(removeSolidBackground(img, opts).trustworthy).toBe(false)
  })

  it('does not trust a result that removes almost everything', () => {
    const img = image(100, 100, solid([255, 255, 255]), rect(50, 50, 52, 52, [0, 0, 0]))
    expect(removeSolidBackground(img, opts).trustworthy).toBe(false)
  })

  it('removes an enclosed background pocket (ring)', () => {
    const img = image(120, 120, solid([250, 250, 250]), (x, y) => {
      const r = Math.hypot(x - 60, y - 60)
      return r < 40 && r > 20 ? [30, 60, 160] : null
    })
    const res = removeSolidBackground(img, opts)
    expect(res.trustworthy).toBe(true)
    expect(at(res.alpha, 120, 60, 60)).toBe(0) // hole
    expect(at(res.alpha, 120, 60, 30)).toBe(255) // ring
    expect(at(res.alpha, 120, 2, 2)).toBe(0)
  })

  it('produces soft, feathered edges', () => {
    const img = image(120, 90, solid([255, 255, 255]), rect(40, 30, 80, 60, [200, 30, 40]))
    const res = removeSolidBackground(img, { tolerance: DEFAULT_TOLERANCE, feather: DEFAULT_FEATHER })
    const edge = at(res.alpha, 120, 40, 45)
    expect(edge).toBeGreaterThan(0)
    expect(edge).toBeLessThan(255)
    expect(at(res.alpha, 120, 60, 45)).toBe(255)
  })

  it('honours an explicit bgColor', () => {
    const img = image(60, 60, solid([10, 10, 10]), rect(20, 20, 40, 40, [240, 240, 240]))
    const res = removeSolidBackground(img, { ...opts, bgColor: [10, 10, 10] })
    expect(at(res.alpha, 60, 0, 0)).toBe(0)
    expect(at(res.alpha, 60, 30, 30)).toBe(255)
  })

  it('keeps mask size invariants, including tiny images', () => {
    for (const [w, h] of [[1, 1], [3, 7], [7, 3], [33, 17]]) {
      const img = image(w, h, solid([255, 255, 255]))
      const res = removeSolidBackground(img, opts)
      expect(res.alpha.length).toBe(w * h)
      expect(res.removedFraction).toBeGreaterThanOrEqual(0)
      expect(res.removedFraction).toBeLessThanOrEqual(1)
      expect(magicWand(img, 0, 0, { tolerance: 10, contiguous: true }).length).toBe(w * h)
    }
  })
})

describe('magicWand', () => {
  const img = image(100, 50, solid([255, 255, 255]), (x, y) =>
    rect(10, 10, 30, 30, [220, 20, 20])(x, y) ?? rect(60, 10, 80, 30, [225, 25, 22])(x, y))

  it('selects only the connected region when contiguous', () => {
    const sel = magicWand(img, 15, 15, { tolerance: 20, contiguous: true })
    expect(sel.reduce((s, v) => s + v, 0)).toBe(400)
    expect(at(sel, 100, 70, 20)).toBe(0)
  })

  it('selects every similar pixel when global', () => {
    const sel = magicWand(img, 15, 15, { tolerance: 20, contiguous: false })
    expect(sel.reduce((s, v) => s + v, 0)).toBe(800)
    expect(at(sel, 100, 70, 20)).toBe(1)
    expect(at(sel, 100, 0, 0)).toBe(0)
  })

  it('returns an empty selection for an out-of-bounds seed', () => {
    expect(magicWand(img, -1, 5, { tolerance: 20, contiguous: true }).every((v) => v === 0)).toBe(true)
  })
})

describe('applyCutout', () => {
  it('applies the mask and unmixes a white halo', () => {
    // Edge pixel: 50 % red over white.
    const img = image(3, 1, solid([255, 255, 255]), (x) => (x === 1 ? [255, 128, 128] : x === 2 ? [255, 0, 0] : null))
    const alpha = new Uint8ClampedArray([0, 128, 255])
    const out = applyCutout(img, alpha, [255, 255, 255])
    const [r, g, b, a] = out.data.slice(4, 8)
    expect([r, a]).toEqual([255, 128])
    expect(Math.max(g, b)).toBeLessThanOrEqual(3) // 128/255 is not exactly half
    expect(out.data[3]).toBe(0)
    expect(Array.from(out.data.slice(8, 12))).toEqual([255, 0, 0, 255])
    expect(img.data[7]).toBe(255) // input untouched
  })

  it('leaves colours alone without a bgColor', () => {
    const img = image(1, 1, solid([255, 128, 128]))
    expect(Array.from(applyCutout(img, new Uint8ClampedArray([128])).data)).toEqual([255, 128, 128, 128])
  })

  it('rejects a mask of the wrong size', () => {
    expect(() => applyCutout(image(2, 2, solid([0, 0, 0])), new Uint8ClampedArray(3))).toThrow()
  })
})

describe('performance', () => {
  it('analyses and removes a 12 MP image', () => {
    const W = 4000, H = 3000
    const img = image(W, H, (_x, y) => {
      const v = 250 - (y / H) * 40
      return [v, v, v]
    }, rect(1200, 800, 2800, 2600, [180, 60, 40]))
    const t0 = performance.now()
    const a = analyzeBackground(img)
    const res = removeSolidBackground(img, { tolerance: DEFAULT_TOLERANCE, feather: DEFAULT_FEATHER })
    const ms = performance.now() - t0
    console.log(`12 MP analyse + remove: ${ms.toFixed(0)} ms`)
    expect(a.simple).toBe(true)
    expect(res.trustworthy).toBe(true)
    expect(ms).toBeLessThan(5000) // generous for slow CI; see console for the real figure
  }, 30000)
})
