// Screen ↔ image mapping and zoom math for the touch-up stage. No DOM.

/** The on-screen box of the image (e.g. canvas.getBoundingClientRect(), which includes zoom and pan). */
export interface ScreenBox {
  left: number
  top: number
  width: number
  height: number
}

/** Client coords → continuous image coords (pixel (i, j) spans [i, i+1) × [j, j+1)). */
export function screenToImage(clientX: number, clientY: number, box: ScreenBox, imgW: number, imgH: number): [number, number] {
  return [((clientX - box.left) * imgW) / box.width, ((clientY - box.top) * imgH) / box.height]
}

export function imageToScreen(x: number, y: number, box: ScreenBox, imgW: number, imgH: number): [number, number] {
  return [box.left + (x * box.width) / imgW, box.top + (y * box.height) / imgH]
}

/** Scale (CSS px per image px) that fits the image inside the stage with `pad` px of margin. */
export function fitScale(stageW: number, stageH: number, imgW: number, imgH: number, pad: number): number {
  return stageW > 0 && stageH > 0 ? Math.max(1e-6, Math.min((stageW - pad) / imgW, (stageH - pad) / imgH)) : 0
}

/**
 * Pan after zooming from `zoom` to `next` so the point at (cx, cy) — relative to the stage centre —
 * stays put. The image is centred at stage centre + pan and scaled around its own centre.
 */
export function zoomPanAt(zoom: number, next: number, panX: number, panY: number, cx: number, cy: number): [number, number] {
  const k = next / zoom
  return [cx - (cx - panX) * k, cy - (cy - panY) * k]
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
// Progressive resistance past an edge, as in iOS scroll views (same curve as CompareView).
export const rubber = (over: number, dim: number, c = 0.55) => (over * dim * c) / (dim + c * Math.abs(over))
