import { NEUTRAL_ADJUSTMENTS } from './color'
import type { Scene } from './types'

export * from './types'
export { autoHarmonize, autoRelight, createCompositor } from './compositor'
export { NEUTRAL_ADJUSTMENTS } from './color'
export { toneOf } from './relight'
export { cutOffBelow, hitSubject, opaqueBounds, subjectCorners, type Pt } from './shape'

/** A transparent canvas with the subject centred at full width, so a cutout lines up with the photo it came from. */
export function defaultScene(width: number, height: number): Scene {
  return {
    width,
    height,
    background: {
      kind: 'none',
      color: '#ffffff',
      quarterTurns: 0,
      flipX: false,
      zoom: 1,
      panX: 0,
      panY: 0,
      blur: 0,
      adjust: { ...NEUTRAL_ADJUSTMENTS },
    },
    subject: {
      x: 0.5,
      y: 0.5,
      scale: 1,
      rotation: 0,
      flipX: false,
      adjust: { ...NEUTRAL_ADJUSTMENTS },
      outline: { enabled: false, width: 1.2, color: '#ffffff' },
      shadow: { enabled: false, opacity: 40, blur: 4, offsetX: 0, offsetY: 1.5 },
    },
    harmonize: { strength: 0, lightWrap: 0 },
    relight: null,
  }
}
