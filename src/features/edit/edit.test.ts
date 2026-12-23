import { describe, expect, it, vi } from 'vitest'
import { angleDeg, boxCorners, cornerFactor, hitBox, normalizeDeg, rotateAbout, scaleAbout, snapDeg, snapToCentre, subjectBox } from './gestures'
import {
  aspectSize,
  backgroundFit,
  flipBackground,
  fromHandoff,
  patchBackground,
  patchRelight,
  patchSubject,
  productShot,
  rotateBackground,
  setAspect,
  withBackground,
  withFile,
  withSubject,
  withoutBackground,
  type Asset,
  type Doc,
} from './scene'
import { createEditStore } from './store'

const asset = (width: number, height: number, bounds = { x: 0, y: 0, width: 1, height: 1 }, hasAlpha = false) =>
  ({ bitmap: { close: vi.fn() } as unknown as ImageBitmap, name: `${width}.png`, width, height, hasAlpha, bounds, thumb: '', tone: { mean: 0.2, ambient: [1, 1, 1] } }) satisfies Asset
const cutout = () => asset(1000, 500, { x: 0.1, y: 0.2, width: 0.4, height: 0.6 }, true)
const box = (d: Doc) => subjectBox(d.scene, d.subject!)
const near = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('documents', () => {
  it('starts a handoff aligned with its own photo', () => {
    const d = fromHandoff(asset(800, 600, undefined, true), asset(800, 600), 'cat.jpg')
    expect(d.scene).toMatchObject({ width: 800, height: 600, subject: { x: 0.5, y: 0.5, scale: 1, rotation: 0 }, background: { kind: 'image' } })
    expect(d.backgroundIsSubjectSource).toBe(true)
    expect(d.name).toBe('cat.jpg')
  })

  it('opens transparent files as the subject and photos as the background', () => {
    expect(withFile(null, cutout())).toMatchObject({ background: null, scene: { width: 1000, height: 500, background: { kind: 'none' } } })
    expect(withFile(null, asset(300, 200))).toMatchObject({ subject: null, scene: { width: 300, height: 200, background: { kind: 'image' } } })
  })

  it.each([
    [false, 3000, 2000],
    [true, 3000, 2000],
    [false, 400, 2000],
  ])('places the subject on a new photo by its visible pixels (flip %s, %d×%d)', (flipX, w, h) => {
    const handoff = patchSubject(fromHandoff(cutout(), asset(1000, 500), 'a'), { flipX })
    const d = withBackground(handoff, asset(w, h))
    expect(d.backgroundIsSubjectSource).toBe(false)
    expect(d.scene).toMatchObject({ width: w, height: h })
    const b = box(d)
    near(b.cx, w / 2)
    near(b.cy + b.hh, h * 0.94)
    if (w > h) near(b.hh * 2, h * 0.6)
    else near(b.hw * 2, w * 0.9)
  })

  it('a replaced subject no longer belongs to the photo', () => {
    const d = withSubject(fromHandoff(cutout(), asset(1000, 500), 'a'), cutout())
    expect(d.backgroundIsSubjectSource).toBe(false)
    expect(withoutBackground(d)).toMatchObject({ background: null, scene: { background: { kind: 'none' } } })
  })
})

