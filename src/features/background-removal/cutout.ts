// Glue between the remover UI and the two removal methods (instant colour-based, AI).
import { applyCutout, analyzeBackground, removeSolidBackground } from '../../services/instant-removal'
import type { AlphaMask, BackgroundAnalysis, RGB } from '../../services/instant-removal/types'
import type { AiModel, CutoutResult } from '../../services/background-removal'
import { blobToImageData, imageDataToBlob } from '../../services/image-processing/canvas'

export type Method = 'auto' | 'instant' | 'ai'

interface Base {
  blob: Blob
  width: number
  height: number
  durationMs: number
  /** True once the touch-up editor has changed the mask. */
  edited?: boolean
}
export type Cutout =
  | (Base & { method: 'ai'; model: AiModel; provider: CutoutResult['provider']; threads: number })
  | (Base & { method: 'instant'; trustworthy: boolean; bgColor: RGB; tolerance: number; feather: number })

const sourceCache = new WeakMap<Blob, Promise<ImageData>>()
/** Decoded source pixels, cached per source blob (decode once, reuse for analysis, instant runs and touch-up). */
export function sourcePixels(blob: Blob) {
  let p = sourceCache.get(blob)
  if (!p) sourceCache.set(blob, (p = blobToImageData(blob)))
  return p
}

export async function analyze(blob: Blob): Promise<BackgroundAnalysis> {
  return analyzeBackground(await sourcePixels(blob))
}

export type InstantCutout = Extract<Cutout, { method: 'instant' }>

export async function runInstant(blob: Blob, bgColor: RGB, tolerance: number, feather: number): Promise<InstantCutout> {
  const img = await sourcePixels(blob)
  const t0 = performance.now()
  // shortcut: runs on the main thread (well under a second for typical photos); move to a worker if large images stutter.
  // No bgColor here: that would force a flat backdrop and lose the fitted gradient field. It is only used to unmix edges.
  const r = removeSolidBackground(img, { tolerance, feather })
  const out = await imageDataToBlob(applyCutout(img, r.alpha, bgColor))
  return {
    method: 'instant',
    blob: out,
    width: img.width,
    height: img.height,
    durationMs: performance.now() - t0,
    trustworthy: r.trustworthy,
    bgColor,
    tolerance,
    feather,
  }
}

/** True when nothing visible is left: the AI found no subject (bg0 only checks for this on WebGPU). */
export async function isEmptyCutout(blob: Blob): Promise<boolean> {
  const bmp = await createImageBitmap(blob, { resizeWidth: 64, resizeHeight: 64, resizeQuality: 'medium' })
  const ctx = new OffscreenCanvas(64, 64).getContext('2d')!
  ctx.drawImage(bmp, 0, 0)
  bmp.close()
  return !ctx.getImageData(0, 0, 64, 64).data.some((v, i) => i % 4 === 3 && v > 8)
}

/** Current alpha of a cutout, for the touch-up editor. */
export async function cutoutAlpha(c: Cutout): Promise<AlphaMask> {
  const d = (await blobToImageData(c.blob)).data
  const a = new Uint8ClampedArray(d.length / 4)
  for (let i = 0; i < a.length; i++) a[i] = d[i * 4 + 3]
  return a
}

/** Re-renders a cutout from the source pixels and an edited mask. */
export async function applyEditedAlpha(c: Cutout, source: Blob, alpha: AlphaMask): Promise<Cutout> {
  const img = await sourcePixels(source)
  const out = applyCutout(img, alpha, c.method === 'instant' ? c.bgColor : undefined)
  return { ...c, blob: await imageDataToBlob(out), edited: true }
}
