// The only module that starts AI code. Swapped for a mock in `vite --mode e2e`.
// index.ts imports it dynamically, so nothing here is fetched before a model is needed.
import { removeBackground, type RemovalProgress } from '@bg0/browser'
import { RemovalError } from './errors'
import type { FastReply, FastRequest, FastResult } from './fast.worker'
import type { AiModel } from './models'
import { lockProcessor, setCpuThreads, willUseWasm } from './processor'

export interface EngineResult {
  blob: Blob
  width: number
  height: number
  provider: 'webgpu' | 'wasm'
  threads: number
}

/** Downloads a model and creates its session. `onFraction` reports the real download, 0–1. */
export function load(model: AiModel, onFraction: (fraction: number) => void): Promise<void> {
  return model === 'fast' ? askWorker(undefined, onFraction).then(() => {}) : loadBest(onFraction)
}

/** Runs a model that `load` has loaded. */
export async function run(model: AiModel, source: Blob, onProgress: (p: RemovalProgress) => void, signal?: AbortSignal): Promise<EngineResult> {
  if (model === 'best') return runBest(source, onProgress, signal)
  onProgress({ stage: 'processing', progress: 0.7, message: 'Removing background…' })
  const result = (await askWorker(source))!
  onProgress({ stage: 'finishing', progress: 1, message: 'Background removed' })
  return { ...result, provider: 'wasm' }
}

// --- Fast: U²-Net-p in a worker ---

interface Pending {
  resolve: (r: FastResult | null) => void
  reject: (e: Error) => void
  onFraction?: (fraction: number) => void
}

let worker: Worker | null = null
let lastId = 0
const pending = new Map<number, Pending>()

/** ONNX Runtime can't recover from a failed start or crash, so the next request gets a new worker. */
function dropWorker(error: Error) {
  worker?.terminate()
  worker = null
  for (const p of pending.values()) p.reject(error)
  pending.clear()
}

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./fast.worker.ts', import.meta.url), { type: 'module' })
  worker.onerror = (e) => dropWorker(new RemovalError('model-load-failed', e.message || 'The Fast model worker could not start.'))
  worker.onmessage = ({ data }: MessageEvent<FastReply>) => {
    const p = pending.get(data.id)
    if (!p) return
    if (data.type === 'progress') return p.onFraction?.(data.fraction)
    pending.delete(data.id)
    if (data.type === 'done') return p.resolve(data.result)
    const error = new RemovalError(data.code, data.message)
    p.reject(error)
    if (data.code !== 'fast-no-subject' && data.code !== 'decode-failed') dropWorker(error)
  }
  return worker
}

function askWorker(source?: Blob, onFraction?: (fraction: number) => void) {
  return new Promise<FastResult | null>((resolve, reject) => {
    const id = ++lastId
    const target = getWorker()
    pending.set(id, { resolve, reject, onFraction })
    target.postMessage({ id, source } satisfies FastRequest)
  })
}

// --- Best: BiRefNet-lite through bg0 ---

/**
 * Applies the processor choice before ONNX Runtime starts. On the WASM path it is proxied to a
 * worker so the UI stays responsive (the proxy can't be combined with WebGPU) and, when the
 * page is cross-origin isolated, uses several threads.
 */
async function prepareBest() {
  const { env } = await import('@huggingface/transformers')
  const wasm = env.backends.onnx.wasm
  if (lockProcessor() && wasm) wasm.proxy = willUseWasm()
  return wasm
}

const PIXEL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

/** bg0 has no preload: start a run on one pixel and stop it once the model is ready to process. */
async function loadBest(onFraction: (fraction: number) => void) {
  const wasm = await prepareBest()
  const loaded = new Error('Model loaded')
  const pixel = new Blob([Uint8Array.from(atob(PIXEL), (c) => c.charCodeAt(0))], { type: 'image/png' })
  try {
    await removeBackground(pixel, {
      quality: 'quality',
      onProgress: ({ stage, progress }) => {
        if (stage === 'processing') throw loaded
        // bg0 maps the download to 0.08–0.66 of its bar; 0.03 is its "preparing image" step.
        if (progress >= 0.08) onFraction(Math.min(1, (progress - 0.08) / 0.58))
      },
    })
  } catch (error) {
    if ((error as Error).cause !== loaded) throw error
  }
  setCpuThreads(Number(wasm?.numThreads) || 1)
}

async function runBest(source: Blob, onProgress: (p: RemovalProgress) => void, signal?: AbortSignal): Promise<EngineResult> {
  const wasm = await prepareBest()
  const { blob, width, height, provider } = await removeBackground(source, { quality: 'quality', onProgress, signal })
  const threads = Number(wasm?.numThreads) || 1
  setCpuThreads(threads)
  return { blob, width, height, provider, threads: provider === 'wasm' ? threads : 0 }
}
