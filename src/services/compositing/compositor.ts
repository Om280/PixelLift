import { blurInto, blurPlane, detailOf, sharpen, toPlanes } from './blur'
import {
  adjuster,
  applyLut,
  bakeLut,
  castShare,
  clamp,
  labStats,
  matcher,
  planTransfer,
  toLab,
  type LabStats,
  type Transfer,
} from './color'
import { distanceOutside, opaqueBounds, rimMask } from './shape'
import type { BackgroundLayer, Compositor, HarmonizeSettings, RenderOptions, Scene, SceneAssets, SubjectLayer } from './types'

type Canvas = OffscreenCanvas | HTMLCanvasElement
type Ctx = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D
type Layer = ImageBitmap | Canvas

/** Colour statistics and light wrap use a copy of this size, so preview and export get identical results. */
const THUMB_SIDE = 96
const RIM_SIDE = 400
const OUTLINE_FIELD_SIDE = 800
/** Background blur (Gaussian sigma) at 100, as a share of the shorter side. */
const MAX_BLUR = 0.05

function makeCanvas(width: number, height: number, forReading = false): Ctx {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  const canvas: Canvas =
    typeof OffscreenCanvas === 'undefined'
      ? Object.assign(document.createElement('canvas'), { width: w, height: h })
      : new OffscreenCanvas(w, h)
  const ctx = canvas.getContext('2d', { willReadFrequently: forReading }) as Ctx | null
  if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.')
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

const readAll = (ctx: Ctx) => ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height)

/** Keeps the last few results per stage: a before/after view renders two variants on every tick. */
class StageCache {
  private slots = new Map<string, { key: string; value: unknown }[]>()

  get<T>(slot: string, key: unknown[], make: () => T, keep = 3): T {
    const id = JSON.stringify(key)
    const entry = this.slots.get(slot)?.find((e) => e.key === id) ?? { key: id, value: make() }
    // Read the slot again: `make` may have added entries of its own.
    const others = (this.slots.get(slot) ?? []).filter((e) => e !== entry)
    this.slots.set(slot, [entry, ...others].slice(0, keep))
    return entry.value as T
  }

  clear() {
    this.slots.clear()
  }
}

const ids = new WeakMap<object, number>()
let nextId = 1
function idOf(o: object): number {
  let id = ids.get(o)
  if (!id) ids.set(o, (id = nextId++))
  return id
}

/**
 * A copy of `bmp` at least as large as `scale` needs, in √2 steps so resizing rarely rebuilds it. Never enlarged.
 * Layers whose pixels get read stay in main memory, because fetching them back from the GPU is slow.
 */
function layerFor(cache: StageCache, slot: string, bmp: ImageBitmap, scale: number, forReading: boolean): Layer {
  const build = (step: number): Layer => {
    if (step <= 0) return bmp
    return cache.get(
      `${slot}:size`,
      [idOf(bmp), step, forReading],
      () => {
        // At most half per draw keeps fine detail from shimmering; odd steps share the chain of even ones.
        const ctx = makeCanvas(bmp.width * 2 ** (-step / 2), bmp.height * 2 ** (-step / 2), forReading)
        ctx.drawImage(build(step % 2 ? step - 1 : step - 2), 0, 0, ctx.canvas.width, ctx.canvas.height)
        return ctx.canvas
      },
      12,
    )
  }
  return build(Math.floor(-2 * Math.log2(scale)))
}

/** Sharpens `img`, using detail measured on the unadjusted `source` identified by `key`. `short` is the layer's shorter side. */
function sharpenLayer(cache: StageCache, slot: string, key: unknown[], source: ImageData, img: ImageData, amount: number, short: number) {
  if (amount <= 0) return
  const detail = () => detailOf(source, 0.0012 * short)
  sharpen(img, cache.get(`${slot}:detail`, key, detail), amount)
}

/** Alpha 0–1 of the subject drawn at `w`×`h` with transparent padding around it. */
function alphaPlane(cache: StageCache, bmp: ImageBitmap, w: number, h: number, pad: number) {
  const ctx = makeCanvas(w + 2 * pad, h + 2 * pad, true)
  ctx.drawImage(layerFor(cache, 'subject', bmp, w / bmp.width, true), pad, pad, w, h)
  const { data, width, height } = readAll(ctx)
  const alpha = new Float32Array(width * height)
  for (let p = 0; p < alpha.length; p++) alpha[p] = data[p * 4 + 3] / 255
  return { alpha, width, height }
}

