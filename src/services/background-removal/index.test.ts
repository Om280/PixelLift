import { describe, expect, it, vi } from 'vitest'

// Never load @bg0/browser (and its 190 MB model) in unit tests.
vi.mock('./engine', () => {
  class BackgroundRemovalError extends Error {
    code: string
    constructor(code: string, message: string) {
      super(message)
      this.code = code
    }
  }
  return {
    BackgroundRemovalError,
    removeBackground: vi.fn(async (_blob: Blob, opts: { onProgress: (p: unknown) => void; quality: string }) => {
      opts.onProgress({ stage: 'processing', progress: 0.7, message: 'Removing background…' })
      return { blob: new Blob(['png'], { type: 'image/png' }), width: 4, height: 3, provider: 'wasm', threads: 4, quality: opts.quality, durationMs: 12 }
    }),
  }
})

import { describeRemovalError, isCancelled, removeImageBackground } from '.'
import { BackgroundRemovalError, removeBackground } from './engine'

describe('removeImageBackground', () => {
  it('passes the image through with quality mode and returns a PNG blob', async () => {
    const onProgress = vi.fn()
    const src = new Blob(['jpg'], { type: 'image/jpeg' })
    const r = await removeImageBackground(src, onProgress)
    expect(removeBackground).toHaveBeenCalledWith(src, expect.objectContaining({ quality: 'quality' }))
    expect(r.blob.type).toBe('image/png')
    expect(r).toMatchObject({ width: 4, height: 3, provider: 'wasm' })
    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ stage: 'processing' }))
  })
})

describe('error handling', () => {
  it('maps library error codes to plain-language messages', () => {
    const Err = BackgroundRemovalError as unknown as new (c: string, m: string) => Error
    expect(describeRemovalError(new Err('model-load-failed', 'x'))).toMatch(/could not be downloaded/)
    expect(describeRemovalError(new Err('out-of-memory', 'x'))).toMatch(/memory/)
    expect(describeRemovalError(new Error('boom'))).toBe('boom')
    expect(describeRemovalError('???')).toMatch(/Something went wrong/)
  })
  it('recognises cancellation', () => {
    const Err = BackgroundRemovalError as unknown as new (c: string, m: string) => Error
    expect(isCancelled(new Err('cancelled', 'x'))).toBe(true)
    expect(isCancelled(new DOMException('x', 'AbortError'))).toBe(true)
    expect(isCancelled(new Error('x'))).toBe(false)
  })
})
