// E2E-only stand-in for the AI engine: draws a centred ellipse mask, no model download.
// Counts what the app asked for on `window.__pixelliftAi`, which stays undefined until the engine is
// first needed. `preload` counts model loads started (a run without a preload starts one too).
import type { EngineResult } from '../../services/background-removal/engine'
import { RemovalError } from '../../services/background-removal/errors'
import type { AiModel, RemovalProgress } from '../../services/background-removal'
import { lockProcessor } from '../../services/background-removal/processor'

const counts = { preload: { fast: 0, best: 0 }, run: { fast: 0, best: 0 } }
Object.assign(window, { __pixelliftAi: counts })

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms))

export async function load(model: AiModel, onFraction: (fraction: number) => void): Promise<void> {
  counts.preload[model]++
  if (model === 'best') lockProcessor()
  onFraction(0.4)
  await delay(300)
  onFraction(1)
}

export async function run(model: AiModel, source: Blob, onProgress: (p: RemovalProgress) => void, signal?: AbortSignal): Promise<EngineResult> {
  counts.run[model]++
  onProgress({ stage: 'processing', progress: 0.7, message: 'Removing background…' })
  await delay(300)
  if (signal?.aborted) throw new RemovalError('cancelled', 'Cancelled')
  const bmp = await createImageBitmap(source)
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
  onProgress({ stage: 'finishing', progress: 1, message: 'Background removed' })
  return { blob, width: c.width, height: c.height, provider: 'wasm', threads: 1 }
}
