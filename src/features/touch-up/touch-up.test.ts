import { describe, expect, it } from 'vitest'
import { Stroke, falloff } from './brush'
import { MaskHistory } from './mask-history'
import { fillSelection, paintDisplay, readRect, selectionRect, unionRect } from './mask-ops'
import { fitScale, imageToScreen, screenToImage, zoomPanAt } from './view'

const mask = (w: number, h: number, v: number) => new Uint8ClampedArray(w * h).fill(v)

describe('falloff', () => {
  it('hard brush is solid to the edge with a 1px antialiased rim', () => {
    expect(falloff(0, 10, 1)).toBe(1)
    expect(falloff(8.9, 10, 1)).toBe(1)
    expect(falloff(9.5, 10, 1)).toBeCloseTo(0.5)
    expect(falloff(10, 10, 1)).toBe(0)
  })
  it('soft brush fades from the centre and is monotonic', () => {
    expect(falloff(0, 10, 0)).toBe(1)
    expect(falloff(5, 10, 0)).toBeCloseTo(0.5)
    let prev = 1
    for (let d = 0; d <= 10; d += 0.5) {
      const c = falloff(d, 10, 0.3)
      expect(c).toBeLessThanOrEqual(prev)
      prev = c
    }
  })
  it('higher hardness covers at least as much at every distance', () => {
    for (let d = 0; d < 10; d += 0.7) expect(falloff(d, 10, 0.8)).toBeGreaterThanOrEqual(falloff(d, 10, 0.2))
  })
})

describe('Stroke', () => {
  it('a fast stroke leaves no gaps along its path', () => {
    const W = 200, H = 20
    const alpha = mask(W, H, 255)
    const committed = alpha.slice()
    const s = new Stroke(W, H)
    s.segment(alpha, committed, 5, 10, 195, 10, 3, 1, 'erase') // one long move, as from a fast flick
    for (let x = 5; x < 195; x++) expect(alpha[10 * W + x]).toBe(0)
  })
  it('erase clamps at 0 and restore clamps at 255, with no build-up from overlapping segments', () => {
    const W = 40, H = 40
    const alpha = mask(W, H, 200)
    const committed = alpha.slice()
    const s = new Stroke(W, H)
    for (let i = 0; i < 5; i++) s.segment(alpha, committed, 20, 20, 21, 20, 6, 0.2, 'erase', 0.5)
    const c = 20 * W + 20
    expect(alpha[c]).toBe(100) // 200 * (1 - 0.5), not compounded five times
    for (let i = 0; i < 5; i++) s.segment(alpha, committed, 20, 20, 21, 20, 6, 1, 'erase')
    expect(alpha[c]).toBe(0)
    s.end()
    committed.set(alpha)
    s.segment(alpha, committed, 20, 20, 20, 20, 6, 1, 'restore')
    expect(alpha[c]).toBe(255)
  })
  it('dirty rect covers the capsule and is clamped to the image', () => {
    const W = 50, H = 50
    const alpha = mask(W, H, 255)
    const s = new Stroke(W, H)
    expect(s.segment(alpha, alpha.slice(), 10, 10, 20, 15, 4, 1, 'erase')).toEqual({ x: 6, y: 6, w: 18, h: 13 })
    expect(s.segment(alpha, alpha.slice(), 2, 48, 2, 48, 5, 1, 'erase')).toEqual({ x: 0, y: 43, w: 7, h: 7 })
    expect(s.segment(alpha, alpha.slice(), -30, -30, -20, -20, 5, 1, 'erase')).toBeNull()
    expect(s.rect).toEqual({ x: 0, y: 6, w: 24, h: 44 })
    // Nothing outside the reported rects changed.
    expect(alpha[40]).toBe(255)
  })
  it('end() clears coverage; cancel() reverts the stroke', () => {
    const W = 30, H = 30
    const alpha = mask(W, H, 255)
    const committed = alpha.slice()
    const s = new Stroke(W, H)
    s.segment(alpha, committed, 15, 15, 15, 15, 5, 1, 'erase')
    const r = s.end()!
    expect(r).toBeTruthy()
    expect(s.cov.every((v) => v === 0)).toBe(true)
    s.segment(alpha, committed, 15, 15, 15, 15, 5, 1, 'erase')
    s.cancel(alpha, committed)
    expect(alpha.every((v) => v === 255)).toBe(true)
  })
})

