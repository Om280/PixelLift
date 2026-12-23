// E2E-only stand-in for the depth model: nearer towards the middle and the bottom, no download.
const counts = { runs: 0 }
Object.assign(window, { __pixelliftDepth: counts })

export async function run(_pixels: Uint8ClampedArray, width: number, height: number, onFraction: (fraction: number) => void): Promise<Float32Array> {
  counts.runs++
  onFraction(0.5)
  await new Promise((r) => setTimeout(r, 200))
  onFraction(1)
  return Float32Array.from({ length: width * height }, (_, i) => {
    const x = (i % width) / width - 0.5
    const y = Math.floor(i / width) / height
    return y + Math.max(0, 0.5 - Math.abs(x))
  })
}
