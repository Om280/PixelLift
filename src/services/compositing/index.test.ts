import { describe, expect, it } from 'vitest'
import { blurInto, blurPlane, detailOf, sharpen, toPlanes } from './blur'
import { adjustPixels, labStats, labToRgb, matchColor, rgbToLab, type Vec3 } from './color'
import { NEUTRAL_ADJUSTMENTS, defaultScene, hitSubject, opaqueBounds, subjectCorners, type Adjustments } from './index'
import { distanceOutside, rimMask } from './shape'

type RGBA = [number, number, number, number]

function image(width: number, height: number, at: (x: number, y: number) => RGBA) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let p = 0; p < width * height; p++) data.set(at(p % width, Math.floor(p / width)), p * 4)
  return { data, width, height, colorSpace: 'srgb' } as ImageData
}

const chroma = ([, a, b]: Vec3) => Math.hypot(a, b)
const lab = (d: ArrayLike<number>) => rgbToLab([d[0] / 255, d[1] / 255, d[2] / 255])
const adjusted = (c: [number, number, number], change: Partial<Adjustments>) =>
  adjustPixels(new Uint8ClampedArray([...c, 255]), { ...NEUTRAL_ADJUSTMENTS, ...change })

describe('Lab', () => {
  it('round-trips and knows the reference points', () => {
    for (let r = 0; r <= 255; r += 51)
      for (let g = 0; g <= 255; g += 51)
        for (let b = 0; b <= 255; b += 51)
          labToRgb(rgbToLab([r / 255, g / 255, b / 255])).forEach((v, i) => expect(v * 255).toBeCloseTo([r, g, b][i], 1))
    rgbToLab([1, 1, 1]).forEach((v, i) => expect(v).toBeCloseTo([100, 0, 0][i], 1))
    rgbToLab([1, 0, 0]).forEach((v, i) => expect(v).toBeCloseTo([53.24, 80.09, 67.2][i], 0))
  })
})

describe('adjustments', () => {
  const colour: [number, number, number] = [150, 110, 80]

  it('leaves pixels untouched when neutral', () => {
    const img = image(16, 16, (x, y) => [x * 16, y * 16, 90, x * 17])
    expect(adjustPixels(img.data, NEUTRAL_ADJUSTMENTS)).toEqual(img.data)
  })

  it('moves each slider the right way', () => {
    const L = lab(colour)[0]
    expect(lab(adjusted(colour, { exposure: 50 }))[0]).toBeGreaterThan(L + 5)
    expect(lab(adjusted(colour, { exposure: -50 }))[0]).toBeLessThan(L - 5)
    expect(chroma(lab(adjusted(colour, { saturation: 50 })))).toBeGreaterThan(chroma(lab(colour)) + 5)
    expect(chroma(lab(adjusted(colour, { saturation: -100 })))).toBeLessThan(1)
    expect(lab(adjusted(colour, { warmth: 50 }))[2]).toBeGreaterThan(lab(colour)[2] + 5)
    expect(lab(adjusted(colour, { warmth: -50 }))[2]).toBeLessThan(lab(colour)[2] - 5)
    const spread = (contrast: number) =>
      adjusted([200, 200, 200], { contrast })[0] - adjusted([60, 60, 60], { contrast })[0]
    expect(spread(50)).toBeGreaterThan(150)
    expect(spread(-50)).toBeLessThan(130)
  })

  it('keeps black and white when brightening, and never touches transparent pixels', () => {
    expect([...adjusted([255, 255, 255], { exposure: 100 })]).toEqual([255, 255, 255, 255])
    expect([...adjusted([0, 0, 0], { exposure: 100 })]).toEqual([0, 0, 0, 255])
    expect([...adjustPixels(new Uint8ClampedArray([9, 80, 200, 0]), { ...NEUTRAL_ADJUSTMENTS, exposure: 80 })]).toEqual([9, 80, 200, 0])
  })

  it('sharpens edges without dark fringes next to transparent pixels', () => {
    const edge = image(24, 8, (x) => (x < 12 ? [90, 90, 90, 255] : [160, 160, 160, 255]))
    sharpen(edge, detailOf(edge, 1), 100)
    expect(edge.data[11 * 4]).toBeLessThan(85)
    expect(edge.data[12 * 4]).toBeGreaterThan(165)
    const cutout = image(24, 8, (x) => (x < 12 ? [90, 90, 90, 255] : [0, 0, 0, 0]))
    sharpen(cutout, detailOf(cutout, 1), 100)
    expect(cutout.data[11 * 4]).toBe(90)
  })
})

