// Estimates depth from one image. Its own worker and ONNX Runtime, so it can't disturb the other models.
import { AutoModel, Tensor, env } from '@huggingface/transformers'
import { DEPTH_MODEL } from './model'

export type DepthRequest = { id: number; pixels: Uint8ClampedArray<ArrayBuffer>; width: number; height: number }
export type DepthReply =
  | { id: number; type: 'progress'; fraction: number }
  | { id: number; type: 'done'; depth: Float32Array<ArrayBuffer> }
  | { id: number; type: 'error'; loaded: boolean; message: string }

env.allowLocalModels = false // the dev server answers unknown paths with index.html and a 200

const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

const post = (reply: DepthReply, transfer: Transferable[] = []) => self.postMessage(reply, { transfer })

type Model = Awaited<ReturnType<typeof AutoModel.from_pretrained>>
let model: Promise<Model> | undefined
let loaded = false

self.onmessage = async ({ data: { id, pixels, width, height } }: MessageEvent<DepthRequest>) => {
  try {
    model ??= AutoModel.from_pretrained(DEPTH_MODEL.id, {
      revision: DEPTH_MODEL.revision,
      device: 'wasm',
      dtype: 'uint8',
      progress_callback: (e) => {
        if (e.status === 'progress' && e.file === DEPTH_MODEL.file) post({ id, type: 'progress', fraction: Math.min(1, e.loaded / DEPTH_MODEL.bytes) })
      },
    })
    const net = await model
    loaded = true
    const n = width * height
    const input = new Float32Array(3 * n)
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (pixels[i * 4 + c] / 255 - MEAN[c]) / STD[c]
    const output = await net({ pixel_values: new Tensor('float32', input, [1, 3, height, width]) })
    const depth = Float32Array.from(output.predicted_depth.data as Float32Array)
    if (depth.length !== n) throw new Error('Unexpected depth size')
    post({ id, type: 'done', depth }, [depth.buffer])
  } catch (error) {
    post({ id, type: 'error', loaded, message: error instanceof Error ? error.message : String(error) })
  }
}