function alphaCanvas(width: number, height: number, alpha: Float32Array, color?: string): Canvas {
  const ctx = makeCanvas(width, height)
  const img = ctx.createImageData(width, height)
  for (let p = 0; p < alpha.length; p++) img.data[p * 4 + 3] = alpha[p] * 255
  ctx.putImageData(img, 0, 0)
  if (color) {
    ctx.globalCompositeOperation = 'source-in'
    ctx.fillStyle = color
    ctx.fillRect(0, 0, width, height)
  }
  return ctx.canvas
}

// ---------- Background ----------

/** Draws `img` where the background photo goes, stretched to the photo's own proportions. */
function drawPhoto(ctx: Ctx, cache: StageCache, slot: string, img: ImageBitmap, photo: ImageBitmap, bg: BackgroundLayer, forReading: boolean) {
  const { width: W, height: H } = ctx.canvas
  const turned = bg.quarterTurns % 2 === 1
  const pw = turned ? photo.height : photo.width
  const ph = turned ? photo.width : photo.height
  const s = Math.max(W / pw, H / ph) * Math.max(1, bg.zoom)
  const w = photo.width * s
  const h = photo.height * s
  ctx.setTransform(bg.flipX ? -1 : 1, 0, 0, 1, W / 2 + (bg.panX * (pw * s - W)) / 2, H / 2 + (bg.panY * (ph * s - H)) / 2)
  ctx.rotate((bg.quarterTurns * Math.PI) / 2)
  ctx.drawImage(layerFor(cache, slot, img, Math.max(w / img.width, h / img.height), forReading), -w / 2, -h / 2, w, h)
  ctx.resetTransform()
}

/** Where the subject sits in the background photo itself, as alpha 0–255 at `w`×`h`. */
function subjectInPhoto(cache: StageCache, scene: Scene, photo: ImageBitmap, subject: ImageBitmap, w: number, h: number) {
  const ctx = makeCanvas(w, h, true)
  drawPhoto(ctx, cache, 'subject', subject, photo, scene.background, true)
  const { data } = readAll(ctx)
  return Uint8Array.from({ length: data.length / 4 }, (_, p) => data[p * 4 + 3])
}

/** The finished background; may be smaller than `w`×`h` when blurred, to be stretched. Null when transparent. */
function renderBackground(cache: StageCache, slot: 'background' | 'thumb', scene: Scene, assets: SceneAssets, w: number, h: number): Canvas | null {
  const bg = scene.background
  const photo = assets.background
  const forReading = slot === 'thumb'
  if (bg.kind === 'color') {
    return cache.get(slot, [bg.color], () => {
      const ctx = makeCanvas(1, 1, forReading)
      ctx.fillStyle = bg.color
      ctx.fillRect(0, 0, 1, 1)
      return ctx.canvas
    })
  }
  if (bg.kind === 'none' || !photo) return null
  const hide = assets.backgroundIsSubjectSource && bg.blur > 0 ? assets.subject : null
  const { kind: _kind, color: _color, ...look } = bg
  return cache.get(slot, [look, w, h, idOf(photo), hide && idOf(hide)], () => {
    const sigma = (bg.blur / 100) * MAX_BLUR * Math.min(w, h)
    // A strong blur has no fine detail, so it is computed small and stretched. Steps of √2 let the blur slider reuse the photo.
    const shrink = sigma > 2 ? 2 ** (-Math.floor(2 * Math.log2(sigma / 2)) / 2) : 1
    const { adjust, blur: _blur, ...place } = bg
    const at = [place, w, h, shrink, idOf(photo)]
    const draw = (inMemory: boolean) => {
      const ctx = makeCanvas(w * shrink, h * shrink, inMemory)
      drawPhoto(ctx, cache, 'photo', photo, photo, bg, inMemory)
      return ctx
    }
    const fn = adjuster(adjust)
    if (!fn && !adjust.sharpen && !sigma) return draw(forReading).canvas

    const px = cache.get(`${slot}:pixels`, at, () => readAll(draw(true)))
    const out = makeCanvas(px.width, px.height, forReading)
    const adjusted = () => {
      const img = out.createImageData(px.width, px.height)
      if (fn) applyLut(px.data, img.data, cache.get('background:lut', [adjust], () => bakeLut([fn])))
      else img.data.set(px.data)
      sharpenLayer(cache, slot, at, px, img, adjust.sharpen, Math.min(px.width, px.height))
      return img
    }
    let img: ImageData
    if (sigma > 0) {
      const planes = cache.get(`${slot}:planes`, [at, adjust, hide && idOf(hide)], () =>
        toPlanes(adjusted(), hide ? subjectInPhoto(cache, scene, photo, hide, px.width, px.height) : undefined),
      )
      img = out.createImageData(px.width, px.height)
      blurInto(img, planes, sigma * shrink)
    } else {
      img = adjusted()
    }
    out.putImageData(img, 0, 0)
    return out.canvas
  })
}

