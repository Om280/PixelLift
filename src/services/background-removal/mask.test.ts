import { describe, expect, it } from 'vitest'
import { isUsableMask, maskToRgba } from './mask'

const half = Float32Array.from({ length: 1000 }, (_, i) => (i < 500 ? 1 : 0))

describe('isUsableMask', () => {
  it('accepts a normal mask', () => expect(isUsableMask(half)).toBe(true))
  it('rejects NaN, even a single one', () => {
    const m = half.slice()
    m[999] = NaN
    expect(isUsableMask(m)).toBe(false)
  })
  it('rejects empty, faint and full masks', () => {
    expect(isUsableMask(new Float32Array(0))).toBe(false)
    expect(isUsableMask(new Float32Array(1000))).toBe(false)
    expect(isUsableMask(new Float32Array(1000).fill(0.3))).toBe(false)
    expect(isUsableMask(new Float32Array(1000).fill(1))).toBe(false)
  })
})

describe('maskToRgba', () => {
  it('is white with contrast-adjusted alpha: haze goes, near-solid becomes solid, the edge stays centred', () => {
    const px = maskToRgba([0, 0.1, 0.5, 0.9, 1])
    const alpha = [0, 1, 2, 3, 4].map((i) => px[i * 4 + 3])
    expect([alpha[0], alpha[1], alpha[3], alpha[4]]).toEqual([0, 0, 255, 255])
    expect(alpha[2]).toBeGreaterThan(125)
    expect(alpha[2]).toBeLessThan(130)
    expect([...px.slice(0, 3)]).toEqual([255, 255, 255])
  })
  it('clamps values slightly outside 0–1', () => expect([...maskToRgba([-0.01, 1.01])].filter((_, i) => i % 4 === 3)).toEqual([0, 255]))
})
