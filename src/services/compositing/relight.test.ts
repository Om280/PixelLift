import { describe, expect, it } from 'vitest'
import { applyShading, castShadow, depthAt, floorMask, groundOf, lightColors, sceneLight, shade, shadowLayers, subjectShape, toneOf, unit, type Vec3 } from './relight'
import { cutOffBelow } from './shape'

type RGBA = [number, number, number, number]
function image(width: number, height: number, at: (x: number, y: number) => RGBA) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let p = 0; p < width * height; p++) data.set(at(p % width, Math.floor(p / width)), p * 4)
  return { data, width, height }
}

const N = 96
const dome = (x: number, y: number) => Math.sqrt(Math.max(0, 1 - ((x - 48) / 36) ** 2 - ((y - 48) / 36) ** 2))
const ball = () => image(N, N, (x, y) => [128, 128, 128, dome(x, y) > 0 ? 255 : 0])
const ballDepth = Float32Array.from({ length: N * N }, (_, p) => dome(p % N, Math.floor(p / N)))
const grey = { mean: 0.2, ambient: [1, 1, 1] as Vec3 }
const plain = { ...grey, color: [1, 1, 1] as Vec3, peak: 1.5, at: { x: 0.5, y: 0.5 } }
const WHOLE = { x: 0, y: 0, w: 1, h: 1 }

function lit(light: Vec3, strength = 1) {
  const img = ball()
  applyShading(img, shade(subjectShape(img, ballDepth), light, [0, 1], 0.7), WHOLE, lightColors(plain, grey, light), strength)
  return (x: number, y: number) => img.data[(y * N + x) * 4]
}

describe('light on the subject', () => {
  it('brightens the side facing the light and darkens the other', () => {
    const left = lit(unit([-1, 0.3, 0.5]))
    expect(left(24, 48) - left(72, 48)).toBeGreaterThan(40)
    const right = lit(unit([1, 0.3, 0.5]))
    expect(right(72, 48) - right(24, 48)).toBeGreaterThan(40)
    const top = lit(unit([0, 1, 0.3]))
    expect(top(48, 24)).toBeGreaterThan(top(48, 72) + 20)
  })

  it('puts the face in shade when the light is behind', () => {
    expect(lit(unit([0.2, 0.3, -0.9]))(48, 48)).toBeLessThan(lit(unit([0.2, 0.3, 0.9]))(48, 48) - 20)
  })

  it('does nothing at strength 0', () => {
    expect(lit(unit([-1, 0.3, 0.5]), 0)(24, 48)).toBe(128)
    const white = image(4, 4, () => [255, 255, 255, 255])
    applyShading(white, { width: 2, height: 2, values: new Float32Array(12).fill(0.3) }, WHOLE, lightColors(plain, grey, [0, 0, 1]), 0)
    expect(white.data[0]).toBe(255)
  })

  it('keeps a neutral subject neutral in a neutral scene, and never touches alpha', () => {
    const img = ball()
    const before = img.data.filter((_, i) => i % 4 === 3)
    applyShading(img, shade(subjectShape(img, ballDepth), [0, 0.6, 0.8], [0, 1], 0.5), WHOLE, lightColors(plain, grey, [0, 0.6, 0.8]), 1)
    const p = (48 * N + 40) * 4
    expect(img.data[p]).toBe(img.data[p + 2])
    expect(img.data.filter((_, i) => i % 4 === 3)).toEqual(before)
  })

  it('reads the light that is already in the photo', () => {
    const img = image(N, N, (x, y) => [60 + x * 1.5, 60 + x * 1.5, 60 + x * 1.5, dome(x, y) > 0 ? 255 : 0])
    expect(subjectShape(img, ballDepth).own[0]).toBeGreaterThan(0.1)
    expect(Math.abs(subjectShape(ball(), ballDepth).own[0])).toBeLessThan(0.02)
  })
})

