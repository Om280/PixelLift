import { ImageInputError, validateDimensions } from '../../utils/files'

export type ExportFormat = 'image/png' | 'image/jpeg' | 'image/webp'

function makeCanvas(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.')
  return { canvas, ctx }
}

/** Decodes without premultiplying alpha so RGB under semi-transparent pixels survives. */
export async function decodeBitmap(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
      imageOrientation: 'from-image',
    })
  } catch {
    throw new ImageInputError('This image could not be decoded. The file may be damaged.')
  }
}

/** Decodes and checks dimensions. Returns the size so callers can show it before processing. */
export async function readImageSize(blob: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await decodeBitmap(blob)
  const size = { width: bitmap.width, height: bitmap.height }
  bitmap.close()
  validateDimensions(size.width, size.height)
  return size
}

export async function blobToImageData(blob: Blob): Promise<ImageData> {
  const bitmap = await decodeBitmap(blob)
  try {
    const { ctx } = makeCanvas(bitmap.width, bitmap.height)
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  } finally {
    bitmap.close()
  }
}

export function canvasToBlob(canvas: HTMLCanvasElement, type: ExportFormat, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The browser could not encode the image.'))), type, quality),
  )
}

export function imageDataToBlob(data: ImageData): Promise<Blob> {
  const { canvas, ctx } = makeCanvas(data.width, data.height)
  ctx.putImageData(data, 0, 0)
  return canvasToBlob(canvas, 'image/png')
}

/** Smooth (high-quality bilinear/bicubic, browser-dependent) resize of an opaque image. */
export function resizeImageData(data: ImageData, width: number, height: number): ImageData {
  const src = makeCanvas(data.width, data.height)
  src.ctx.putImageData(data, 0, 0)
  const dst = makeCanvas(width, height)
  dst.ctx.imageSmoothingEnabled = true
  dst.ctx.imageSmoothingQuality = 'high'
  dst.ctx.drawImage(src.canvas, 0, 0, width, height)
  return dst.ctx.getImageData(0, 0, width, height)
}

export type Backdrop = { kind: 'none' } | { kind: 'color'; color: string } | { kind: 'image'; blob: Blob }

/**
 * Re-encodes `source` into the requested format. `backdrop` is painted underneath first;
 * JPEG has no alpha so callers must pass a colour/image backdrop for it.
 */
export async function exportImage(
  source: Blob,
  format: ExportFormat,
  opts: { quality?: number; backdrop?: Backdrop } = {},
): Promise<Blob> {
  const backdrop = opts.backdrop ?? { kind: 'none' }
  if (format === 'image/png' && backdrop.kind === 'none') return source // never re-encode the master PNG
  const bitmap = await createImageBitmap(source)
  try {
    const { canvas, ctx } = makeCanvas(bitmap.width, bitmap.height)
    if (backdrop.kind === 'color') {
      ctx.fillStyle = backdrop.color
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    } else if (backdrop.kind === 'image') {
      const bg = await createImageBitmap(backdrop.blob)
      const s = Math.max(canvas.width / bg.width, canvas.height / bg.height) // "cover"
      const w = bg.width * s
      const h = bg.height * s
      ctx.drawImage(bg, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h)
      bg.close()
    }
    ctx.drawImage(bitmap, 0, 0)
    const out = await canvasToBlob(canvas, format, format === 'image/png' ? undefined : opts.quality)
    if (out.type !== format) throw new Error(`This browser cannot encode ${format.replace('image/', '').toUpperCase()}.`)
    return out
  } finally {
    bitmap.close()
  }
}

let webpSupport: boolean | undefined
export async function supportsWebpExport(): Promise<boolean> {
  if (webpSupport === undefined) {
    const { canvas } = makeCanvas(1, 1)
    webpSupport = await canvasToBlob(canvas, 'image/webp')
      .then((b) => b.type === 'image/webp')
      .catch(() => false)
  }
  return webpSupport
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
