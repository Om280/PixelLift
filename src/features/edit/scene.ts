import { defaultScene } from '../../services/compositing'
import type { DepthMap, RelightSettings, Scene, SceneAssets, Tone } from '../../services/compositing/types'

/** A decoded layer image. `bounds` is the visible-pixel box as fractions of the image. */
export interface Asset {
  bitmap: ImageBitmap
  name: string
  width: number
  height: number
  hasAlpha: boolean
  bounds: { x: number; y: number; width: number; height: number }
  thumb: string
  tone: Tone
  /** Light of the photo it was cut from. */
  sourceTone?: Tone
  /** Filled in when the image is first used for relighting. */
  depth?: DepthMap
}

export type Aspect = 'original' | '1:1' | '4:5' | '16:9' | 'product'

/** Everything one undo step restores. */
export interface Doc {
  scene: Scene
  subject: Asset | null
  background: Asset | null
  backgroundIsSubjectSource: boolean
  /** Uncropped canvas size; aspect presets always crop from this, so they never shrink cumulatively. */
  base: { width: number; height: number }
  aspect: Aspect
  /** First opened file's name, for naming exports. */
  name: string
}

export const RATIOS = { '1:1': 1, '4:5': 4 / 5, '16:9': 16 / 9 } as const
const PRODUCT_FILL = 0.84 // about 8% padding on each side
const PRODUCT_MAX_SIDE = 4096 // stays inside every browser's canvas limit

export const toAssets = (d: Doc): SceneAssets => ({
  background: d.background?.bitmap ?? null,
  subject: d.subject?.bitmap ?? null,
  backgroundIsSubjectSource: d.backgroundIsSubjectSource,
  subjectDepth: d.subject?.depth,
  backgroundDepth: d.background?.depth,
  subjectTone: d.subject?.sourceTone,
})

export const patchSubject = (d: Doc, p: Partial<Scene['subject']>): Doc => ({ ...d, scene: { ...d.scene, subject: { ...d.scene.subject, ...p } } })
export const patchBackground = (d: Doc, p: Partial<Scene['background']>): Doc => ({ ...d, scene: { ...d.scene, background: { ...d.scene.background, ...p } } })

/** No effect while relighting is off. */
export const patchRelight = (d: Doc, p: Partial<RelightSettings>): Doc => (d.scene.relight ? { ...d, scene: { ...d.scene, relight: { ...d.scene.relight, ...p } } } : d)

export function aspectSize(base: { width: number; height: number }, aspect: Aspect) {
  if (aspect === 'original' || aspect === 'product') return { ...base }
  const r = RATIOS[aspect]
  return base.width / base.height > r
    ? { width: Math.round(base.height * r), height: base.height }
    : { width: base.width, height: Math.round(base.width / r) }
}

/** Cover-fit scale of the background and how far (canvas px) it can be panned each way. */
export function backgroundFit(scene: Scene, bg: { width: number; height: number }) {
  const odd = scene.background.quarterTurns % 2 === 1
  const w = odd ? bg.height : bg.width
  const h = odd ? bg.width : bg.height
  const cover = Math.max(scene.width / w, scene.height / h)
  const s = cover * scene.background.zoom
  return { cover, travelX: Math.max(0, (w * s - scene.width) / 2), travelY: Math.max(0, (h * s - scene.height) / 2) }
}

const clamp1 = (v: number) => Math.min(1, Math.max(-1, v))
/** Pan value for a pixel offset; no travel (sub-pixel) means nothing to pan. */
export const toPan = (offset: number, travel: number) => (travel < 0.5 ? 0 : clamp1(offset / travel))

/** Changes the canvas size around its centre, keeping the subject exactly where it was on the photo. `zoom` rescales it when no photo is showing. */
export function resizeCanvas(d: Doc, width: number, height: number, zoom = 1): Doc {
  const { scene } = d
  const next: Scene = { ...scene, width, height }
  const photo = scene.background.kind === 'image' ? d.background : null
  let q = zoom
  let from = { x: 0, y: 0 }
  let to = { x: 0, y: 0 }
  if (photo) {
    const a = backgroundFit(scene, photo)
    const b = backgroundFit(next, photo)
    q = b.cover / a.cover
    from = { x: scene.background.panX * a.travelX, y: scene.background.panY * a.travelY }
    const panX = toPan(from.x * q, b.travelX)
    const panY = toPan(from.y * q, b.travelY)
    to = { x: panX * b.travelX, y: panY * b.travelY }
    next.background = { ...scene.background, panX, panY }
  }
  const s = scene.subject
  const move = (p: { x: number; y: number }) => ({
    x: 0.5 + (((p.x - 0.5) * scene.width - from.x) * q + to.x) / width,
    y: 0.5 + (((p.y - 0.5) * scene.height - from.y) * q + to.y) / height,
  })
  next.subject = { ...s, ...move(s), scale: (s.scale * scene.width * q) / width }
  if (scene.relight) next.relight = { ...scene.relight, ...move(scene.relight) }
  return { ...d, scene: next }
}

export function setAspect(d: Doc, aspect: Aspect): Doc {
  const { width, height } = aspectSize(d.base, aspect)
  // A product shot has its own resolution, so going back must keep the subject's share of the frame, not its pixels.
  const zoom = d.aspect === 'product' ? Math.min(width, height) / d.scene.width : 1
  return { ...resizeCanvas(d, width, height, zoom), aspect }
}

