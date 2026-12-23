/** Same shape as @bg0/browser's error class, which can't be imported without loading AI code. */
export class RemovalError extends Error {
  readonly code: string
  constructor(code: string, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'BackgroundRemovalError'
    this.code = code
  }
}

/** The code of a removal error, ours or bg0's. (DOMException.code is a number, so it doesn't count.) */
export function errorCode(error: unknown): string | null {
  return error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : null
}
