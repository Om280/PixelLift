// The only module that touches TensorFlow.js / UpscalerJS. Swapped for a mock in `vite --mode e2e`.
import * as tf from '@tensorflow/tfjs'
import Upscaler from 'upscaler'
import x2 from '@upscalerjs/esrgan-slim/2x'
import x3 from '@upscalerjs/esrgan-slim/3x'
import x4 from '@upscalerjs/esrgan-slim/4x'
import { rgbToRgba } from '../../utils/alpha'
import type { Scale } from '../../utils/upscale-limits'

// Weights are copied from node_modules into /public by scripts/copy-models.mjs, so they are
// served from this origin rather than UpscalerJS's default CDN.
const base = `${import.meta.env.BASE_URL}models/esrgan-slim`
const MODELS = {
  2: { ...x2, path: `${base}/x2/model.json` },
  3: { ...x3, path: `${base}/x3/model.json` },
  4: { ...x4, path: `${base}/x4/model.json` },
}

const instances = new Map<Scale, InstanceType<typeof Upscaler>>()

export interface EngineCallbacks {
  onLoading: () => void
  onProgress: (fraction: number) => void
}

export interface EngineOutput {
  rgba: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
  backend: string
}

/** AI-upscales the RGB channels of an opaque ImageData with ESRGAN-Slim. Alpha is ignored. */
export async function upscaleRgb(
  input: ImageData,
  scale: Scale,
  cb: EngineCallbacks,
  signal?: AbortSignal,
): Promise<EngineOutput> {
  // Edge tiles have varying shapes; without this, WebGL compiles new shaders for each one.
  tf.env().set('WEBGL_USE_SHAPES_UNIFORMS', true)
  await tf.ready()
  let upscaler = instances.get(scale)
  if (!upscaler) {
    upscaler = new Upscaler({ model: MODELS[scale] })
    instances.set(scale, upscaler)
  }
  cb.onLoading()
  try {
    await upscaler.ready
  } catch (error) {
    instances.delete(scale)
    throw new Error('The upscaling model could not be loaded. Check your connection and try again.', { cause: error })
  }
  const pixels = tf.browser.fromPixels(input, 3)
  let output: tf.Tensor3D | undefined
  try {
    output = await upscaler.execute(pixels, {
      output: 'tensor',
      patchSize: 128,
      padding: 8,
      awaitNextFrame: true,
      signal,
      progress: (amount: number) => cb.onProgress(amount),
    })
    const [height, width] = output.shape
    const values = await output.data()
    return { rgba: rgbToRgba(values, width * height), width, height, backend: tf.getBackend() }
  } catch (error) {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError')
    throw error
  } finally {
    pixels.dispose()
    output?.dispose()
  }
}

export async function getBackendName(): Promise<string> {
  await tf.ready()
  return tf.getBackend()
}
