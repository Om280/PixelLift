// Pure mask maths for the Fast model: no DOM, so it runs in the worker and in vitest.

/** False for masks that must not be turned into a cutout: NaN, nothing selected or everything selected. */
export function isUsableMask(mask: ArrayLike<number>): boolean {
  let sum = 0
  let max = 0
  for (let i = 0; i < mask.length; i++) {
    if (!Number.isFinite(mask[i])) return false
    sum += mask[i]
    max = Math.max(max, mask[i])
  }
  const mean = sum / mask.length
  return max >= 0.5 && mean >= 0.001 && mean <= 0.995 // an empty mask gives mean NaN: also false
}

/**
 * White pixels with the mask as alpha. The 0.1–0.9 smoothstep drops the faint ghosts of background
 * objects and firms up half-transparent parts of the subject.
 */
export function maskToRgba(mask: ArrayLike<number>): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(mask.length * 4).fill(255)
  for (let i = 0; i < mask.length; i++) {
    const t = Math.max(0, Math.min(1, (mask[i] - 0.1) / 0.8))
    rgba[i * 4 + 3] = t * t * (3 - 2 * t) * 255
  }
  return rgba
}
