import type { RemovalProgress } from '@bg0/browser' // type only: no AI code is loaded with this file
import { MAX_FILE_BYTES } from '../../utils/files'
import { RemovalError, errorCode } from './errors'
import { FAST_MODEL, weightsUrl, type AiModel } from './models'
import { willUseWasm } from './processor'

export type { AiModel, RemovalProgress }
export { getProcessorInfo, getProcessorPref, setProcessorPref, type Processor, type ProcessorInfo } from './processor'

export const AI_MODELS: Record<AiModel, { label: string; name: string; downloadMB: number }> = {
  fast: { label: 'Fast', name: 'U²-Net-p', downloadMB: Math.round(FAST_MODEL.bytes / 1e6) },
  best: { label: 'Best', name: 'BiRefNet-lite', downloadMB: 190 },
}

export interface CutoutResult {
  blob: Blob
  width: number
  height: number
  model: AiModel
  provider: 'webgpu' | 'wasm'
  /** CPU threads used (0 on GPU). */
  threads: number
  durationMs: number
}

const MESSAGES: Record<string, string> = {
  'unsupported-image': 'Unsupported image. Use PNG, JPEG or WebP.',
  'image-too-large': 'This image is too large to process (limit 40 MB).',
  'decode-failed': 'The image could not be decoded. The file may be damaged.',
  'model-load-failed':
    'The background-removal model could not be downloaded or started. Check your connection and try again.',
  'out-of-memory': 'The browser ran out of memory. Try a smaller image or close other tabs.',
  'inference-failed': 'The model failed while processing this image. Try again, or try a different image.',
  'fast-no-subject': 'The Fast model could not find a clear subject in this image. Try the Best model.',
  cancelled: 'Cancelled.',
}

export function describeRemovalError(error: unknown): string {
  const code = errorCode(error)
  if (code !== null && MESSAGES[code]) return MESSAGES[code]
  if (error instanceof Error) return error.message
  return 'Something went wrong while removing the background.'
}

export function isCancelled(error: unknown) {
  return errorCode(error) === 'cancelled' || (error instanceof DOMException && error.name === 'AbortError')
}

const importEngine = () =>
  import('./engine').catch((cause: unknown) => {
    throw new RemovalError('model-load-failed', 'The AI code could not be downloaded.', { cause })
  })

interface Load {
  promise: Promise<void>
  /** Download progress so far (0–1), for runs that join late. */
  fraction: number
  cached: boolean
  listeners: Set<() => void>
}

const loads: Partial<Record<AiModel, Load>> = {}

/** Starts or joins the load of a model. A failed load is forgotten, so the next call retries it. */
function loadModel(model: AiModel): Load {
  const existing = loads[model]
  if (existing) return existing
  const load: Load = { promise: Promise.resolve(), fraction: 0, cached: false, listeners: new Set() }
  loads[model] = load
  load.promise = (async () => {
    load.cached = await isModelCached(model)
    const engine = await importEngine()
    await engine.load(model, (fraction) => {
      load.fraction = Math.max(load.fraction, fraction)
      load.listeners.forEach((notify) => notify())
    })
  })()
  load.promise.catch(() => delete loads[model])
  return load
}

/** Starts (or joins) the download of a model. Never rejects: a later run retries and reports the error. */
export async function preloadModel(model: AiModel): Promise<void> {
  await loadModel(model).promise.catch(() => {})
}

/** Whether the weights are already on this device. Makes no network request. */
export async function isModelCached(model: AiModel): Promise<boolean> {
  try {
    return !!(await (await caches.open('transformers-cache')).match(weightsUrl(model, willUseWasm())))
  } catch {
    return false // no Cache API here (insecure page) or it is blocked
  }
}

/** Settles with the promise, or rejects as soon as the signal aborts. The work itself goes on. */
function orAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  return new Promise((resolve, reject) => {
    const abort = () => reject(new RemovalError('cancelled', 'Processing was cancelled.'))
    if (signal.aborted) abort()
    signal.addEventListener('abort', abort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

/** Runs the chosen model locally. The returned blob is a transparent PNG at the source resolution. */
export async function removeImageBackground(
  source: Blob,
  onProgress: (p: RemovalProgress) => void,
  signal?: AbortSignal,
  model: AiModel = 'best',
): Promise<CutoutResult & { model: AiModel }> {
  const startedAt = performance.now()
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(source.type)) throw new RemovalError('unsupported-image', MESSAGES['unsupported-image'])
  if (source.size > MAX_FILE_BYTES) throw new RemovalError('image-too-large', MESSAGES['image-too-large'])

  // Loading and running each report their own steps; together they must only move forward.
  let reached = 0
  const notify = (p: RemovalProgress) => {
    if (signal?.aborted || p.progress <= reached) return
    reached = p.progress
    onProgress(p)
  }
  notify({ stage: 'preparing', progress: 0.03, message: 'Preparing image…' })

  const load = loadModel(model)
  const notifyLoad = () =>
    notify({
      stage: load.cached ? 'preparing' : 'downloading',
      progress: 0.08 + load.fraction * 0.58,
      message: load.cached ? 'Loading cached model…' : 'Downloading local model…',
    })
  if (load.fraction > 0 && load.fraction < 1) notifyLoad()
  load.listeners.add(notifyLoad)
  try {
    await orAborted(load.promise, signal)
  } finally {
    load.listeners.delete(notifyLoad)
  }

  const engine = await importEngine()
  const result = await orAborted(engine.run(model, source, notify, signal), signal)
  return { ...result, model, durationMs: Math.round(performance.now() - startedAt) }
}
