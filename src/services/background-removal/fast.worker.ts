// Runs the Fast model (U²-Net-p) in its own worker, always on WebAssembly. It has its own ONNX
// Runtime, so it can't disturb the page's one, whose backend is fixed by the Best model.
import { AutoModel, Tensor, env } from '@huggingface/transformers'
import { RemovalError, errorCode } from './errors'
import { isUsableMask, maskToRgba } from './mask'
import { FAST_MODEL } from './models'

export type FastRequest = { id: number; source?: Blob } // no source: only load the model
export type FastResult = { blob: Blob; width: number; height: number; threads: number }
export type FastReply =
  | { id: number; type: 'progress'; fraction: number }
  | { id: number; type: 'done'; result: FastResult | null }
  | { id: number; type: 'error'; code: string; message: string }

env.allowLocalModels = false // the dev server answers unknown paths with index.html and a 200

const SIDE = 320
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

const post = (reply: FastReply) => self.postMessage(reply)

type Model = Awaited<ReturnType<typeof AutoModel.from_pretrained>>
let model: Promise<Model> | undefined

/** Joins the first load. After a failure the page replaces this worker, so a rejection isn't kept. */
function loadModel(onFraction: (fraction: number) => void) {
  model ??= AutoModel.from_pretrained(FAST_MODEL.id, {
    revision: FAST_MODEL.revision,
    device: 'wasm',
    dtype: 'fp32',
    progress_callback: (e) => {
      if (e.status === 'progress' && e.file === FAST_MODEL.file) onFraction(Math.min(1, e.loaded / FAST_MODEL.bytes))
    },
  }).catch((cause: unknown) => {
    throw new RemovalError('model-load-failed', 'The Fast model could not be loaded.', { cause })
  })
  return model
}

function context(width: number, height: number) {
  const ctx = new OffscreenCanvas(width, height).getContext('2d')
  if (!ctx) throw new RemovalError('out-of-memory', 'Canvas is unavailable')
  return ctx
}

async function cutOut(source: Blob): Promise<FastResult> {
  const net = await loadModel(() => {})
  const image = await createImageBitmap(source, { imageOrientation: 'from-image' }).catch((cause: unknown) => {
    throw new RemovalError('decode-failed', 'This image could not be opened.', { cause })
  })
  try {
    return await cutOutImage(net, image)
  } finally {
    image.close()
  }
}

async function cutOutImage(net: Model, image: ImageBitmap): Promise<FastResult> {
  const { width, height } = image

  // Like the reference code, the whole image is stretched to a square.
  const small = context(SIDE, SIDE)
  small.imageSmoothingQuality = 'high'
  small.drawImage(image, 0, 0, SIDE, SIDE)
  const { data } = small.getImageData(0, 0, SIDE, SIDE)
  const n = SIDE * SIDE
  const input = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (data[i * 4 + c] / 255 - MEAN[c]) / STD[c]

  const output = await net({ 'input.1': new Tensor('float32', input, [1, 3, SIDE, SIDE]) })
  const mask: Float32Array = output['1959'].data // the fused map; the other outputs are its side maps
  if (mask.length !== n || !isUsableMask(mask)) throw new RemovalError('fast-no-subject', 'The Fast model found no usable subject.')

  const alpha = context(SIDE, SIDE)
  alpha.putImageData(new ImageData(maskToRgba(mask), SIDE, SIDE), 0, 0)
  const out = context(width, height)
  out.drawImage(image, 0, 0)
  out.globalCompositeOperation = 'destination-in'
  out.imageSmoothingQuality = 'high'
  out.drawImage(alpha.canvas, 0, 0, width, height)
  const blob = await out.canvas.convertToBlob({ type: 'image/png' })
  return { blob, width, height, threads: Number(env.backends.onnx.wasm?.numThreads) || 1 }
}

self.onmessage = async ({ data: { id, source } }: MessageEvent<FastRequest>) => {
  try {
    if (source) return post({ id, type: 'done', result: await cutOut(source) })
    await loadModel((fraction) => post({ id, type: 'progress', fraction }))
    post({ id, type: 'done', result: null })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const code = errorCode(error) ?? (/memory|allocation|bad_alloc/i.test(message) ? 'out-of-memory' : 'inference-failed')
    post({ id, type: 'error', code, message })
  }
}