// ---------- Colour matching ----------

/** Small copies used to measure the scene. Null when there is nothing to match. */
function measure(cache: StageCache, scene: Scene, assets: SceneAssets) {
  const { subject, background } = assets
  if (!subject) return null
  const k = THUMB_SIDE / Math.max(scene.width, scene.height)
  const w = Math.max(1, Math.round(scene.width * k))
  const h = Math.max(1, Math.round(scene.height * k))
  const drawn = renderBackground(cache, 'thumb', scene, assets, w, h)
  if (!drawn) return null
  const { color, kind, ...look } = scene.background
  const isSource = kind === 'image' && assets.backgroundIsSubjectSource && background !== null
  const target = cache.get('target', [kind, color, look, w, h, idOf(subject), background && idOf(background), isSource], () => {
    const ctx = makeCanvas(w, h, true)
    ctx.drawImage(drawn, 0, 0, w, h)
    const img = readAll(ctx)
    return {
      img,
      lab: toLab(img),
      // The subject must not be matched to its own pixels in the photo.
      own: isSource ? subjectInPhoto(cache, scene, background, subject, w, h) : null,
    }
  })
  const own = cache.get('subject:stats', [idOf(subject)], () => {
    const f = Math.min(1, THUMB_SIDE / Math.max(subject.width, subject.height))
    const ctx = makeCanvas(subject.width * f, subject.height * f, true)
    ctx.drawImage(layerFor(cache, 'subject', subject, f, true), 0, 0, ctx.canvas.width, ctx.canvas.height)
    const img = readAll(ctx)
    return { stats: labStats(img), bounds: opaqueBounds(img), width: img.width, height: img.height }
  })
  if (!own.stats || !own.bounds) return null
  return { target, subject: own.stats, bounds: own.bounds, thumb: own, w, h }
}

type Measured = NonNullable<ReturnType<typeof measure>>

/** Lab statistics of the background, weighted towards where the subject sits. */
function targetStats(m: Measured, layer: SubjectLayer): LabStats | null {
  const { bounds, thumb, w, h, target } = m
  const unit = (layer.scale * w) / thumb.width
  const dx = (bounds.x + bounds.width / 2 - thumb.width / 2) * unit * (layer.flipX ? -1 : 1)
  const dy = (bounds.y + bounds.height / 2 - thumb.height / 2) * unit
  const cos = Math.cos((layer.rotation * Math.PI) / 180)
  const sin = Math.sin((layer.rotation * Math.PI) / 180)
  const cx = clamp(layer.x * w + dx * cos - dy * sin, 0, w)
  const cy = clamp(layer.y * h + dx * sin + dy * cos, 0, h)
  const reach = (Math.hypot(bounds.width, bounds.height) * unit) / 2 + 0.12 * Math.min(w, h)
  const weights = new Float32Array(w * h)
  for (let p = 0; p < weights.length; p++) {
    const d2 = (((p % w) - cx) ** 2 + (Math.floor(p / w) - cy) ** 2) / reach ** 2
    // The floor lets the mood of the whole scene count a little.
    weights[p] = (0.06 + Math.exp(-d2)) * (target.own ? 1 - target.own[p] / 255 : 1)
  }
  return labStats(target.img, weights, target.lab)
}

// ---------- Subject ----------

interface Placement {
  cx: number
  cy: number
  w: number
  h: number
}

/** The part of the subject image a layer covers, as fractions of that image; shadows and outlines reach beyond it. */
interface Part {
  x: number
  y: number
  w: number
  h: number
}
const WHOLE: Part = { x: 0, y: 0, w: 1, h: 1 }

