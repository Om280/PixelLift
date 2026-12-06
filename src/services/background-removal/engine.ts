// The only module that touches @bg0/browser. Swapped for a mock in `vite --mode e2e`.
import { removeBackground as bg0Remove, type RemoveBackgroundOptions } from '@bg0/browser'

export {
  getBrowserCapabilities,
  BackgroundRemovalError,
  type RemovalProgress,
  type BackgroundRemovalResult,
} from '@bg0/browser'

// Mirrors bg0 0.1.1's own provider choice (index.js getPreferredProvider): it records a bad
// WebGPU run under this key and then uses WASM. Re-check this when upgrading @bg0/browser.
const WEBGPU_FAILURE_KEY = 'bg0:webgpu-failure:4a3c40c36c94093cc1e724d9ea428b8fa4b57dc7'

function willUseWasm(): boolean {
  if (!('gpu' in navigator)) return true
  try {
    return localStorage.getItem(WEBGPU_FAILURE_KEY) === navigator.userAgent
  } catch {
    return false
  }
}

/**
 * bg0 runs inference on the calling thread. On the WASM path that blocks the UI for the
 * whole run, so ask ONNX Runtime to proxy WASM execution to a worker. The proxy is not
 * compatible with WebGPU, so it is only enabled when WASM will be used.
 */
export async function removeBackground(input: Blob, options: RemoveBackgroundOptions) {
  const { env } = await import('@huggingface/transformers')
  const wasm = env.backends.onnx.wasm
  if (wasm) wasm.proxy = willUseWasm()
  return bg0Remove(input, options)
}