describe('canvas sizes', () => {
  it('crops to the longest usable side', () => {
    const base = { width: 3000, height: 2000 }
    expect(aspectSize(base, '1:1')).toEqual({ width: 2000, height: 2000 })
    expect(aspectSize(base, '4:5')).toEqual({ width: 1600, height: 2000 })
    expect(aspectSize(base, '16:9')).toEqual({ width: 3000, height: 1688 })
    expect(aspectSize({ width: 2000, height: 3000 }, '4:5')).toEqual({ width: 2000, height: 2500 })
  })

  it('keeps the subject on the photo through crops and returns exactly', () => {
    const start = patchSubject(fromHandoff(cutout(), asset(1000, 500), 'a'), { x: 0.3, y: 0.6 })
    const square = setAspect(start, '1:1')
    near(box(square).cx - 250, box(start).cx - 500)
    near(box(square).hw, box(start).hw)
    const back = setAspect(setAspect(square, '16:9'), 'original')
    expect(back.scene).toMatchObject({ width: 1000, height: 500 })
    near(back.scene.subject.x, 0.3)
    near(back.scene.subject.y, 0.6)
    near(back.scene.subject.scale, 1)
  })

  it('turns the canvas with the photo, and four turns are a no-op', () => {
    const start = patchBackground(withBackground(null, asset(1000, 500)), { zoom: 2, panX: 0.5, panY: -0.25 })
    let d = rotateBackground(start)
    expect(d.scene).toMatchObject({ width: 500, height: 1000, background: { quarterTurns: 1 } })
    near(d.scene.background.panX, 0.25)
    near(d.scene.background.panY, 0.5)
    for (let i = 0; i < 3; i++) d = rotateBackground(d)
    expect(d.scene).toEqual(start.scene)
    const flipped = rotateBackground(flipBackground(start))
    expect(flipped.scene.background.quarterTurns).toBe(3)
    expect(flipBackground(start).scene.background).toMatchObject({ flipX: true, panX: -0.5 })
  })

  it('makes a centred square product shot with 8% padding', () => {
    const d = productShot(fromHandoff(cutout(), asset(1000, 500), 'a'))
    expect(d.scene.width).toBe(d.scene.height)
    expect(d.scene.background).toMatchObject({ kind: 'color', color: '#ffffff' })
    expect(d.scene.subject.shadow.enabled).toBe(true)
    const b = box(d)
    near(b.cx, d.scene.width / 2)
    near(b.cy, d.scene.height / 2)
    near((Math.max(b.hw, b.hh) * 2) / d.scene.width, 0.84)
  })

  it('keeps the share of the frame when leaving a product shot, whatever the resolutions', () => {
    for (const bg of [asset(6000, 4000), asset(200, 100)]) {
      const shot = productShot(withBackground(withSubject(null, cutout()), bg))
      for (const id of ['1:1', '4:5', 'original'] as const) {
        const d = setAspect(shot, id)
        const b = box(d)
        near((Math.max(b.hw, b.hh) * 2) / Math.min(d.scene.width, d.scene.height), 0.84)
        near(b.cx, d.scene.width / 2)
      }
    }
  })

  it('has no pan travel when the photo exactly covers the canvas', () => {
    const d = withBackground(null, asset(1000, 500))
    expect(backgroundFit(d.scene, d.background!)).toEqual({ cover: 1, travelX: 0, travelY: 0 })
    expect(backgroundFit(patchBackground(d, { zoom: 2 }).scene, d.background!)).toMatchObject({ travelX: 500, travelY: 250 })
  })
})

describe('gestures', () => {
  const d = patchSubject(fromHandoff(cutout(), asset(1000, 500), 'a'), { rotation: 30, flipX: true, scale: 0.7 })
  const b = box(d)

  it('scales about the opposite corner, following the pointer', () => {
    const c = boxCorners(b)
    const to = { x: c[2].x + (c[2].x - c[0].x) * 0.5, y: c[2].y + (c[2].y - c[0].y) * 0.5 }
    const k = cornerFactor(c[0], c[2], to)
    near(k, 1.5)
    const next = boxCorners(box(patchSubject(d, scaleAbout(d.scene, c[0], k))))
    near(next[0].x, c[0].x)
    near(next[0].y, c[0].y)
    near(next[2].x, to.x)
    near(next[2].y, to.y)
  })

  it('never collapses or flips past the anchor', () => {
    const c = boxCorners(b)
    const k = cornerFactor(c[0], c[2], { x: c[0].x - 900, y: c[0].y - 900 })
    expect(k).toBe(0)
    expect(scaleAbout(d.scene, c[0], k).scale).toBeGreaterThan(0)
  })

  it('rotates around the visible centre', () => {
    const n = box(patchSubject(d, rotateAbout(d.scene, { x: b.cx, y: b.cy }, 110)))
    near(n.cx, b.cx)
    near(n.cy, b.cy)
    near(n.rot, (110 * Math.PI) / 180)
  })

  it('snaps angles and normalises them', () => {
    expect(snapDeg(52)).toBe(45)
    expect(normalizeDeg(270)).toBe(-90)
    expect(normalizeDeg(-360)).toBe(0)
    expect(angleDeg({ x: 0, y: 0 }, { x: 0, y: 5 })).toBe(90)
  })

  it('hits the rotated box, not its bounding rectangle', () => {
    expect(hitBox(b, { x: b.cx, y: b.cy })).toBe(true)
    const c = boxCorners(b)
    const minX = Math.min(...c.map((p) => p.x))
    const minY = Math.min(...c.map((p) => p.y))
    expect(hitBox(b, { x: minX + 1, y: minY + 1 })).toBe(false)
  })

  it('snaps each axis to the centre independently', () => {
    expect(snapToCentre(d.scene, { ...b, cx: 504, cy: 100 }, 6)).toEqual({ dx: -4, dy: 0, x: true, y: false })
  })
})

