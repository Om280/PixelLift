// Shared contract for the colour-based ("instant") background removal.
// Pure functions over ImageData / alpha masks: no DOM, so they can run in a worker and in vitest.

/** Alpha mask: one byte per pixel (0 = transparent, 255 = opaque), length = width * height. */
export type AlphaMask = Uint8ClampedArray<ArrayBuffer>

/** Binary selection: 1 = selected, 0 = not, length = width * height. */
export type Selection = Uint8Array<ArrayBuffer>

export type RGB = [number, number, number]

export interface BackgroundAnalysis {
  /** True only when the colour-based method is expected to produce a clean cutout. */
  simple: boolean
  /** Dominant border colour (sRGB 0–255). */
  bgColor: RGB
  /** 0–1. How uniform the border is. */
  confidence: number
  /** Short, user-facing reason, e.g. "Solid white backdrop" or "Busy background, use AI". */
  reason: string
}

export interface SolidRemovalOptions {
  /** 0–100. How different from the background colour a pixel may be and still be removed. */
  tolerance: number
  /** Edge softness in px (0–8). */
  feather: number
  /** Override the detected background colour. */
  bgColor?: RGB
}

export interface SolidRemovalResult {
  alpha: AlphaMask
  /** Fraction of pixels removed (0–1). */
  removedFraction: number
  /**
   * False when the result looks unsafe (e.g. almost everything removed, or the subject leaked
   * into the background): the UI should then recommend the AI instead.
   */
  trustworthy: boolean
}

export interface WandOptions {
  /** 0–100 colour tolerance. */
  tolerance: number
  /** Only pixels connected to the seed (true) or every similar pixel in the image (false). */
  contiguous: boolean
}
