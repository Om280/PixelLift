// Gesture maths, all in canvas pixels: x and y fractions have different units, so rotating or scaling them would skew.
import type { Scene, SubjectLayer } from '../../services/compositing/types'
import type { Asset } from './scene'

export interface Pt {
  x: number
  y: number
}
/** Frame around the subject's visible pixels. `rot` in radians. */
export interface Box {
  cx: number
  cy: number
  hw: number
  hh: number
  rot: number
}

const RAD = Math.PI / 180
const MIN_SCALE = 0.02
const MAX_SCALE = 12

const turn = (x: number, y: number, a: number): Pt => ({ x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) })

export function subjectBox(scene: Scene, a: Pick<Asset, 'width' | 'height' | 'bounds'>): Box {
  const s = scene.subject
  const w = s.scale * scene.width
  const h = (w * a.height) / a.width
  const rot = s.rotation * RAD
  const b = a.bounds
  const o = turn((b.x + b.width / 2 - 0.5) * w * (s.flipX ? -1 : 1), (b.y + b.height / 2 - 0.5) * h, rot)
  return { cx: s.x * scene.width + o.x, cy: s.y * scene.height + o.y, hw: (b.width * w) / 2, hh: (b.height * h) / 2, rot }
}

/** TL, TR, BR, BL. */
export function boxCorners(b: Box): Pt[] {
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([sx, sy]) => {
    const p = turn(sx * b.hw, sy * b.hh, b.rot)
    return { x: b.cx + p.x, y: b.cy + p.y }
  })
}

export function hitBox(b: Box, p: Pt, slop = 0): boolean {
  const l = turn(p.x - b.cx, p.y - b.cy, -b.rot)
  return Math.abs(l.x) <= b.hw + slop && Math.abs(l.y) <= b.hh + slop
}

type Placement = Pick<SubjectLayer, 'x' | 'y' | 'scale' | 'rotation'>

/** Uniform scale by `k` keeping `pivot` still. */
export function scaleAbout(scene: Scene, pivot: Pt, k: number): Placement {
  const s = scene.subject
  const scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, s.scale * k))
  const r = scale / s.scale
  return {
    x: (pivot.x + (s.x * scene.width - pivot.x) * r) / scene.width,
    y: (pivot.y + (s.y * scene.height - pivot.y) * r) / scene.height,
    scale,
    rotation: s.rotation,
  }
}

/** Scale factor for a corner dragged from `from` to `to` with the opposite corner fixed. */
export function cornerFactor(anchor: Pt, from: Pt, to: Pt): number {
  const dx = from.x - anchor.x
  const dy = from.y - anchor.y
  return Math.max(0, ((to.x - anchor.x) * dx + (to.y - anchor.y) * dy) / (dx * dx + dy * dy || 1))
}

/** Rotates the subject to `deg` around `pivot` (the visible centre, not the image centre). */
export function rotateAbout(scene: Scene, pivot: Pt, deg: number): Placement {
  const s = scene.subject
  const p = turn(s.x * scene.width - pivot.x, s.y * scene.height - pivot.y, (deg - s.rotation) * RAD)
  return { x: (pivot.x + p.x) / scene.width, y: (pivot.y + p.y) / scene.height, scale: s.scale, rotation: normalizeDeg(deg) }
}

export const normalizeDeg = (d: number) => {
  const r = ((((d + 180) % 360) + 360) % 360) - 180
  return Object.is(r, -0) ? 0 : r
}
export const snapDeg = (d: number, step = 15) => Math.round(d / step) * step
export const angleDeg = (from: Pt, to: Pt) => Math.atan2(to.y - from.y, to.x - from.x) / RAD

/** Correction that pulls a box onto the canvas centre lines when within `tol`. */
export function snapToCentre(scene: Scene, b: Box, tol: number) {
  const dx = scene.width / 2 - b.cx
  const dy = scene.height / 2 - b.cy
  const x = Math.abs(dx) <= tol
  const y = Math.abs(dy) <= tol
  return { dx: x ? dx : 0, dy: y ? dy : 0, x, y }
}