const padded = (padX: number, padY: number): Part => ({ x: -padX, y: -padY, w: 1 + 2 * padX, h: 1 + 2 * padY })

function drawPlaced(ctx: Ctx, img: Layer, layer: SubjectLayer, at: Placement, part = WHOLE) {
  ctx.translate(at.cx, at.cy)
  ctx.rotate((layer.rotation * Math.PI) / 180)
  if (layer.flipX) ctx.scale(-1, 1)
  ctx.drawImage(img, (part.x - 0.5) * at.w, (part.y - 0.5) * at.h, part.w * at.w, part.h * at.h)
  ctx.resetTransform()
}

function renderSubject(
  cache: StageCache,
  subject: ImageBitmap,
  { adjust }: SubjectLayer,
  at: Placement,
  transfer: Transfer | null,
): { img: Layer; part: Part } {
  // The match is measured on the untouched subject and applied last, so it does not undo the user's own adjustments.
  const fns = [adjuster(adjust), transfer && matcher(transfer)].filter((fn) => fn !== null)
  const perPixel = fns.length > 0 || adjust.sharpen > 0
  const src = layerFor(cache, 'subject', subject, at.w / subject.width, perPixel)
  if (!perPixel) return { img: src, part: WHOLE }
  const size = [idOf(subject), src.width, src.height]
  // Cutouts are mostly empty, so only the box around the visible pixels is processed.
  const { px, part } = cache.get('subject:pixels', size, () => {
    const ctx = makeCanvas(src.width, src.height, true)
    ctx.drawImage(src, 0, 0)
    const box = opaqueBounds(readAll(ctx)) ?? { x: 0, y: 0, width: 1, height: 1 }
    const x = Math.max(0, box.x - 2)
    const y = Math.max(0, box.y - 2)
    const w = Math.min(src.width, box.x + box.width + 2) - x
    const h = Math.min(src.height, box.y + box.height + 2) - y
    return {
      px: ctx.getImageData(x, y, w, h),
      part: { x: x / src.width, y: y / src.height, w: w / src.width, h: h / src.height },
    }
  })
  const img = cache.get('subject', [size, adjust, transfer], () => {
    const ctx = makeCanvas(px.width, px.height)
    const out = ctx.createImageData(px.width, px.height)
    if (fns.length) applyLut(px.data, out.data, bakeLut(fns))
    else out.data.set(px.data)
    sharpenLayer(cache, 'subject', size, px, out, adjust.sharpen, Math.min(src.width, src.height))
    ctx.putImageData(out, 0, 0)
    return ctx.canvas
  })
  return { img, part }
}

function drawShadow(ctx: Ctx, cache: StageCache, subject: ImageBitmap, layer: SubjectLayer, at: Placement, unit: number) {
  const { shadow } = layer
  const sigma = (shadow.blur * unit) / 2 // like CSS, where the blur length is two sigmas
  const f = Math.min(1, 4 / sigma, subject.width / at.w)
  const w = Math.max(1, Math.round(at.w * f))
  const h = Math.max(1, Math.round(at.h * f))
  const pad = Math.ceil(3 * sigma * f) + 2
  const canvas = cache.get('shadow', [idOf(subject), w, h, pad, sigma * f], () => {
    const { alpha, width, height } = alphaPlane(cache, subject, w, h, pad)
    blurPlane(alpha, width, height, sigma * f)
    return alphaCanvas(width, height, alpha)
  })
  ctx.globalAlpha = clamp(shadow.opacity / 100, 0, 1)
  const moved = { ...at, cx: at.cx + shadow.offsetX * unit, cy: at.cy + shadow.offsetY * unit }
  drawPlaced(ctx, canvas, layer, moved, padded(pad / w, pad / h))
  ctx.globalAlpha = 1
}