describe('colour matching', () => {
  const grey = image(16, 16, (x, y) => [100 + x * 5, 100 + x * 5, 100 + y * 5, y === 0 ? 0 : 255])
  const sunset = image(16, 16, (x, y) => [180 + x * 4, 100 + y * 5, 50 + y * 3, 255])
  const night = image(16, 16, (x, y) => [10 + x, 20 + y * 2, 60 + x * 3, 255])

  it('moves the mean towards the target and is the identity at 0', () => {
    const own = labStats(grey)!
    for (const scene of [sunset, night]) {
      const target = labStats(scene)!
      const after = labStats({ ...grey, data: matchColor(grey, own, target, 100) })!
      for (let k = 0; k < 3; k++) {
        const before = target.mean[k] - own.mean[k]
        if (Math.abs(before) < 4) continue
        const left = target.mean[k] - after.mean[k]
        expect(left / before).toBeGreaterThan(0)
        expect(left / before).toBeLessThan(0.9)
      }
      expect(matchColor(grey, own, target, 0)).toEqual(grey.data)
    }
  })

  it('ignores transparent pixels in the statistics and leaves them unchanged', () => {
    const base = image(8, 8, () => [120, 120, 120, 255])
    const junk = image(8, 16, (_, y) => (y < 8 ? [120, 120, 120, 255] : [255, 0, 0, 0]))
    labStats(junk)!.mean.forEach((v, i) => expect(v).toBeCloseTo(labStats(base)!.mean[i], 5))
    const out = matchColor(junk, labStats(junk)!, labStats(night)!, 100)
    expect([...out.slice(-4)]).toEqual([255, 0, 0, 0])
    expect(labStats(image(4, 4, () => [1, 2, 3, 0]))).toBeNull()
  })

  it('does not tint whites in a neutral scene, even under a warm subject', () => {
    const warm = image(8, 8, (_, y) => (y < 4 ? [255, 255, 255, 255] : [198, 136, 99, 255]))
    const room = image(8, 8, () => [235, 237, 238, 255])
    expect(chroma(lab(matchColor(warm, labStats(warm)!, labStats(room)!, 100)))).toBeLessThan(4)
  })

  it('keeps a vivid subject vivid', () => {
    const red = image(8, 8, (x) => [200 + x * 4, 40, 35, 255])
    const out = matchColor(red, labStats(red)!, labStats(night)!, 100)
    const before = lab(red.data)
    const after = lab(out)
    expect(chroma(after)).toBeGreaterThan(chroma(before) * 0.6)
    const hue = (c: Vec3) => (Math.atan2(c[2], c[1]) * 180) / Math.PI
    expect(Math.abs(hue(after) - hue(before))).toBeLessThan(20)
  })
})

