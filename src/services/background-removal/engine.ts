// The only module that touches @bg0/browser. Swapped for a mock in `vite --mode e2e`.
import { removeBackground as bg0Remove, type RemoveBackgroundOptions } from '@bg0/browser'

export {
  getBrowserCapabilities,
  BackgroundRemovalError,
  type RemovalProgress,
  type BackgroundRemovalResult,
} from '@bg0/browser'

export type Processor = 'auto' | 'gpu' | 'cpu'

// bg0 0.1.1 (index.js getPreferredProvider) records a bad WebGPU run under this key and then
// uses WASM. We read/write it to honour the user's processor choice. Re-check on upgrade.
const WEBGPU_FAILURE_KEY = 'bg0:webgpu-failure:4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7'
const PREF_KEY = 'pixellift:processor'
const FORCED_KEY = 'pixellift:forced-cpu'

const store = {
  get: (k: string) => {
    try {
      return localStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v === null) localStorage.removeItem(k)
      else localStorage.setItem(k, v)
    } catch {
      // Storage can be blocked (privacy modes); the choice then lasts for this page only.
    }
  },
}

/** The processor ONNX Runtime was initialised with; it can't switch backends afterwards. */
let sessionProcessor: Processor | null = null
let threads = 1

export function getProcessorPref(): Processor {
  const v = store.get(PREF_KEY)
  return v === 'gpu' || v === 'cpu' ? v : 'auto'
}

export function setProcessorPref(p: Processor) {
  store.set(PREF_KEY, p === 'auto' ? null : p)
}

export interface ProcessorInfo {
  webgpu: boolean
  /** WebGPU gave an invalid result on this device before (bg0 remembers it). */
  gpuFailedBefore: boolean
  /** Processor this page session is locked to, once a model has been loaded. */
  active: Processor | null
  /** Threads available to the CPU path (needs cross-origin isolation for >1). */
  cpuThreads: number
}

export function getProcessorInfo(): ProcessorInfo {
  return {
    webgpu: 'gpu' in navigator,
    gpuFailedBefore: store.get(WEBGPU_FAILURE_KEY) === navigator.userAgent && store.get(FORCED_KEY) !== '1',
    active: sessionProcessor,
    cpuThreads: sessionProcessor ? threads : crossOriginIsolated ? Math.min(4, Math.ceil((navigator.hardwareConcurrency || 2) / 2)) : 1,
  }
}

function applyPref(p: Processor) {
  const forced = store.get(FORCED_KEY) === '1'
  if (p === 'cpu') {
    store.set(WEBGPU_FAILURE_KEY, navigator.userAgent) // makes bg0 choose WASM
    store.set(FORCED_KEY, '1')
  } else if (p === 'gpu' || forced) {
    store.set(WEBGPU_FAILURE_KEY, null) // GPU: retry WebGPU; auto: undo our own forcing
    store.set(FORCED_KEY, null)
  }
}

function willUseWasm(): boolean {
  return !('gpu' in navigator) || store.get(WEBGPU_FAILURE_KEY) === navigator.userAgent
}

/**
 * Runs bg0, first applying the processor choice. On the WASM path ONNX Runtime is proxied to a
 * worker so the UI stays responsive (the proxy can't be combined with WebGPU) and, when the
 * page is cross-origin isolated, uses several threads.
 */
export async function removeBackground(input: Blob, options: RemoveBackgroundOptions) {
  const { env } = await import('@huggingface/transformers')
  const wasm = env.backends.onnx.wasm
  if (!sessionProcessor) {
    sessionProcessor = getProcessorPref()
    applyPref(sessionProcessor)
    if (wasm) wasm.proxy = willUseWasm()
  }
  const result = await bg0Remove(input, options)
  threads = Number(wasm?.numThreads) || 1
  return { ...result, threads: result.provider === 'wasm' ? threads : 0 }
}
