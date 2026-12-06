import { describe, expect, it } from 'vitest'
import { detectType, formatBytes, formatDims, ImageInputError, makeFilename, MAX_FILE_BYTES, validateDimensions, validateFile } from './files'

describe('validateFile', () => {
  it('accepts PNG, JPEG and WebP', () => {
    expect(validateFile({ name: 'a.png', type: 'image/png', size: 10 })).toBe('image/png')
    expect(validateFile({ name: 'a.jpg', type: 'image/jpeg', size: 10 })).toBe('image/jpeg')
    expect(validateFile({ name: 'a.webp', type: 'image/webp', size: 10 })).toBe('image/webp')
  })

  it('falls back to the extension when the browser gives no MIME type', () => {
    expect(validateFile({ name: 'Photo.JPEG', type: '', size: 10 })).toBe('image/jpeg')
  })

  it.each([
    ['a.gif', 'image/gif'],
    ['a.svg', 'image/svg+xml'],
    ['a.txt', 'text/plain'],
    ['a.heic', ''],
  ])('rejects unsupported format %s', (name, type) => {
    expect(() => validateFile({ name, type, size: 10 })).toThrow(/Unsupported format/)
  })

  it('does not trust a .png name with a contradicting MIME type', () => {
    expect(detectType({ name: 'x.png', type: 'text/plain' })).toBeNull()
  })

  it('rejects empty and oversized files', () => {
    expect(() => validateFile({ name: 'a.png', type: 'image/png', size: 0 })).toThrow(/empty/)
    expect(() => validateFile({ name: 'a.png', type: 'image/png', size: MAX_FILE_BYTES + 1 })).toThrow(ImageInputError)
  })
})

describe('validateDimensions', () => {
  it('accepts normal images', () => {
    expect(() => validateDimensions(4000, 3000)).not.toThrow()
  })
  it('rejects zero, over-wide and too many megapixels', () => {
    expect(() => validateDimensions(0, 10)).toThrow(ImageInputError)
    expect(() => validateDimensions(10_001, 10)).toThrow(/limit/)
    expect(() => validateDimensions(8000, 6000)).toThrow(/MP/)
  })
})

describe('makeFilename', () => {
  it('slugifies and swaps extension', () => {
    expect(makeFilename('My Photo.final.JPG', 'cutout', 'image/png')).toBe('my-photo-final-cutout.png')
    expect(makeFilename('x.png', '4x', 'image/jpeg')).toBe('x-4x.jpg')
    expect(makeFilename('x.png', '2x', 'image/webp')).toBe('x-2x.webp')
  })
  it('handles names with no usable characters', () => {
    expect(makeFilename('###.png', 'cutout', 'image/png')).toBe('image-cutout.png')
  })
})

describe('formatting', () => {
  it('formats bytes and dimensions', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(2048)).toBe('2.0 KB')
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB')
    expect(formatDims(1000, 2000)).toBe('1,000 × 2,000')
  })
})
