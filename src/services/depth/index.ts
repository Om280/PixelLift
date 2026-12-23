import type { DepthMap } from '../compositing/types'
import { DEPTH_MODEL } from './model'

export const DEPTH_DOWNLOAD_MB = Math.round(DEPTH_MODEL.bytes / 1e6)

const SIDE = 518 // more adds seconds and hardly any shape
const PATCH = 14

/** Input size for the model: long side SIDE, both sides whole patches. */
export function inputSize(width: number, height: number) {
  const k = SIDE / Math.max(width, height)
  const fit = (v: number) => Math.max(PATCH, Math.round((v * k) / PATCH) * PATCH)
  return { width: fit(width), height: fit(height) }
}

/** Scales depth to 0–1. A flat image stays flat instead of turning noise into shape. */
export function normalizeDepth(raw: Float32Array<ArrayBuffer>): Float32Array<ArrayBuffer> {
  let lo = Infinity
  let hi = -Infinity
  for (const v of raw) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  const range = hi - lo
  return raw.map((v) => (range > 1e-3 ? (v - lo) / range : 0.5))
}

/** Estimates how near each point is, on this device. `region` is the part of the image to look at, as fractions. */
export async function estimateDepth(image: ImageBitmap, region: DepthMap['region'], onDownload: (fraction: number) => void): Promise<DepthMap> {
  const sw = region.width * image.width
  const sh = region.height * image.height
  const { width, height } = inputSize(sw, sh)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.')
  ctx.fillStyle = '#808080' // behind cutouts that come without their photo
  ctx.fillRect(0, 0, width, height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, region.x * image.width, region.y * image.height, sw, sh, 0, 0, width, height)
  const { run } = await import('./engine')
  const raw = await run(ctx.getImageData(0, 0, width, height).data, width, height, onDownload)
  return { data: normalizeDepth(raw), width, height, region }
}
