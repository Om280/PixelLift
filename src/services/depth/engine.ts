// The only module that starts the depth model. Swapped for a mock in `vite --mode e2e`.
import type { DepthReply, DepthRequest } from './depth.worker'

interface Pending {
  resolve: (depth: Float32Array<ArrayBuffer>) => void
  reject: (e: Error) => void
  onFraction: (fraction: number) => void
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

const LOAD_FAILED = 'The depth model could not be downloaded or started. Check your connection and try again.'

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./depth.worker.ts', import.meta.url), { type: 'module' })
  worker.onerror = () => dropWorker(new Error(LOAD_FAILED))
  worker.onmessage = ({ data }: MessageEvent<DepthReply>) => {
    const p = pending.get(data.id)
    if (!p) return
    if (data.type === 'progress') return p.onFraction(data.fraction)
    if (data.type === 'done') {
      pending.delete(data.id)
      return p.resolve(data.depth)
    }
    console.error('Depth model:', data.message)
    dropWorker(new Error(data.loaded ? 'The depth model failed on this image. Try again, or use a smaller image.' : LOAD_FAILED))
  }
  return worker
}

/** Raw depth (larger = nearer) for RGBA pixels whose sides are multiples of 14. `onFraction` reports the real download. */
export function run(pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number, onFraction: (fraction: number) => void): Promise<Float32Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const id = ++lastId
    const target = getWorker()
    pending.set(id, { resolve, reject, onFraction })
    target.postMessage({ id, pixels, width, height } satisfies DepthRequest, [pixels.buffer])
  })
}
