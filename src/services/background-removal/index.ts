import { removeBackground, BackgroundRemovalError, type RemovalProgress } from './engine'

export type { RemovalProgress }
export { getProcessorInfo, getProcessorPref, setProcessorPref, type Processor, type ProcessorInfo } from './engine'

export interface CutoutResult {
  blob: Blob
  width: number
  height: number
  provider: 'webgpu' | 'wasm'
  /** CPU threads used (0 on GPU). */
  threads: number
  durationMs: number
}

const MESSAGES: Record<string, string> = {
  'unsupported-image': 'Unsupported image. Use PNG, JPEG or WebP.',
  'image-too-large': 'This image is too large to process (limit 40 MB).',
  'decode-failed': 'The image could not be decoded. The file may be damaged.',
  'model-load-failed':
    'The background-removal model could not be downloaded or started. Check your connection and try again.',
  'out-of-memory': 'The browser ran out of memory. Try a smaller image or close other tabs.',
  'inference-failed': 'The model failed while processing this image. Try again, or try a different image.',
  cancelled: 'Cancelled.',
}

export function describeRemovalError(error: unknown): string {
  if (error instanceof BackgroundRemovalError) return MESSAGES[error.code] ?? error.message
  if (error instanceof Error) return error.message
  return 'Something went wrong while removing the background.'
}

export function isCancelled(error: unknown) {
  return (
    (error instanceof BackgroundRemovalError && error.code === 'cancelled') ||
    (error instanceof DOMException && error.name === 'AbortError')
  )
}

/** Runs BiRefNet locally. The returned blob is a transparent PNG at the source resolution. */
export async function removeImageBackground(
  source: Blob,
  onProgress: (p: RemovalProgress) => void,
  signal?: AbortSignal,
): Promise<CutoutResult> {
  const r = await removeBackground(source, { quality: 'quality', onProgress, signal })
  return { blob: r.blob, width: r.width, height: r.height, provider: r.provider, threads: r.threads, durationMs: r.durationMs }
}