function drawOutline(ctx: Ctx, cache: StageCache, subject: ImageBitmap, layer: SubjectLayer, at: Placement, unit: number) {
  const { width, color } = layer.outline
  const stroke = width * unit
  const long = Math.max(at.w, at.h)
  // Room around the subject, doubled in steps so the width slider reuses the distance field.
  const room = 0.02 * 2 ** Math.max(0, Math.ceil(Math.log2((stroke / long + 0.005) / 0.02)))
  const inner = OUTLINE_FIELD_SIDE / (1 + 2 * room)
  const fw = Math.max(1, Math.round((inner * at.w) / long))
  const fh = Math.max(1, Math.round((inner * at.h) / long))
  const pad = Math.ceil(room * inner) + 1
  const field = cache.get('outline:field', [idOf(subject), fw, fh, pad], () => {
    const { alpha, width: W, height: H } = alphaPlane(cache, subject, fw, fh, pad)
    // Smoothing the edge by about one source pixel, then the distances, removes stair steps from the stroke.
    blurPlane(alpha, W, H, Math.max(0.7, fw / subject.width))
    const distance = distanceOutside(alpha, W, H)
    blurPlane(distance, W, H, 1)
    return { distance, W, H }
  })
  const { distance, W, H } = field
  // The distance changes smoothly, so stretching it to the drawn size gives a clean edge at any resolution.
  const size = Math.min(long / inner, (1.25 * Math.max(ctx.canvas.width, ctx.canvas.height)) / Math.max(W, H))
  const cw = Math.max(1, Math.round(W * size))
  const ch = Math.max(1, Math.round(H * size))
  const reach = (stroke * inner) / long + 0.5 // distances start at the centre of the last inside pixel
  const canvas = cache.get('outline', [idOf(subject), cw, ch, reach, W, H, color], () => {
    const alpha = new Float32Array(cw * ch)
    for (let py = 0; py < ch; py++) {
      const y = clamp(((py + 0.5) * H) / ch - 0.5, 0, H - 1.001)
      const row = (y | 0) * W
      const fy = y % 1
      for (let px = 0; px < cw; px++) {
        const x = clamp(((px + 0.5) * W) / cw - 0.5, 0, W - 1.001)
        const i = row + (x | 0)
        if (distance[i] > reach + 3) continue
        const fx = x % 1
        const top = distance[i] * (1 - fx) + distance[i + 1] * fx
        const bottom = distance[i + W] * (1 - fx) + distance[i + W + 1] * fx
        alpha[py * cw + px] = clamp((reach - top * (1 - fy) - bottom * fy) * size + 0.5, 0, 1)
      }
    }
    return alphaCanvas(cw, ch, alpha, color)
  })
  drawPlaced(ctx, canvas, layer, at, padded((W / fw - 1) / 2, (H / fh - 1) / 2))
}

/** Bleeds blurred background light into the subject's inner rim. Screen blending makes bright scenes glow and dark ones barely show. */
function drawLightWrap(ctx: Ctx, cache: StageCache, m: Measured, subject: ImageBitmap, painted: ReturnType<typeof renderSubject>, scene: Scene, at: Placement) {
  const amount = clamp(scene.harmonize.lightWrap / 100, 0, 1)
  const rim = cache.get('rim', [idOf(subject)], () => {
    const f = Math.min(1, RIM_SIDE / Math.max(subject.width, subject.height))
    const { alpha, width, height } = alphaPlane(cache, subject, Math.round(subject.width * f), Math.round(subject.height * f), 0)
    const thickness = 0.03 * Math.min(m.bounds.width / m.thumb.width * width, m.bounds.height / m.thumb.height * height)
    return alphaCanvas(width, height, rimMask(alpha, width, height, thickness))
  })
  const glow = cache.get('glow', [idOf(m.target)], () => {
    const { width, height } = m.target.img
    const out = makeCanvas(width, height)
    const img = out.createImageData(width, height)
    blurInto(img, toPlanes(m.target.img, m.target.own ?? undefined), 0.05 * Math.min(width, height))
    out.putImageData(img, 0, 0)
    return out.canvas
  })
  const { width, height } = ctx.canvas
  const scratch = cache.get('scratch', [width, height], () => makeCanvas(width, height))
  scratch.globalCompositeOperation = 'copy'
  drawPlaced(scratch, rim, scene.subject, at)
  scratch.globalCompositeOperation = 'source-in'
  scratch.drawImage(glow, 0, 0, width, height)
  scratch.globalCompositeOperation = 'destination-in'
  drawPlaced(scratch, painted.img, scene.subject, at, painted.part)
  ctx.globalAlpha = amount * 0.35
  ctx.drawImage(scratch.canvas, 0, 0)
  ctx.globalAlpha = amount * 0.75
  ctx.globalCompositeOperation = 'screen'
  ctx.drawImage(scratch.canvas, 0, 0)
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = 1
}

