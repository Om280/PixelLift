// E2E-only stand-in for @bg0/browser: draws a centred ellipse mask, no model download.
export type RemovalProgress = { stage: 'preparing' | 'downloading' | 'processing' | 'finishing'; progress: number; message: string }
export type BackgroundRemovalResult = { blob: Blob; width: number; height: number; provider: 'webgpu' | 'wasm'; quality: 'fast' | 'quality'; durationMs: number }
export class BackgroundRemovalError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}
export const getBrowserCapabilities = () => ({ webgpu: false, wasm: true })
export type Processor = 'auto' | 'gpu' | 'cpu'
export type ProcessorInfo = { webgpu: boolean; gpuFailedBefore: boolean; active: Processor | null; cpuThreads: number }
let pref: Processor = 'auto'
let active: Processor | null = null
export const getProcessorPref = () => pref
export const setProcessorPref = (p: Processor) => void (pref = p)
export const getProcessorInfo = (): ProcessorInfo => ({ webgpu: false, gpuFailedBefore: false, active, cpuThreads: 1 })

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function removeBackground(
  input: Blob,
  options: { onProgress?: (p: RemovalProgress) => void; signal?: AbortSignal } = {},
): Promise<BackgroundRemovalResult & { threads: number }> {
  active ??= pref
  const notify = options.onProgress ?? (() => {})
  notify({ stage: 'downloading', progress: 0.3, message: 'Downloading local model…' })
  await delay(300)
  notify({ stage: 'processing', progress: 0.7, message: 'Removing background…' })
  await delay(300)
  if (options.signal?.aborted) throw new BackgroundRemovalError('cancelled', 'Cancelled')
  const bmp = await createImageBitmap(input)
  const c = document.createElement('canvas')
  c.width = bmp.width
  c.height = bmp.height
  const ctx = c.getContext('2d')!
  ctx.beginPath()
  ctx.ellipse(c.width / 2, c.height / 2, c.width / 3, c.height / 3, 0, 0, Math.PI * 2)
  ctx.clip()
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), 'image/png'))
  notify({ stage: 'finishing', progress: 1, message: 'Background removed' })
  return { blob, width: c.width, height: c.height, provider: 'wasm', threads: 1, quality: 'quality', durationMs: 600 }
}
