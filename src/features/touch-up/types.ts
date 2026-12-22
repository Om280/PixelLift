// Shared contract for the mask touch-up editor.
import type { AlphaMask } from '../../services/instant-removal/types'

export type TouchUpTool = 'erase' | 'restore' | 'wand-erase' | 'wand-restore'

export interface TouchUpEditorProps {
  /** Original source image (unmodified pixels). */
  source: ImageData
  /** Starting alpha mask, same width × height as source. Never mutated. */
  alpha: AlphaMask
  /** Called with the edited mask when the user clicks Apply. */
  onApply: (alpha: AlphaMask) => void
  onCancel: () => void
}
