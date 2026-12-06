export type Scale = 2 | 3 | 4
export const SCALES: Scale[] = [2, 3, 4]

// 16,777,216 px is Safari's canvas area cap; also keeps the float32 output tensor ≈200 MB.
export const MAX_OUTPUT_PIXELS = 16_777_216
export const WARN_OUTPUT_PIXELS = 8_000_000

export function outputDims(width: number, height: number, scale: Scale) {
  return { width: width * scale, height: height * scale }
}

export type ScaleCheck = { ok: true; warn: boolean } | { ok: false; reason: string }

export function checkScale(width: number, height: number, scale: Scale): ScaleCheck {
  const out = outputDims(width, height, scale)
  const px = out.width * out.height
  if (px > MAX_OUTPUT_PIXELS)
    return {
      ok: false,
      reason: `${scale}× would produce ${(px / 1e6).toFixed(1)} MP, above the ${(MAX_OUTPUT_PIXELS / 1e6).toFixed(1)} MP browser limit.`,
    }
  return { ok: true, warn: px > WARN_OUTPUT_PIXELS }
}