describe('blur', () => {
  it('has the requested width, including fractions, and keeps borders', () => {
    for (const sigma of [0.4, 0.8, 1.7, 5]) {
      const plane = new Float32Array(81 * 81)
      plane[40 * 81 + 40] = 1
      blurPlane(plane, 81, 81, sigma)
      const variance = plane.reduce((s, v, p) => s + v * ((p % 81) - 40) ** 2, 0)
      expect(Math.sqrt(variance)).toBeCloseTo(sigma, 1)
    }
    const flat = new Float32Array(100).fill(0.5)
    blurPlane(flat, 10, 10, 4)
    flat.forEach((v) => expect(v).toBeCloseTo(0.5, 4))
  })

  it('blurs see-through images without darkening their edges', () => {
    const img = image(32, 32, (x) => (x < 16 ? [200, 60, 60, 255] : [0, 0, 0, 0]))
    blurInto(img, toPlanes(img), 2)
    const px = [...img.data.slice((16 * 32 + 16) * 4, (16 * 32 + 17) * 4)]
    expect(Math.abs(px[0] - 200)).toBeLessThanOrEqual(1)
    expect(px[3]).toBeGreaterThan(80)
    expect(px[3]).toBeLessThan(175)
    expect(img.data[(16 * 32 + 31) * 4 + 3]).toBe(0)
  })

  it('leaves no trace of the hidden subject', () => {
    const inside = (x: number, y: number) => (x - 32) ** 2 + (y - 32) ** 2 < 20 ** 2
    const photo = image(64, 64, (x, y) => (inside(x, y) ? [255, 0, 0, 255] : [30, 90, 200, 255]))
    const hide = Uint8Array.from({ length: 64 * 64 }, (_, p) => (inside(p % 64, p >> 6) ? 255 : 0))
    blurInto(photo, toPlanes(photo, hide), 3)
    for (let p = 0; p < 64 * 64; p++) {
      expect(Math.abs(photo.data[p * 4] - 30)).toBeLessThanOrEqual(1)
      expect(Math.abs(photo.data[p * 4 + 2] - 200)).toBeLessThanOrEqual(1)
    }
  })
})

describe('geometry', () => {
  const scene = defaultScene(400, 200)
  scene.subject = { ...scene.subject, scale: 0.5, rotation: 90 } // 200×100 px, stood upright

  it('rotates corners in pixels, not in fractions', () => {
    const [tl, tr, br, bl] = subjectCorners(scene, 100, 50)
    expect([tl.x, tl.y]).toEqual([expect.closeTo(0.625), expect.closeTo(0)])
    expect([tr.x, tr.y]).toEqual([expect.closeTo(0.625), expect.closeTo(1)])
    expect([br.x, br.y]).toEqual([expect.closeTo(0.375), expect.closeTo(1)])
    expect([bl.x, bl.y]).toEqual([expect.closeTo(0.375), expect.closeTo(0)])
    const flipped = { ...scene, subject: { ...scene.subject, flipX: true } }
    expect(subjectCorners(flipped, 100, 50)).toEqual([tl, tr, br, bl])
  })

  it('hit-tests the rotated box', () => {
    expect(hitSubject(scene, 100, 50, { x: 0.5, y: 0.95 })).toBe(true)
    expect(hitSubject(scene, 100, 50, { x: 0.7, y: 0.5 })).toBe(false)
    scene.subject.rotation = 0
    expect(hitSubject(scene, 100, 50, { x: 0.7, y: 0.5 })).toBe(true)
    expect(hitSubject(scene, 100, 50, { x: 0.5, y: 0.95 })).toBe(false)
  })

  it('finds opaque bounds', () => {
    const img = image(20, 10, (x, y) => [0, 0, 0, x >= 3 && x < 9 && y >= 2 && y < 7 ? 200 : 8])
    expect(opaqueBounds(img)).toEqual({ x: 3, y: 2, width: 6, height: 5 })
    expect(opaqueBounds(image(4, 4, () => [255, 255, 255, 0]))).toBeNull()
  })

  it('measures distance outside a shape and inside its holes', () => {
    const ring = Float32Array.from({ length: 41 * 41 }, (_, p) => {
      const r = Math.hypot((p % 41) - 20, Math.floor(p / 41) - 20)
      return r >= 8 && r <= 12 ? 1 : 0
    })
    const d = distanceOutside(ring, 41, 41)
    expect(d[20 * 41 + 10]).toBe(0)
    expect(d[20 * 41 + 20]).toBeCloseTo(8)
    expect(d[20 * 41 + 2]).toBeCloseTo(6)
    expect(Math.abs(d[0] - (Math.hypot(20, 20) - 12))).toBeLessThan(1)
  })

  it('puts the light rim on the edge, not deep inside or at image borders', () => {
    const alpha = Float32Array.from({ length: 60 * 60 }, (_, p) => (p % 60 < 40 ? 1 : 0))
    const rim = rimMask(alpha, 60, 60, 3)
    expect(rim[30 * 60 + 39]).toBeGreaterThan(0.6)
    expect(rim[30 * 60 + 20]).toBe(0)
    expect(rim[30 * 60]).toBe(0)
  })
})
