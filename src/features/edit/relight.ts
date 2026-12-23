import { autoRelight } from '../../services/compositing'
import type { DepthMap } from '../../services/compositing/types'
import { estimateDepth } from '../../services/depth'
import { patchSubject, toAssets, type Asset, type Doc } from './scene'

export type RelightProgress = { label: string; value?: number }

/** What the depth model looks at: the whole background, but only the visible part of a cutout, which gives it more detail. */
function regionOf(a: Asset): DepthMap['region'] {
  if (!a.hasAlpha) return { x: 0, y: 0, width: 1, height: 1 }
  const { x, y, width, height } = a.bounds
  return { x: x - width * 0.05, y: y - height * 0.05, width: width * 1.1, height: height * 1.1 }
}

/** Estimates the depth of the open images once each; the result stays with the image, so undo and exports have it too. */
export async function ensureDepth(d: Doc, onProgress: (p: RelightProgress) => void): Promise<void> {
  for (const [asset, label] of [
    [d.subject, 'Reading the subject’s shape'],
    [d.scene.background.kind === 'image' ? d.background : null, 'Reading the scene'],
  ] as const) {
    if (!asset || asset.depth) continue
    onProgress({ label })
    asset.depth = await estimateDepth(asset.bitmap, regionOf(asset), (value) => onProgress(value < 1 ? { label: 'Loading depth model', value } : { label }))
  }
}

/** Lights the subject like the scene. Its drop shadow makes way for the cast one. */
export function relit(d: Doc): Doc {
  const relight = autoRelight(d.scene, toAssets(d))
  const next = { ...d, scene: { ...d.scene, relight } }
  return relight ? patchSubject(next, { shadow: { ...d.scene.subject.shadow, enabled: false } }) : next
}