/** Centre and scale that put the visible pixels at `cx`, with the given visible width in canvas px. */
function placeVisible(scene: Scene, a: Asset, visibleW: number, cx: number, cy: number) {
  const w = visibleW / a.bounds.width
  const h = (w * a.height) / a.width
  const flip = scene.subject.flipX ? -1 : 1
  return {
    x: (cx - (a.bounds.x + a.bounds.width / 2 - 0.5) * w * flip) / scene.width,
    y: (cy - (a.bounds.y + a.bounds.height / 2 - 0.5) * h) / scene.height,
    scale: w / scene.width,
    rotation: 0,
  }
}

/** A subject dropped on an unrelated photo: visible pixels 60% of the height, centred, standing near the bottom. */
export function placeOnPhoto(scene: Scene, a: Asset) {
  const ratio = (a.bounds.width * a.width) / (a.bounds.height * a.height)
  const vh = Math.min(scene.height * 0.6, (scene.width * 0.9) / ratio)
  return placeVisible(scene, a, vh * ratio, scene.width / 2, scene.height * 0.94 - vh / 2)
}

function emptyDoc(width: number, height: number, name: string): Doc {
  return { scene: defaultScene(width, height), subject: null, background: null, backgroundIsSubjectSource: false, base: { width, height }, aspect: 'original', name }
}

export function withBackground(d: Doc | null, a: Asset): Doc {
  const fresh = emptyDoc(a.width, a.height, d?.name ?? a.name)
  const scene: Scene = { ...fresh.scene, background: { ...fresh.scene.background, kind: 'image' } }
  if (!d) return { ...fresh, scene, background: a }
  scene.subject = d.scene.subject
  scene.harmonize = d.scene.harmonize
  scene.relight = d.scene.relight
  if (d.subject) scene.subject = { ...scene.subject, ...placeOnPhoto(scene, d.subject) }
  return { ...fresh, scene, background: a, subject: d.subject }
}

export function withSubject(d: Doc | null, a: Asset): Doc {
  if (d && d.scene.background.kind === 'image' && d.background) {
    const next: Doc = { ...d, subject: a, backgroundIsSubjectSource: false }
    return patchSubject(next, placeOnPhoto(d.scene, a))
  }
  // Nothing to stand on: the canvas becomes the cutout's own size, which is also exactly how it was framed.
  const fresh = emptyDoc(a.width, a.height, d?.name ?? a.name)
  const scene = d ? { ...d.scene, width: a.width, height: a.height, subject: { ...d.scene.subject, x: 0.5, y: 0.5, scale: 1, rotation: 0 } } : fresh.scene
  return { ...fresh, scene, subject: a, background: d?.background ?? null }
}

/** Opening a loose file: a picture with transparency is a subject, anything else a background. */
export const withFile = (d: Doc | null, a: Asset): Doc => (a.hasAlpha ? withSubject(d, a) : withBackground(d, a))

export function fromHandoff(subject: Asset, original: Asset, name: string): Doc {
  const d = withBackground(null, original)
  return { ...d, subject: { ...subject, sourceTone: original.tone }, backgroundIsSubjectSource: true, name }
}

export function withoutBackground(d: Doc): Doc {
  return { ...patchBackground(d, { kind: 'none' }), background: null, backgroundIsSubjectSource: false }
}

/** Quarter turn of the photo. The canvas turns with it; the subject keeps its place and pixel size. */
export function rotateBackground(d: Doc): Doc {
  if (!d.background) return d
  const { scene } = d
  const bg = scene.background
  const a = backgroundFit(scene, d.background)
  const base = { width: d.base.height, height: d.base.width }
  const size = d.aspect === 'product' ? { width: scene.width, height: scene.height } : aspectSize(base, d.aspect)
  // The mirror is applied after the turn, so a flipped photo needs the opposite step to turn clockwise on screen.
  const step = bg.flipX ? 3 : 1
  const next: Scene = { ...scene, ...size, background: { ...bg, quarterTurns: ((bg.quarterTurns + step) % 4) as 0 | 1 | 2 | 3 } }
  const b = backgroundFit(next, d.background)
  next.background.panX = toPan(-bg.panY * a.travelY, b.travelX)
  next.background.panY = toPan(bg.panX * a.travelX, b.travelY)
  next.subject = { ...scene.subject, scale: (scene.subject.scale * scene.width) / size.width }
  if (scene.relight) next.relight = { ...scene.relight, x: 1 - scene.relight.y, y: scene.relight.x } // the light belongs to the photo
  return { ...d, scene: next, base }
}

/** Mirrored in place: the visible crop flips instead of jumping to the photo's other side. */
export const flipBackground = (d: Doc): Doc =>
  patchBackground(patchRelight(d, { x: 1 - (d.scene.relight?.x ?? 0) }), { flipX: !d.scene.background.flipX, panX: -d.scene.background.panX || 0 })

/** Marketplace-style packshot: square, white, subject centred on its visible pixels, soft shadow. */
export function productShot(d: Doc): Doc {
  const a = d.subject
  if (!a) return d
  const vw = a.bounds.width * a.width
  const vh = a.bounds.height * a.height
  const side = Math.min(PRODUCT_MAX_SIDE, Math.max(1, Math.round(Math.max(vw, vh) / PRODUCT_FILL)))
  const scene: Scene = { ...d.scene, width: side, height: side, background: { ...d.scene.background, kind: 'color', color: '#ffffff' } }
  scene.relight = null
  scene.harmonize = { strength: 0, lightWrap: 0 } // true colours: do not tint the product towards white
  scene.subject = {
    ...scene.subject,
    ...placeVisible(scene, a, (side * PRODUCT_FILL * vw) / Math.max(vw, vh), side / 2, side / 2),
    shadow: { enabled: true, opacity: 28, blur: 3, offsetX: 0, offsetY: 1.5 },
  }
  return { ...d, scene, aspect: 'product' }
}