describe('history', () => {
  const open = () => {
    const s = createEditStore()
    s.open(withBackground(null, asset(100, 100)))
    return s
  }
  const blur = (v: number) => (d: Doc) => patchBackground(d, { blur: v })

  it('records one step per drag and none for a no-op', () => {
    const s = open()
    const panel = vi.fn()
    s.subscribe(panel)
    for (let i = 1; i <= 20; i++) s.preview(blur(i))
    expect(panel).not.toHaveBeenCalled()
    s.commit()
    expect(panel).toHaveBeenCalledTimes(1)
    s.preview(blur(5))
    s.preview(blur(20))
    s.commit()
    expect(panel).toHaveBeenCalledTimes(1)
    s.undo()
    expect(s.live()!.scene.background.blur).toBe(0)
    expect(s.snapshot().canUndo).toBe(false)
    s.redo()
    expect(s.live()!.scene.background.blur).toBe(20)
  })

  it('joins a burst into one step', () => {
    vi.useFakeTimers()
    const s = open()
    for (let i = 1; i < 5; i++) {
      s.preview(blur(i))
      s.commitSoon()
      vi.advanceTimersByTime(100)
    }
    vi.runAllTimers()
    s.undo()
    expect(s.live()!.scene.background.blur).toBe(0)
    vi.useRealTimers()
  })

  it('a new edit drops redo, and undo waits for a running gesture', () => {
    const s = open()
    s.edit(blur(1))
    s.undo()
    s.edit(blur(2))
    expect(s.snapshot().canRedo).toBe(false)
    s.setDragging(true)
    s.undo()
    expect(s.live()!.scene.background.blur).toBe(2)
  })

  it('caps history', () => {
    const s = open()
    for (let i = 1; i <= 80; i++) s.edit(blur(i))
    let n = 0
    while (s.snapshot().canUndo) {
      s.undo()
      n++
    }
    expect(n).toBe(60)
  })

  it('keeps images that undo needs and closes the rest', () => {
    const s = createEditStore()
    const photos = Array.from({ length: 9 }, () => asset(100, 100))
    for (const p of photos) s.open(withBackground(s.live(), p))
    expect(photos[0].bitmap.close).toHaveBeenCalled()
    expect(photos[7].bitmap.close).not.toHaveBeenCalled()
    s.undo()
    expect(s.live()!.background).toBe(photos[7])
    s.clear()
    for (const p of photos) expect(p.bitmap.close).toHaveBeenCalledTimes(1)
  })
})

describe('relight settings', () => {
  const lit = (d: Doc): Doc => ({ ...d, scene: { ...d.scene, relight: { strength: 100, x: 0.25, y: 0.5, depth: 0, softness: 50, shadow: 80, reflection: 0 } } })

  it('keeps the light at the same spot of the photo when the canvas is cropped', () => {
    const d = lit(withBackground(null, asset(1600, 900)))
    const cropped = setAspect(d, '1:1')
    // The crop cuts 350 px off the left, so 400 px in becomes 50 px in.
    expect(cropped.scene.relight!.x).toBeCloseTo(50 / 900)
    expect(setAspect(cropped, 'original').scene.relight!.x).toBeCloseTo(0.25)
  })

  it('moves the light with the photo when that is mirrored or turned', () => {
    const d = lit(withBackground(null, asset(1600, 900)))
    d.scene.relight!.y = 0.1
    expect(flipBackground(d).scene.relight!.x).toBeCloseTo(0.75)
    expect(flipBackground(flipBackground(d)).scene.relight).toEqual(d.scene.relight)
    expect(rotateBackground(d).scene.relight).toMatchObject({ x: 0.9, y: 0.25 })
    expect([1, 2, 3, 4].reduce(rotateBackground, d).scene.relight!.x).toBeCloseTo(0.25)
  })

  it('changes nothing while relighting is off, and a product shot turns it off', () => {
    const d = withSubject(withBackground(null, asset(1600, 900)), asset(400, 800))
    expect(patchRelight(d, { x: 1 })).toBe(d)
    expect(productShot(lit(d)).scene.relight).toBeNull()
  })
})
