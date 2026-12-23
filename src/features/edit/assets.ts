import { createCompositor, opaqueBounds, toneOf } from '../../services/compositing'
import { canvasToBlob, decodeBitmap, type ExportFormat } from '../../services/image-processing/canvas'
import { MAX_INPUT_PIXELS, MAX_INPUT_SIDE, formatDims, validateDimensions, validateFile } from '../../utils/files'
import { toAssets, type Asset, type Doc } from './scene'

const PROBE = 512 // side of the small copy used to find visible pixels
const THUMB = 72

const canvas2d = (width: number, height: number) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.')
  return { canvas, ctx }
}

/** `trusted` skips the upload size limit: a cutout PNG made by this app can be larger than the photo it came from. */
export async function loadAsset(blob: Blob, name: string, trusted = false): Promise<Asset> {
  if (!trusted) validateFile({ name, type: blob.type, size: blob.size })
  const bitmap = await decodeBitmap(blob)
  try {
    const { width, height } = bitmap
    validateDimensions(width, height)
    const k = Math.min(1, PROBE / Math.max(width, height))
    const pw = Math.max(1, Math.round(width * k))
    const ph = Math.max(1, Math.round(height * k))
    const probe = canvas2d(pw, ph)
    probe.ctx.drawImage(bitmap, 0, 0, pw, ph)
    const data = probe.ctx.getImageData(0, 0, pw, ph)
    let clear = 0
    for (let i = 3; i < data.data.length; i += 4) if (data.data[i] < 250) clear++
    const b = opaqueBounds(data)
    const t = Math.min(1, THUMB / Math.max(pw, ph))
    const thumb = canvas2d(Math.max(1, Math.round(pw * t)), Math.max(1, Math.round(ph * t)))
    thumb.ctx.drawImage(probe.canvas, 0, 0, thumb.canvas.width, thumb.canvas.height)
    return {
      bitmap,
      name,
      width,
      height,
      hasAlpha: clear > pw * ph * 0.001,
      bounds: b ? { x: b.x / pw, y: b.y / ph, width: b.width / pw, height: b.height / ph } : { x: 0, y: 0, width: 1, height: 1 },
      thumb: thumb.canvas.toDataURL(),
      tone: toneOf(data),
    }
  } catch (e) {
    bitmap.close()
    throw e
  }
}

const nextPaint = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r)))

/** Renders the document at full size with its own compositor, so the preview's caches stay warm and small. */
export async function renderFull(doc: Doc, type: ExportFormat, quality?: number): Promise<Blob> {
  const { width, height } = doc.scene
  if (width * height > MAX_INPUT_PIXELS || Math.max(width, height) > MAX_INPUT_SIDE)
    throw new Error(`The output is ${formatDims(width, height)}. The limit is ${MAX_INPUT_SIDE.toLocaleString('en-US')} px per side and ${MAX_INPUT_PIXELS / 1e6} MP. Crop it or use a smaller photo.`)
  await nextPaint() // the render blocks: let the busy state show first
  const compositor = createCompositor()
  const canvas = document.createElement('canvas')
  try {
    compositor.render(canvas, doc.scene, toAssets(doc))
    if (type === 'image/jpeg') {
      const ctx = canvas.getContext('2d')
      if (!ctx) throw new Error('This image is too large for the browser to export.')
      ctx.save()
      ctx.resetTransform()
      ctx.globalAlpha = 1
      ctx.globalCompositeOperation = 'destination-over'
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.restore()
    }
    const blob = await canvasToBlob(canvas, type, type === 'image/png' ? undefined : quality)
    if (blob.type !== type) throw new Error(`This browser cannot encode ${type.replace('image/', '').toUpperCase()}.`)
    return blob
  } finally {
    compositor.dispose()
    canvas.width = canvas.height = 0
  }
}
