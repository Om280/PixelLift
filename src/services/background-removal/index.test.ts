import { beforeEach, describe, expect, it, vi } from 'vitest'
import { RemovalError } from './errors'

// Never load the real engine (and its models) in unit tests.
const engine = vi.hoisted(() => ({ load: vi.fn(), run: vi.fn(), imported: false }))
vi.mock('./engine', () => {
  engine.imported = true
  return { load: engine.load, run: engine.run }
})

type Service = typeof import('.')
let s: Service
const jpg = new Blob(['jpg'], { type: 'image/jpeg' })

beforeEach(async () => {
  vi.resetModules() // the service remembers loaded models
  engine.imported = false
  engine.load.mockReset().mockResolvedValue(undefined)
  engine.run.mockReset().mockImplementation(async (_model, _source, onProgress) => {
    onProgress({ stage: 'preparing', progress: 0.03, message: 'bg0 starts over' })
    onProgress({ stage: 'processing', progress: 0.7, message: 'Removing background…' })
    return { blob: new Blob(['png'], { type: 'image/png' }), width: 4, height: 3, provider: 'wasm', threads: 4 }
  })
  vi.unstubAllGlobals()
  vi.stubGlobal('crossOriginIsolated', false) // missing in jsdom
  s = await import('.')
})

/** A load whose progress and end the test controls. */
function controlledLoad() {
  const c = { progress: vi.fn<(fraction: number) => void>(), finish: () => {} }
  engine.load.mockImplementationOnce((_model, onFraction) => {
    c.progress.mockImplementation(onFraction)
    return new Promise<void>((resolve) => (c.finish = resolve))
  })
  return c
}
const engineAsked = (times = 1) => vi.waitFor(() => expect(engine.load).toHaveBeenCalledTimes(times))

describe('removeImageBackground', () => {
  it('does not load the engine until a model is needed', async () => {
    s.getProcessorInfo()
    await s.isModelCached('fast')
    expect(engine.imported).toBe(false)
    await s.preloadModel('fast')
    expect(engine.imported).toBe(true)
  })

  it.each([[undefined, 'best'], ['best', 'best'], ['fast', 'fast']] as const)('model %s runs %s', async (model, expected) => {
    const r = await s.removeImageBackground(jpg, vi.fn(), undefined, model)
    expect(engine.load).toHaveBeenCalledWith(expected, expect.any(Function))
    expect(engine.run).toHaveBeenCalledWith(expected, jpg, expect.any(Function), undefined)
    expect(r).toMatchObject({ model: expected, width: 4, height: 3, provider: 'wasm', threads: 4 })
    expect(r.blob.type).toBe('image/png')
  })

  it('rejects unsupported types and oversized files before downloading anything', async () => {
    await expect(s.removeImageBackground(new Blob([], { type: 'image/gif' }), vi.fn())).rejects.toMatchObject({ code: 'unsupported-image' })
    const huge = Object.defineProperty(new Blob([], { type: 'image/png' }), 'size', { value: 41 * 1024 * 1024 })
    await expect(s.removeImageBackground(huge, vi.fn(), undefined, 'fast')).rejects.toMatchObject({ code: 'image-too-large' })
    expect(engine.imported).toBe(false)
  })

  it('never moves the progress backwards', async () => {
    const load = controlledLoad()
    const seen: number[] = []
    const run = s.removeImageBackground(jpg, (p) => seen.push(p.progress))
    await engineAsked()
    load.progress(0.5)
    load.progress(0.2)
    load.progress(1)
    load.finish()
    await run
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
    expect(seen.at(-1)).toBe(0.7)
  })

  it('stops at once when aborted during the download, which itself goes on', async () => {
    const load = controlledLoad()
    const ac = new AbortController()
    const onProgress = vi.fn()
    const run = s.removeImageBackground(jpg, onProgress, ac.signal, 'fast')
    await engineAsked()
    ac.abort()
    const error = await run.catch((e: unknown) => e)
    expect(s.isCancelled(error)).toBe(true)
    onProgress.mockClear()
    load.progress(0.9)
    expect(onProgress).not.toHaveBeenCalled()
    load.finish()
    await s.removeImageBackground(jpg, vi.fn(), undefined, 'fast')
    expect(engine.load).toHaveBeenCalledTimes(1)
    expect(engine.run).toHaveBeenCalledTimes(1)
  })
})

describe('preloadModel', () => {
  it('loads each model once', async () => {
    await Promise.all([s.preloadModel('fast'), s.preloadModel('fast'), s.preloadModel('best')])
    await s.preloadModel('fast')
    expect(engine.load.mock.calls.map((c) => c[0]).sort()).toEqual(['best', 'fast'])
  })

  it('is joined by a run, which reports the real download progress', async () => {
    const load = controlledLoad()
    const preload = s.preloadModel('fast')
    await engineAsked()
    load.progress(0.5)
    const onProgress = vi.fn()
    const run = s.removeImageBackground(jpg, onProgress, undefined, 'fast')
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'downloading', progress: 0.08 + 0.5 * 0.58 }))
    load.progress(1)
    expect(onProgress).toHaveBeenLastCalledWith(expect.objectContaining({ stage: 'downloading', progress: 0.08 + 0.58 }))
    load.finish()
    await Promise.all([preload, run])
    expect(engine.load).toHaveBeenCalledTimes(1)
  })

  it('never rejects, and a run after a failed preload tries again', async () => {
    engine.load.mockRejectedValueOnce(new RemovalError('model-load-failed', 'offline'))
    await expect(s.preloadModel('fast')).resolves.toBeUndefined()
    await expect(s.removeImageBackground(jpg, vi.fn(), undefined, 'fast')).resolves.toMatchObject({ model: 'fast' })
    expect(engine.load).toHaveBeenCalledTimes(2)
  })
})

describe('isModelCached', () => {
  it('looks up the pinned weights in the transformers.js cache', async () => {
    const match = vi.fn(async (url: string) => (url.includes('U-2-Netp') ? new Response() : undefined))
    vi.stubGlobal('caches', { open: async () => ({ match }) })
    expect(await s.isModelCached('fast')).toBe(true)
    expect(await s.isModelCached('best')).toBe(false)
    // jsdom has no WebGPU, so Best would use the WASM weights.
    expect(match).toHaveBeenLastCalledWith(expect.stringMatching(/birefnet-lite-512\/resolve\/\w{40}\/onnx\/model\.onnx$/))
  })
  it('is false when the Cache API is missing or blocked', async () => {
    expect(await s.isModelCached('fast')).toBe(false)
  })
})

describe('error handling', () => {
  it('maps error codes to plain-language messages', () => {
    expect(s.describeRemovalError(new RemovalError('model-load-failed', 'x'))).toMatch(/could not be downloaded/)
    expect(s.describeRemovalError(new RemovalError('out-of-memory', 'x'))).toMatch(/memory/)
    expect(s.describeRemovalError(new RemovalError('fast-no-subject', 'x'))).toMatch(/Best model/)
    expect(s.describeRemovalError(new RemovalError('unknown-code', 'as is'))).toBe('as is')
    expect(s.describeRemovalError(new Error('boom'))).toBe('boom')
    expect(s.describeRemovalError('???')).toMatch(/Something went wrong/)
  })
  it('recognises cancellation', () => {
    expect(s.isCancelled(new RemovalError('cancelled', 'x'))).toBe(true)
    expect(s.isCancelled(new DOMException('x', 'AbortError'))).toBe(true)
    expect(s.isCancelled(new Error('x'))).toBe(false)
  })
})
