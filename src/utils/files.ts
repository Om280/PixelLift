export const ACCEPTED_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const
export const ACCEPT_ATTR = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp'
export const MAX_FILE_BYTES = 40 * 1024 * 1024 // matches @bg0/browser's own limit
export const MAX_INPUT_SIDE = 10_000
export const MAX_INPUT_PIXELS = 40_000_000

const EXT_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' }

export class ImageInputError extends Error {}

/** Resolves the effective MIME type; some OS pickers leave `type` empty. */
export function detectType(file: { name?: string; type: string }): string | null {
  if ((ACCEPTED_TYPES as readonly string[]).includes(file.type)) return file.type
  if (file.type && file.type !== 'application/octet-stream') return null
  const ext = file.name?.split('.').pop()?.toLowerCase() ?? ''
  return EXT_TYPES[ext] ?? null
}

/** Cheap checks done before decoding. Throws ImageInputError with a user-facing message. */
export function validateFile(file: { name?: string; type: string; size: number }): string {
  const type = detectType(file)
  if (!type) throw new ImageInputError('Unsupported format. Use a PNG, JPEG or WebP image.')
  if (file.size === 0) throw new ImageInputError('This file is empty.')
  if (file.size > MAX_FILE_BYTES)
    throw new ImageInputError(`This file is ${formatBytes(file.size)}. The limit is ${formatBytes(MAX_FILE_BYTES)}.`)
  return type
}

export function validateDimensions(width: number, height: number): void {
  if (!width || !height) throw new ImageInputError('The image has no pixels.')
  if (width > MAX_INPUT_SIDE || height > MAX_INPUT_SIDE || width * height > MAX_INPUT_PIXELS)
    throw new ImageInputError(
      `The image is ${width} × ${height}. The limit is ${MAX_INPUT_SIDE.toLocaleString()} px per side and ${MAX_INPUT_PIXELS / 1e6} MP.`,
    )
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

export function formatDims(w: number, h: number): string {
  return `${w.toLocaleString('en-US')} × ${h.toLocaleString('en-US')}`
}

const EXT_FOR: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }

/** "My Photo.final.jpg" + "cutout" + image/png → "my-photo-final-cutout.png" */
export function makeFilename(original: string, suffix: string, type: string): string {
  const base =
    original
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'image'
  return `${base}-${suffix}.${EXT_FOR[type] ?? 'png'}`
}
