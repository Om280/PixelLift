// The user's GPU/CPU choice for the Best model. No AI imports: ProcessorPicker calls this synchronously.
import { BEST_REVISION } from './models'

export type Processor = 'auto' | 'gpu' | 'cpu'

// bg0 0.1.1 (index.js getPreferredProvider) records a bad WebGPU run under this key and then
// uses WASM. We read/write it to honour the user's processor choice. Re-check on upgrade.
const WEBGPU_FAILURE_KEY = `bg0:webgpu-failure:${BEST_REVISION}`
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

/** The processor the page's ONNX Runtime was initialised with; it can't switch backends afterwards. */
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
  /** Processor this page session is locked to, once the Best model has been loaded. */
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

/** Fixes the processor for this page session. Returns false if that had already happened. */
export function lockProcessor(): boolean {
  if (sessionProcessor) return false
  sessionProcessor = getProcessorPref()
  applyPref(sessionProcessor)
  return true
}

export function setCpuThreads(n: number) {
  threads = n
}

/** Whether bg0 runs the Best model on WASM, or would if it were started now. */
export function willUseWasm(): boolean {
  if (!('gpu' in navigator)) return true
  if (sessionProcessor) return store.get(WEBGPU_FAILURE_KEY) === navigator.userAgent
  const pref = getProcessorPref()
  return pref === 'cpu' || (pref === 'auto' && getProcessorInfo().gpuFailedBefore)
}
