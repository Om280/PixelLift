// Shared contract between the compositing engine and the Edit tool.
// Every length is relative to the output's shorter side, so a small preview and a full-size export look the same.

/** All -100…100 with 0 = unchanged, except sharpen (0…100). */
export interface Adjustments {
  exposure: number
  contrast: number
  saturation: number
  warmth: number
  sharpen: number
}

export interface BackgroundLayer {
  kind: 'none' | 'color' | 'image'
  color: string
  /** Quarter turns clockwise: 0–3. */
  quarterTurns: 0 | 1 | 2 | 3
  flipX: boolean
  /** Image is cover-fitted to the canvas, then zoomed (1 = cover) and panned. -1…1 = the full available travel. */
  zoom: number
  panX: number
  panY: number
  /** 0–100. The subject's own pixels must not bleed into the blur when the background is the subject's original photo. */
  blur: number
  adjust: Adjustments
}

export interface SubjectLayer {
  /** Centre of the subject image, as a fraction of canvas width / height. */
  x: number
  y: number
  /** Drawn width of the whole subject image as a fraction of canvas width. Height keeps the aspect ratio. */
  scale: number
  /** Degrees clockwise. */
  rotation: number
  flipX: boolean
  adjust: Adjustments
  outline: { enabled: boolean; /** % of shorter side, 0–5 */ width: number; color: string }
  /** Offsets and blur in % of shorter side. opacity 0–100. */
  shadow: { enabled: boolean; opacity: number; blur: number; offsetX: number; offsetY: number }
}

/** Automatic colour matching (statistics, not AI). Both 0–100. */
export interface HarmonizeSettings {
  strength: number
  lightWrap: number
}

export interface Scene {
  /** Output size in pixels. */
  width: number
  height: number
  background: BackgroundLayer
  subject: SubjectLayer
  harmonize: HarmonizeSettings
}

export interface SceneAssets {
  /** Decoded background photo; required when background.kind is 'image'. */
  background: ImageBitmap | null
  /** Decoded cutout with alpha, or null to edit a photo on its own. */
  subject: ImageBitmap | null
  /** True when `background` is the very photo the cutout came from, so blur must fill in the subject first. */
  backgroundIsSubjectSource: boolean
}

export interface RenderOptions {
  /** Longest side of the rendered canvas. Omit for full output size (export). */
  maxSide?: number
  /** Skip colour matching and light wrap: the "before" side of the comparison. */
  withoutHarmonize?: boolean
}

/** Stateful so unchanged stages (blurred background, adjusted subject) are reused between slider ticks. */
export interface Compositor {
  render(target: HTMLCanvasElement, scene: Scene, assets: SceneAssets, options?: RenderOptions): void
  dispose(): void
}