describe('MaskHistory', () => {
  const W = 10, H = 10
  function edit(h: MaskHistory, alpha: Uint8ClampedArray, x: number, v: number) {
    const rect = { x, y: 0, w: 1, h: 1 }
    h.push(rect, readRect(alpha, W, rect))
    alpha[x] = v
  }

  it('undo and redo round-trip and update every target', () => {
    const alpha = mask(W, H, 255)
    const committed = alpha.slice()
    const h = new MaskHistory(W)
    edit(h, alpha, 0, 10)
    edit(h, alpha, 1, 20)
    committed.set(alpha)
    expect(h.undo(alpha, committed)).toEqual({ x: 1, y: 0, w: 1, h: 1 })
    expect([alpha[1], committed[1]]).toEqual([255, 255])
    h.undo(alpha, committed)
    expect(alpha[0]).toBe(255)
    expect(h.canUndo).toBe(false)
    expect(h.undo(alpha)).toBeNull()
    h.redo(alpha, committed)
    h.redo(alpha, committed)
    expect([alpha[0], alpha[1], committed[1]]).toEqual([10, 20, 20])
    expect(h.canRedo).toBe(false)
  })
  it('a new step clears redo', () => {
    const alpha = mask(W, H, 255)
    const h = new MaskHistory(W)
    edit(h, alpha, 0, 10)
    edit(h, alpha, 1, 20)
    h.undo(alpha)
    expect(h.canRedo).toBe(true)
    edit(h, alpha, 2, 30)
    expect(h.canRedo).toBe(false)
    expect(h.size).toBe(2)
    expect(h.bytes).toBe(2)
  })
  it('the byte cap drops the oldest steps but keeps the newest', () => {
    const alpha = mask(W, H, 255)
    const h = new MaskHistory(W, 3)
    for (let x = 0; x < 5; x++) edit(h, alpha, x, x)
    expect(h.size).toBe(3)
    expect(h.bytes).toBe(3)
    while (h.canUndo) h.undo(alpha)
    expect(Array.from(alpha.subarray(0, 5))).toEqual([0, 1, 255, 255, 255]) // steps 0 and 1 were dropped
    const big = new MaskHistory(W, 1)
    big.push({ x: 0, y: 0, w: 5, h: 2 }, new Uint8Array(10))
    expect(big.size).toBe(1)
  })
})

describe('mask ops', () => {
  it('selection rect and fill only touch selected pixels that change', () => {
    const W = 6, H = 4
    const alpha = mask(W, H, 255)
    const sel = new Uint8Array(W * H)
    sel[1 * W + 2] = sel[2 * W + 4] = sel[3 * W + 0] = 1
    alpha[3 * W + 0] = 0 // already erased: excluded from the rect
    const r = selectionRect(sel, alpha, W, H, 0)!
    expect(r).toEqual({ x: 2, y: 1, w: 3, h: 2 })
    fillSelection(alpha, sel, W, r, 0)
    expect(alpha.filter((v) => v === 0).length).toBe(3)
    expect(selectionRect(sel, alpha, W, H, 0)).toBeNull()
  })
  it('paintDisplay copies RGB + alpha, and tints removed pixels when asked', () => {
    const src = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 255])
    const alpha = new Uint8ClampedArray([255, 0])
    const out = new Uint8ClampedArray(8)
    paintDisplay(out, src, alpha, 2, { x: 0, y: 0, w: 2, h: 1 }, false)
    expect(Array.from(out)).toEqual([10, 20, 30, 255, 40, 50, 60, 0])
    paintDisplay(out, src, alpha, 2, { x: 0, y: 0, w: 2, h: 1 }, true)
    expect(Array.from(out.subarray(0, 4))).toEqual([10, 20, 30, 255])
    expect(out[7]).toBeGreaterThan(100)
    expect(out[4]).toBeGreaterThan(out[5])
  })
  it('unionRect', () => {
    expect(unionRect(null, null)).toBeNull()
    expect(unionRect({ x: 0, y: 0, w: 2, h: 2 }, { x: 5, y: 1, w: 1, h: 4 })).toEqual({ x: 0, y: 0, w: 6, h: 5 })
  })
})

describe('view mapping', () => {
  const box = { left: 100, top: 50, width: 400, height: 200 } // a 2000×1000 image at 0.2×
  it('maps screen ↔ image both ways at any scale', () => {
    expect(screenToImage(100, 50, box, 2000, 1000)).toEqual([0, 0])
    expect(screenToImage(500, 250, box, 2000, 1000)).toEqual([2000, 1000])
    const zoomed = { left: -3000, top: -1200, width: 16000, height: 8000 } // 8×
    const [x, y] = screenToImage(321.5, 77.25, zoomed, 2000, 1000)
    expect(imageToScreen(x, y, zoomed, 2000, 1000)).toEqual([321.5, 77.25])
    expect(x).toBeCloseTo(415.1875)
  })
  it('fit scale and zoom anchoring keep the point under the cursor fixed', () => {
    expect(fitScale(848, 448, 2000, 1000, 48)).toBe(0.4)
    expect(fitScale(0, 0, 10, 10, 48)).toBe(0)
    const [px, py] = zoomPanAt(1, 3, 10, -20, 100, 50)
    // Image point under (100, 50) before: (100 - 10) / 1; after: (100 - px) / 3.
    expect((100 - px) / 3).toBeCloseTo(90)
    expect((50 - py) / 3).toBeCloseTo(70)
  })
})
