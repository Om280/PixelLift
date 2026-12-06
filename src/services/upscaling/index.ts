import { alphaAsGrey, bleedTransparentRgb, hasTransparency, mergeAlpha } from '../../utils/alpha'
import { checkScale, type Scale } from '../../utils/upscale-limits'
import { blobToImageData, imageDataToBlob, resizeImageData } from '../image-processing/canvas'
// TensorFlow.js (~1 MB) is only fetched when the upscaler is first used.
const loadEngine = () => import('./engine')

export type UpscalePhase = 'decoding' | 'loading' | 'upscaling' | 'compositing'

export interface UpscaleResult {
  blob: Blob // always PNG (lossless master, keeps alpha)
  width: number
  height: number
  preservedAlpha: boolean
  backend: string
  durationMs: number
}

/**
 * ESRGAN only sees RGB. For transparent inputs the RGB is bled into transparent areas
 * (no dark fringes), AI-upscaled, and recombined with a separately resized alpha channel.
 */
export async function upscaleImage(
  source: Blob,
  scale: Scale,
  cb: { onPhase: (p: UpscalePhase) => void; onProgress: (fraction: number) => void },
  signal?: AbortSignal,
): Promise<UpscaleResult> {
  const started = performance.now()
  cb.onPhase('decoding')
  const data = await blobToImageData(source)
  const check = checkScale(data.width, data.height, scale)
  if (!check.ok) throw new Error(check.reason)

  const transparent = hasTransparency(data.data)
  const rgbInput = transparent
    ? new ImageData(bleedTransparentRgb(data.data, data.width, data.height), data.width, data.height)
    : data

  const { upscaleRgb } = await loadEngine()
  const out = await upscaleRgb(
    rgbInput,
    scale,
    { onLoading: () => cb.onPhase('loading'), onProgress: (f) => (cb.onPhase('upscaling'), cb.onProgress(f)) },
    signal,
  )
  if (out.width !== data.width * scale || out.height !== data.height * scale)
    throw new Error(`The model returned ${out.width} × ${out.height}, expected ${data.width * scale} × ${data.height * scale}.`)

  cb.onPhase('compositing')
  let rgba = out.rgba
  if (transparent) {
    const alpha = resizeImageData(new ImageData(alphaAsGrey(data.data), data.width, data.height), out.width, out.height)
    rgba = mergeAlpha(out.rgba, alpha.data)
  }
  const blob = await imageDataToBlob(new ImageData(rgba, out.width, out.height))
  return {
    blob,
    width: out.width,
    height: out.height,
    preservedAlpha: transparent,
    backend: out.backend,
    durationMs: Math.round(performance.now() - started),
  }
}
