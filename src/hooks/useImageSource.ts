import { useCallback, useState } from 'react'
import { readImageSize } from '../services/image-processing/canvas'
import { ImageInputError, validateFile } from '../utils/files'

export interface SourceImage {
  blob: Blob
  name: string
  width: number
  height: number
  size: number
  /** Set when the image came from the background remover rather than an upload. */
  fromCutout?: boolean
}

/** Validates and decodes a user-supplied file. Errors are surfaced as a message string. */
export function useImageSource() {
  const [source, setSource] = useState<SourceImage | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const load = useCallback(async (file: Blob, name: string, extra?: Partial<SourceImage>) => {
    setError(null)
    setLoading(true)
    try {
      validateFile({ name, type: file.type, size: file.size })
      const { width, height } = await readImageSize(file)
      const next = { blob: file, name, width, height, size: file.size, ...extra }
      setSource(next)
      return next
    } catch (e) {
      setError(e instanceof ImageInputError ? e.message : 'This image could not be opened.')
      return null
    } finally {
      setLoading(false)
    }
  }, [])

  const clear = useCallback(() => {
    setSource(null)
    setError(null)
  }, [])

  return { source, error, setError, loading, load, clear }
}
