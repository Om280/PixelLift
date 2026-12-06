import { describe, expect, it } from 'vitest'
import { checkScale, MAX_OUTPUT_PIXELS, outputDims } from './upscale-limits'

describe('outputDims', () => {
  it('multiplies both sides', () => {
    expect(outputDims(1000, 1000, 2)).toEqual({ width: 2000, height: 2000 })
    expect(outputDims(1000, 1000, 4)).toEqual({ width: 4000, height: 4000 })
    expect(outputDims(333, 250, 3)).toEqual({ width: 999, height: 750 })
  })
})

describe('checkScale', () => {
  it('allows small outputs without warning', () => {
    expect(checkScale(500, 500, 4)).toEqual({ ok: true, warn: false })
  })
  it('warns for large outputs', () => {
    expect(checkScale(1500, 1500, 2)).toEqual({ ok: true, warn: true })
  })
  it('allows exactly the limit and blocks above it', () => {
    expect(checkScale(1024, 1024, 4).ok).toBe(true) // 4096² = limit
    expect(4096 * 4096).toBe(MAX_OUTPUT_PIXELS)
    const r = checkScale(1025, 1024, 4)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toMatch(/4×/)
  })
})
