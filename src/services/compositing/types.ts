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

/** Relighting from estimated depth. It replaces colour matching while it is on. */
export interface RelightSettings {
  /** 0–100: how far the subject's light moves to the scene's. */
  strength: number
  /** Where the light is, in canvas fractions. May lie outside the canvas. */
  x: number
  y: number
  /** -100 = behind the subject, 100 = in front of it, next to the viewer. */
  depth: number
  /** 0 = hard sun, 100 = overcast. */
  softness: number
  /** Cast and contact shadow, 0–100. */
  shadow: number
  /** Mirror image on a glossy floor, 0–100. */
  reflection: number
}

/** Estimated nearness, 0 (far) to 1 (near), for the part of an image given by `region` (fractions of that image). */
export interface DepthMap {
  data: Float32Array
  width: number
  height: number
  region: { x: number; y: number; width: number; height: number }
}

/** Overall light of a picture, linear. `ambient` is its average colour with a brightness of 1. */
export interface Tone {
  mean: number
  ambient: [number, number, number]
}

export interface Scene {
  /** Output size in pixels. */
  width: number
  height: number
  background: BackgroundLayer
  subject: SubjectLayer
  harmonize: HarmonizeSettings
  /** Needs `SceneAssets.subjectDepth`; ignored without it. */
  relight: RelightSettings | null
}

export interface SceneAssets {
  /** Decoded background photo; required when background.kind is 'image'. */
  background: ImageBitmap | null
  /** Decoded cutout with alpha, or null to edit a photo on its own. */
  subject: ImageBitmap | null
  /** True when `background` is the very photo the cutout came from, so blur must fill in the subject first. */
  backgroundIsSubjectSource: boolean
  subjectDepth?: DepthMap | null
  backgroundDepth?: DepthMap | null
  /** Light of the photo the subject came from, when known. */
  subjectTone?: Tone | null
}

export interface RenderOptions {
  /** Longest side of the rendered canvas. Omit for full output size (export). */
  maxSide?: number
  /** Skip relighting, colour matching and light wrap: the "before" side of the comparison. */
  withoutHarmonize?: boolean
  /** Coarser ground shadows, for frames drawn during a drag. */
  draft?: boolean
}

/** Stateful so unchanged stages (blurred background, adjusted subject) are reused between slider ticks. */
export interface Compositor {
  render(target: HTMLCanvasElement, scene: Scene, assets: SceneAssets, options?: RenderOptions): void
  dispose(): void
}
