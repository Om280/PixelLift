// Memory-bounded undo/redo for an alpha mask, stored as dirty-rect patches. No DOM.
import { readRect, writeRect, type Rect } from './mask-ops'

interface Patch {
  rect: Rect
  /** The other state of this rect: "before" while the step is applied, "after" once undone. */
  data: Uint8Array
}

export const DEFAULT_HISTORY_BYTES = 150 * 1024 * 1024

/**
 * Each step keeps one copy of its rect. Undo and redo both swap that copy with the live mask, so a
 * single buffer serves both directions. When the total exceeds `budget`, the oldest steps go.
 */
export class MaskHistory {
  readonly width: number
  readonly budget: number
  private steps: Patch[] = []
  private index = 0 // steps[0..index) are applied
  private total = 0

  constructor(width: number, budget = DEFAULT_HISTORY_BYTES) {
    this.width = width
    this.budget = budget
  }

  get canUndo() {
    return this.index > 0
  }
  get canRedo() {
    return this.index < this.steps.length
  }
  get bytes() {
    return this.total
  }
  get size() {
    return this.steps.length
  }

  /** Record a step. `before` is the rect's content before the edit (rect-sized, row-major). */
  push(rect: Rect, before: Uint8Array) {
    for (const s of this.steps.splice(this.index)) this.total -= s.data.byteLength
    this.steps.push({ rect, data: before })
    this.total += before.byteLength
    this.index = this.steps.length
    // Always keep the newest step, even if it alone is over budget.
    while (this.total > this.budget && this.steps.length > 1) {
      this.total -= this.steps.shift()!.data.byteLength
      this.index--
    }
  }

  /** Undo the last step on every buffer in `targets` (e.g. the live and committed masks). */
  undo(...targets: Uint8ClampedArray[]): Rect | null {
    if (!this.canUndo) return null
    return this.swap(this.steps[--this.index], targets)
  }

  redo(...targets: Uint8ClampedArray[]): Rect | null {
    if (!this.canRedo) return null
    return this.swap(this.steps[this.index++], targets)
  }

  private swap(p: Patch, targets: Uint8ClampedArray[]): Rect {
    const current = readRect(targets[0], this.width, p.rect)
    for (const t of targets) writeRect(t, this.width, p.rect, p.data)
    p.data = current
    return p.rect
  }
}