describe('light in the scene', () => {
  it('finds a bright window, its colour and how strong it is', () => {
    const room = image(N, 64, (x, y) => (x > 8 && x < 24 && y > 10 && y < 30 ? [255, 220, 170, 255] : [50, 50, 55, 255]))
    const light = sceneLight(room)
    expect(light.at.x).toBeCloseTo(0.17, 1)
    expect(light.at.y).toBeCloseTo(0.31, 1)
    expect(light.peak).toBeGreaterThan(2)
    expect(light.color[0]).toBeGreaterThan(light.color[2])
  })

  it('measures the average, leaving out skipped pixels', () => {
    const half = image(10, 10, (x) => (x < 5 ? [255, 255, 255, 255] : [0, 0, 0, 255]))
    expect(toneOf(half).mean).toBeCloseTo(0.5, 2)
    expect(toneOf(half, Uint8Array.from({ length: 100 }, (_, p) => (p % 10 < 5 ? 0 : 255))).mean).toBeCloseTo(1, 2)
  })
})

describe('shadow on the ground', () => {
  const W = 160
  const H = 120
  // A post standing at x 75–85, from y 40 down to y 90.
  const post = Float32Array.from({ length: W * H }, (_, p) => (p % W >= 75 && p % W < 85 && p >= 40 * W && p < 90 * W ? 1 : 0))
  const ground = groundOf(post, W, H)!
  const layers = shadowLayers(post, W, H, ground.size, 0.8)
  const sum = (s: Float32Array, keep: (x: number, y: number) => boolean) => s.reduce((t, v, p) => t + (keep(p % W, Math.floor(p / W)) ? v : 0), 0)

  it('finds the feet', () => {
    expect(ground.line[80]).toBeCloseTo(89, 0)
    expect(groundOf(new Float32Array(W * H), W, H)).toBeNull()
  })

  it('falls away from the light', () => {
    const fromLeft = castShadow(layers, W, H, ground, unit([-1, 0.6, 0.4]), 0.8, null)
    expect(sum(fromLeft, (x) => x > 90)).toBeGreaterThan(5 * sum(fromLeft, (x) => x < 70))
    const behind = castShadow(layers, W, H, ground, unit([0, 0.5, -0.9]), 0.8, null)
    expect(sum(behind, (_, y) => y > 93)).toBeGreaterThan(3 * sum(behind, (_, y) => y < 80))
  })

  it('gets longer as the light sinks', () => {
    const reach = (ly: number) => {
      const s = castShadow(layers, W, H, ground, unit([-1, ly, 0.2]), 0.8, null)
      let far = 0
      s.forEach((v, p) => v > 0.1 && (far = Math.max(far, p % W)))
      return far
    }
    expect(reach(0.5)).toBeGreaterThan(reach(1.5) + 8)
  })

  it('stops where the floor ends', () => {
    // Floor below y 80, a flat wall above it.
    const depth = Float32Array.from({ length: W * H }, (_, p) => Math.max(0.2, 0.2 + (Math.floor(p / W) - 80) * 0.02))
    const floor = floorMask(depth, W, H, 88)
    const light = unit([-0.3, 0.5, 0.9])
    const wall = (y: number) => y < 74
    const free = sum(castShadow(layers, W, H, ground, light, 0.8, null), (_, y) => wall(y))
    const stopped = sum(castShadow(layers, W, H, ground, light, 0.8, floor), (_, y) => wall(y))
    expect(free).toBeGreaterThan(5)
    expect(stopped).toBeLessThan(free * 0.1)
  })

  it('knows a subject cut off by its photo from a trimmed cutout', () => {
    expect(cutOffBelow({ x: 0.2, y: 0.1, width: 0.6, height: 0.9 })).toBe(true)
    expect(cutOffBelow({ x: 0, y: 0, width: 1, height: 1 })).toBe(false)
    expect(cutOffBelow({ x: 0.2, y: 0.1, width: 0.6, height: 0.7 })).toBe(false)
  })
})

it('looks depth up in the part of the image it covers', () => {
  const map = { data: Float32Array.from([0, 1, 0, 1]), width: 2, height: 2, region: { x: 0.5, y: 0, width: 0.5, height: 1 } }
  expect(depthAt(map, 0.625, 0.5)).toBeCloseTo(0)
  expect(depthAt(map, 0.875, 0.5)).toBeCloseTo(1)
  expect(depthAt(map, 0.75, 0.5)).toBeCloseTo(0.5)
})