export function createCompositor(): Compositor {
  const preview = new StageCache()

  function render(target: HTMLCanvasElement, scene: Scene, assets: SceneAssets, options: RenderOptions = {}) {
    // Exports get their own cache, so full-size layers are freed at once and the preview stays warm.
    const cache = options.maxSide ? preview : new StageCache()
    const k = Math.min(1, (options.maxSide ?? Infinity) / Math.max(scene.width, scene.height))
    const w = Math.max(1, Math.round(scene.width * k))
    const h = Math.max(1, Math.round(scene.height * k))
    if (target.width !== w) target.width = w
    if (target.height !== h) target.height = h
    const ctx = target.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D is unavailable in this browser.')
    ctx.clearRect(0, 0, w, h)
    ctx.imageSmoothingQuality = 'high'

    const background = renderBackground(cache, 'background', scene, assets, w, h)
    if (background) ctx.drawImage(background, 0, 0, w, h)

    const { subject } = assets
    const layer = scene.subject
    if (!subject || layer.scale <= 0) return
    const drawnW = layer.scale * w
    const at = { cx: layer.x * w, cy: layer.y * h, w: drawnW, h: (drawnW * subject.height) / subject.width }
    const unit = Math.min(w, h) / 100

    if (layer.shadow.enabled && layer.shadow.opacity > 0) drawShadow(ctx, cache, subject, layer, at, unit)
    if (layer.outline.enabled && layer.outline.width > 0) drawOutline(ctx, cache, subject, layer, at, unit)

    const { strength, lightWrap } = scene.harmonize
    const measured = !options.withoutHarmonize && (strength > 0 || lightWrap > 0) ? measure(cache, scene, assets) : null
    const stats = measured && strength > 0 ? targetStats(measured, layer) : null
    const transfer = measured && stats ? planTransfer(measured.subject, stats, strength) : null
    const painted = renderSubject(cache, subject, layer, at, transfer)
    drawPlaced(ctx, painted.img, layer, at, painted.part)
    if (measured && lightWrap > 0) drawLightWrap(ctx, cache, measured, subject, painted, scene, at)
  }

  return { render, dispose: () => preview.clear() }
}

/** Settings measured from the images: the further the subject's light and colour are from the scene, the stronger the match. */
export function autoHarmonize(scene: Scene, assets: SceneAssets): { harmonize: HarmonizeSettings; shadow: SubjectLayer['shadow'] } {
  const { shadow } = scene.subject
  const measured = measure(new StageCache(), scene, assets)
  const stats = measured && targetStats(measured, scene.subject)
  // In its own photo the subject already has the right light, and nothing behind it needs a new shadow.
  if (!stats || measured.target.own) return { harmonize: { strength: 0, lightWrap: 0 }, shadow }
  const [dL, dA, dB] = stats.mean.map((v, i) => v - measured.subject.mean[i])
  // A vivid subject in a grey room is not a mismatch: only count the tint it would take on.
  const mismatch = Math.hypot(dL * 0.7, Math.hypot(dA, dB) * castShare(measured.subject.mean[1], measured.subject.mean[2]))

  // Which side the light comes from: the balance point of brightness across the background.
  const { data, width } = measured.target.img
  let sum = 0
  let side = 0
  for (let p = 0; p < data.length / 4; p++) {
    const y = data[p * 4] + 2 * data[p * 4 + 1] + data[p * 4 + 2]
    sum += y
    side += y * (((p % width) + 0.5) / width - 0.5)
  }
  const light = sum ? side / sum : 0
  return {
    harmonize: {
      // Above about 60, skin turns ashy in dark blue scenes (checked on real portraits).
      strength: Math.round(clamp(30 + mismatch * 1.2, 30, 60)),
      lightWrap: Math.round(clamp(15 + stats.mean[0] * 0.25, 15, 40)),
    },
    shadow: {
      enabled: true,
      opacity: Math.round(clamp(55 - stats.mean[0] * 0.25, 30, 55)),
      blur: 4,
      offsetX: Math.round(clamp(-light * 20, -2, 2) * 10) / 10,
      offsetY: 1.5,
    },
  }
}
