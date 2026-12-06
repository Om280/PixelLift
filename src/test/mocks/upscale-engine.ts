// E2E-only stand-in for the ESRGAN engine: nearest-neighbour enlarge, no model download.
import type { EngineCallbacks, EngineOutput } from '../../services/upscaling/engine'
import { rgbToRgba } from '../../utils/alpha'

export async function upscaleRgb(input: ImageData, scale: number, cb: EngineCallbacks, signal?: AbortSignal): Promise<EngineOutput> {
  cb.onLoading()
  await new Promise((r) => setTimeout(r, 200))
  const width = input.width * scale
  const height = input.height * scale
  const rgb = new Uint8Array(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s = (Math.floor(y / scale) * input.width + Math.floor(x / scale)) * 4
      rgb.set(input.data.subarray(s, s + 3), (y * width + x) * 3)
    }
  for (const f of [0.25, 0.5, 0.75, 1]) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    cb.onProgress(f)
    await new Promise((r) => setTimeout(r, 80))
  }
  return { rgba: rgbToRgba(rgb, width * height), width, height, backend: 'mock' }
}

export const getBackendName = async () => 'mock'
